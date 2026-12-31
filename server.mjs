import { createServer } from 'node:http';
import { parse } from 'node:url';
import os from 'node:os';
import next from 'next';
import { WebSocketServer } from 'ws';
import { GameRoom } from './lib/gameEngine.mjs';

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000', 10);
const host = '0.0.0.0';

const app = next({ dev, hostname: host, port });
const handle = app.getRequestHandler();

const rooms = new Map(); // code -> { room, clients: Map<ws, playerId> }

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (rooms.has(code));
  return code;
}

function getOrCreateRoom(code, opts = {}) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const key = clean || 'OPEN';
  if (!rooms.has(key)) {
    rooms.set(key, { room: new GameRoom(key, opts), clients: new Map(), lastSentGridVer: 0 });
  }
  return rooms.get(key);
}

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url || '/', true);
    if (parsedUrl.pathname === '/api/rooms') {
      const list = Array.from(rooms.values())
        .filter(r => r.clients.size > 0)
        .map(r => ({
          code: r.room.code,
          players: r.clients.size,
          bots: r.room.botTarget,
          mapType: r.room.map.type,
        }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ mode: 'ws', ready: true, rooms: list }));
      return;
    }
    handle(req, res, parsedUrl);
  });

  const wss = new WebSocketServer({ server, path: '/ws' });
  let clientSeq = 1;

  wss.on('connection', (ws) => {
    let curRoom = null;
    let playerId = null;

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      if (msg.t === 'create' || msg.t === 'join') {
        if (curRoom && playerId) {
          curRoom.room.removePlayer(playerId);
          curRoom.clients.delete(ws);
        }
        const code = msg.t === 'create' ? makeCode() : (msg.code || 'OPEN');
        curRoom = getOrCreateRoom(code, { mapPref: msg.mapPref || 'random', bots: msg.bots ?? 4 });
        playerId = `p_${clientSeq++}`;
        const agent = curRoom.room.addHuman(playerId, msg.name, Number(msg.colorId) || 0);
        curRoom.clients.set(ws, playerId);
        ws.send(JSON.stringify({ t: 'welcome', id: playerId, code: curRoom.room.code, colorId: agent.colorId, mapType: curRoom.room.map.type, net: 'WS' }));
        ws.send(JSON.stringify(curRoom.room.snapshot(true)));
        curRoom.lastSentGridVer = curRoom.room.gridVer;
        return;
      }

      if (!curRoom || !playerId) return;

      if (msg.t === 'in') {
        curRoom.room.setInput(playerId, Number(msg.ang));
      } else if (msg.t === 'reset') {
        curRoom.room.resetMatch(msg.mapPref || curRoom.room.mapPref);
      } else if (msg.t === 'cfg') {
        curRoom.room.setSettings({ mapPref: msg.mapPref, bots: Number(msg.bots) });
      }
    });

    ws.on('close', () => {
      if (curRoom && playerId) {
        curRoom.room.removePlayer(playerId);
        curRoom.clients.delete(ws);
        if (curRoom.clients.size === 0 && curRoom.room.code !== 'OPEN') {
          rooms.delete(curRoom.room.code);
        }
      }
    });
  });

  // Authoritative 30 Hz physics tick & 30 Hz dirty-RLE state broadcast (zero jitter, tiny bandwidth!)
  setInterval(() => {
    for (const [code, entry] of rooms.entries()) {
      if (entry.clients.size === 0) {
        if (code !== 'OPEN' && Date.now() - entry.room.lastActivity > 60_000) rooms.delete(code);
        continue;
      }
      entry.room.step();
      const needRle = entry.room.gridVer !== entry.lastSentGridVer;
      if (needRle) entry.lastSentGridVer = entry.room.gridVer;
      const snap = JSON.stringify(entry.room.snapshot(needRle));
      for (const ws of entry.clients.keys()) {
        if (ws.readyState === 1) ws.send(snap);
      }
    }
  }, 33);

  server.listen(port, host, () => {
    const ips = Object.values(os.networkInterfaces())
      .flat()
      .filter(n => n && n.family === 'IPv4' && !n.internal)
      .map(n => `http://${n.address}:${port}`);
    console.log(`\nPaper.io 2 Online Multiplayer ready!`);
    console.log(`  Local: http://localhost:${port}`);
    if (ips.length) console.log(`  LAN:   ${ips.join(', ')}`);
    console.log('');
  });
});
