import React, { useEffect } from 'react';
import { useStore } from '../store';
import { supabase } from '../lib/supabase';
import { GoogleGenAI, Type } from "@google/genai";
import { sendWhatsAppMessage } from '../services/whatsappService';
import { toast } from 'react-hot-toast';

/**
 * BiaBrain: The "brain" of the AI assistant that processes WhatsApp commands.
 * It listens for new messages in Supabase and uses Gemini to interpret them.
 */
export const BiaBrain: React.FC = () => {
  const store = useStore();

  useEffect(() => {
    // 1. Listen for new messages in the 'whatsapp_commands' table
    const channel = supabase
      .channel('whatsapp-commands')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'whatsapp_commands' },
        (payload) => {
          const newCommand = payload.new;
          if (!newCommand.processed) {
            processCommand(newCommand);
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const processCommand = async (command: any) => {
    const { id, message_text, sender_name, sender_number } = command;
    
    // Only process if it starts with "Bia" or "BIA"
    if (!message_text.toLowerCase().startsWith('bia')) {
      return;
    }

    console.log(`Bia is thinking about: "${message_text}" from ${sender_name}`);

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
      
      // Define the schema for the AI response
      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: "The action to perform: 'ADD_CLIENT', 'ADD_PACKAGE', 'ADD_VISITOR', 'ADD_MOVE', 'UNKNOWN'",
          },
          data: {
            type: Type.OBJECT,
            description: "The data extracted from the message to perform the action",
          },
          reply: {
            type: Type.STRING,
            description: "A friendly reply to send back to the user via WhatsApp",
          }
        },
        required: ["action", "data", "reply"]
      };

      const prompt = `
        Você é a Bia, a assistente virtual inteligente do sistema de gestão condominial IAC TEC.
        Sua tarefa é interpretar comandos de voz ou texto vindos do WhatsApp e transformá-los em ações no sistema.

        Comando do usuário: "${message_text}"
        Remetente: ${sender_name}

        Ações possíveis:
        1. ADD_CLIENT: Cadastrar morador. Campos: name, phone, tower, unit, address.
        2. ADD_PACKAGE: Registrar encomenda. Campos: residentName, apartment, tower, carrier, trackingCode.
        3. ADD_VISITOR: Registrar visitante. Campos: name, document, type (VISITOR/SERVICE), apartment, tower.
        4. ADD_MOVE: Agendar mudança. Campos: type (IN/OUT), date (ISO string), notes.
        5. UNKNOWN: Se não entender o comando.

        Responda APENAS em formato JSON seguindo o schema fornecido.
      `;

      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: prompt,
        config: {
          responseMimeType: "application/json",
          responseSchema: responseSchema
        }
      });

      const result = JSON.parse(response.text);
      console.log('Bia interpreted:', result);

      // Execute the action
      let success = false;
      switch (result.action) {
        case 'ADD_CLIENT':
          await store.addClient(result.data);
          success = true;
          break;
        case 'ADD_PACKAGE':
          await store.addPackage(result.data);
          success = true;
          break;
        case 'ADD_VISITOR':
          await store.addVisitor(result.data);
          success = true;
          break;
        case 'ADD_MOVE':
          // We need a clientId for moves, let's try to find one by unit/tower
          const client = store.clients.find(c => 
            c.unit === result.data.unit && (result.data.tower ? c.tower === result.data.tower : true)
          );
          if (client) {
            await store.addMove({ ...result.data, clientId: client.id, status: 'PENDING' });
            success = true;
          } else {
            result.reply = "Não encontrei o morador para agendar essa mudança. Pode me dizer o nome ou unidade?";
          }
          break;
      }

      // Mark as processed in Supabase
      await supabase
        .from('whatsapp_commands')
        .update({ processed: true, action_taken: result.action })
        .eq('id', id);

      // Send reply back via WhatsApp
      if (result.reply) {
        await sendWhatsAppMessage(sender_number, result.reply);
      }

      if (success) {
        toast.success(`Bia executou: ${result.action}`);
      }

    } catch (error) {
      console.error('Bia failed to process command:', error);
      await sendWhatsAppMessage(sender_number, "Desculpe, tive um probleminha técnico ao processar seu comando. Pode tentar de novo?");
    }
  };

  return null; // This component doesn't render anything
};
