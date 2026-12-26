import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { ClientMessage } from '@poker33568/shared';
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { RoomManager } from './roomManager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

async function main() {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });

  app.get('/api/health', async () => ({ ok: true, time: Date.now() }));

  // Serve built H5 frontend if packages/web/dist exists
  const webDistDir = path.resolve(__dirname, '../../web/dist');
  if (fs.existsSync(webDistDir)) {
    await app.register(fastifyStatic, {
      root: webDistDir,
      prefix: '/',
    });
    app.setNotFoundHandler((_req, reply) => {
      reply.sendFile('index.html');
    });
  }

  const roomManager = new RoomManager();
  const wss = new WebSocketServer({ server: app.server, path: '/ws' });

  wss.on('connection', (ws) => {
    roomManager.registerSocket(ws);
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw)) as ClientMessage;
        roomManager.handleMessage(ws, msg);
      } catch {
        ws.send(JSON.stringify({ type: 'ERROR', code: 'BAD_JSON', message: '消息格式错误' }));
      }
    });
    ws.on('close', () => roomManager.handleDisconnect(ws));
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`Poker 33568 server listening on http://${HOST}:${PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
