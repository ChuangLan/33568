import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { ClientMessage } from '@poker33568/shared';
import Fastify from 'fastify';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { formatHistoryAsMarkdown, HistoryStore } from './historyStore';
import { RoomManager } from './roomManager';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin33568';

async function main() {
  const app = Fastify({ logger: true });
  await app.register(cors, { origin: true });

  const historyStore = new HistoryStore();
  const pruned = historyStore.pruneExpired();
  if (pruned > 0) {
    console.log(`Pruned ${pruned} expired history record(s) older than 60 days.`);
  }
  const pruneTimer = setInterval(() => {
    historyStore.pruneExpired();
  }, 6 * 60 * 60 * 1000);
  pruneTimer.unref();

  const roomManager = new RoomManager({ historyStore });

  const checkAdmin = (req: { headers: Record<string, unknown> }, reply: { code: (n: number) => { send: (v: unknown) => unknown } }): boolean => {
    const pass = String(req.headers['x-admin-password'] ?? '');
    if (pass !== ADMIN_PASSWORD) {
      reply.code(401).send({ error: '管理员密码错误' });
      return false;
    }
    return true;
  };

  app.get('/api/health', async () => ({
    ok: true,
    time: Date.now(),
    activeRooms: roomManager.getAdminRoomsSummary().activeCount,
    activeGames: roomManager.countActiveGames(),
    maxRooms: roomManager.maxRooms,
  }));

  // --- Admin APIs ---
  app.get('/api/admin/rooms', async (req, reply) => {
    if (!checkAdmin(req, reply)) return;
    return roomManager.getAdminRoomsSummary();
  });

  app.delete<{ Params: { roomId: string } }>('/api/admin/rooms/:roomId', async (req, reply) => {
    if (!checkAdmin(req, reply)) return;
    const closed = roomManager.closeRoom(req.params.roomId, 'ADMIN');
    if (!closed) {
      return reply.code(404).send({ error: '房间不存在或已关闭' });
    }
    return { ok: true, roomId: req.params.roomId.toUpperCase() };
  });

  // Used by scripts/deploy.sh to switch versions only when no game is running
  app.post('/api/admin/prepare-update', async (req, reply) => {
    if (!checkAdmin(req, reply)) return;
    return roomManager.prepareForUpdate();
  });

  app.get('/api/admin/history', async (req, reply) => {
    if (!checkAdmin(req, reply)) return;
    return {
      retentionDays: 60,
      records: historyStore.list(),
    };
  });

  // --- Public History Export API (by roomId or recordId; blocked mid-round for non-admins) ---
  app.get<{ Params: { id: string }; Querystring: { format?: string } }>('/api/history/:id', async (req, reply) => {
    const isAdmin = String(req.headers['x-admin-password'] ?? '') === ADMIN_PASSWORD;
    const { record, blockedMidGame } = roomManager.getHistoryById(req.params.id, isAdmin);
    if (blockedMidGame) {
      return reply.code(403).send({ error: '对局进行中不可查看历史记录，请在对局结束后查看' });
    }
    if (!record) {
      return reply.code(404).send({ error: '未找到该对局历史记录' });
    }
    if (req.query.format === 'md') {
      const md = formatHistoryAsMarkdown(record);
      reply.header('Content-Type', 'text/markdown; charset=utf-8');
      reply.header('Content-Disposition', `attachment; filename="poker33568_${record.recordId}.md"`);
      return md;
    }
    reply.header('Content-Disposition', `attachment; filename="poker33568_${record.recordId}.json"`);
    return record;
  });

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
