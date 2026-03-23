import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { createClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';

dotenv.config();

const supabaseUrl = process.env.VITE_SUPABASE_URL;
const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY;

const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseKey || 'placeholder-key'
);

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json());

  // Webhook for Evolution API
  app.post('/api/webhook/whatsapp', async (req, res) => {
    const data = req.body;
    console.log('Webhook received from Evolution API:', JSON.stringify(data, null, 2));

    // Evolution API sends message data in different formats depending on the event
    // Usually it's 'messages.upsert'
    if (data.event === 'messages.upsert') {
      const message = data.data.message;
      const remoteJid = data.data.key.remoteJid;
      const pushName = data.data.pushName;
      
      // Get text content
      const text = message.conversation || 
                   message.extendedTextMessage?.text || 
                   message.imageMessage?.caption || 
                   '';

      if (text) {
        try {
          // Insert into a table for the frontend to process
          // We use a table called 'whatsapp_commands'
          const { error } = await supabase.from('whatsapp_commands').insert([{
            sender_name: pushName,
            sender_number: remoteJid,
            message_text: text,
            processed: false,
            created_at: new Date().toISOString()
          }]);

          if (error) {
            console.error('Error inserting command into Supabase:', error);
          }
        } catch (e) {
          console.error('Failed to handle webhook:', e);
        }
      }
    }

    res.status(200).send('OK');
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`Webhook URL: http://localhost:${PORT}/api/webhook/whatsapp`);
  });
}

startServer();
