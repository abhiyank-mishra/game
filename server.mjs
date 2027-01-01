import { createServer } from 'node:http';
import { parse } from 'node:url';
import os from 'node:os';
import next from 'next';
import { WebSocketServer } from 'ws';
import { GameRoom } from './lib/gameEngine.mjs';
import { BluffRoom } from './lib/bluffEngine.mjs';
import { dispatchBluffAction } from './lib/bluffP2P.mjs';

const dev = process.env.NODE_ENV !== 'production';
const port = parseInt(process.env.PORT || '3000', 10);
const host = '0.0.0.0';

const app = next({ dev, hostname: host, port });
const handle = app.getRequestHandler();

const rooms = new Map(); // Paper.io: code -> { room, clients: Map<ws, playerId>, lastSentGridVer }
const bluffRooms = new Map(); // Bluff: code -> { room, clients: Map<ws, playerId> }

function makeCode(map) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  } while (map.has(code));
  return code;
}

function getOrCreatePaperRoom(code, opts = {}) {
  const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const key = clean || 'OPEN';
  if (!rooms.has(key)) {
    rooms.set(key, { room: new GameRoom(key, opts), clients: new Map(), lastSentGridVer: 0 });
  }
  return rooms.get(key);
}

function broadcastBluff(entry) {
  for (const [ws, pid] of entry.clients.entries()) {
    if (ws.readyState === 1 && pid) {
      ws.send(JSON.stringify(entry.room.viewFor(pid)));
    }
  }
}

app.prepare().then(() => {
  const server = createServer((req, res) => {
    const parsedUrl = parse(req.url || '/', true);
    if (parsedUrl.pathname === '/api/rooms') {
      const list = Array.from(rooms.values())
        .filter((r) => r.clients.size > 0)
        .map((r) => ({
          code: r.room.code,
          players: r.clients.size,
          bots: r.room.botTarget,
          mapType: r.room.map.type,
        }));
      const bluffList = Array.from(bluffRooms.values())
        .filter((r) => r.clients.size > 0)
        .map((r) => ({
          code: r.room.code,
          players: r.clients.size,
          phase: r.room.phase,
          decks: r.room.deckCount,
        }));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ mode: 'ws', ready: true, rooms: list, bluffRooms: bluffList }));
      return;
    }
    handle(req, res, parsedUrl);
  });

  const paperWss = new WebSocketServer({ noServer: true });
  const bluffWss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    const { pathname } = parse(req.url || '/');
    if (pathname === '/ws') {
      paperWss.handleUpgrade(req, socket, head, (ws) => paperWss.emit('connection', ws, req));
    } else if (pathname === '/ws/bluff') {
      bluffWss.handleUpgrade(req, socket, head, (ws) => bluffWss.emit('connection', ws, req));
    }
    // Let Next.js HMR handle /_next/webpack-hmr upgrades cleanly!
  });

  // ---- Paper.io WebSocket rooms ----
  let clientSeq = 1;
  paperWss.on('connection', (ws) => {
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
        const code = msg.t === 'create' ? makeCode(rooms) : (msg.code || 'OPEN');
        curRoom = getOrCreatePaperRoom(code, { mapPref: msg.mapPref || 'random', bots: msg.bots ?? 4 });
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

  // ---- Bluff WebSocket rooms (server-authoritative anti-cheat, 3–12 friends, zero bots) ----
  let bluffSeq = 1;
  bluffWss.on('connection', (ws) => {
    let curEntry = null;
    let playerId = null;

    ws.on('message', (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      if (msg.t === 'create' || msg.t === 'join') {
        if (curEntry && playerId) {
          curEntry.room.removePlayer(playerId);
          curEntry.clients.delete(ws);
          if (curEntry.clients.size === 0) bluffRooms.delete(curEntry.room.code);
          else broadcastBluff(curEntry);
          curEntry = null;
          playerId = null;
        }

        if (msg.t === 'create') {
          const code = makeCode(bluffRooms);
          const room = new BluffRoom(code, { deckCount: msg.deckCount, deckTheme: msg.deckTheme });
          const entry = { room, clients: new Map() };
          bluffRooms.set(code, entry);
          const pid = `b_${bluffSeq++}`;
          room.addPlayer(pid, msg.name, true);
          entry.clients.set(ws, pid);
          curEntry = entry;
          playerId = pid;
          ws.send(JSON.stringify({ t: 'welcome', id: pid, code, net: 'WS' }));
          broadcastBluff(entry);
          return;
        }

        const code = String(msg.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
        const entry = bluffRooms.get(code);
        if (!entry) {
          ws.send(JSON.stringify({ t: 'err', text: `Room ${code || '????'} not found.` }));
          return;
        }
        const pid = `b_${bluffSeq++}`;
        const res = entry.room.addPlayer(pid, msg.name, false);
        if (!res.ok) {
          ws.send(JSON.stringify({ t: 'err', text: res.error }));
          return;
        }
        entry.clients.set(ws, pid);
        curEntry = entry;
        playerId = pid;
        ws.send(JSON.stringify({ t: 'welcome', id: pid, code, net: 'WS' }));
        broadcastBluff(entry);
        return;
      }

      if (!curEntry || !playerId) return;
      const res = dispatchBluffAction(curEntry.room, playerId, msg);
      if (res && !res.ok && res.error) {
        ws.send(JSON.stringify({ t: 'toast', text: res.error }));
      }
      broadcastBluff(curEntry);
    });

    ws.on('close', () => {
      if (curEntry && playerId) {
        curEntry.room.removePlayer(playerId);
        curEntry.clients.delete(ws);
        if (curEntry.clients.size === 0) {
          bluffRooms.delete(curEntry.room.code);
        } else {
          broadcastBluff(curEntry);
        }
      }
    });
  });

  // Authoritative 30 Hz Paper.io physics tick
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

  // Bluff timer tick (handles reveal flip auto-advance & last-card challenge countdown)
  setInterval(() => {
    for (const [code, entry] of bluffRooms.entries()) {
      if (entry.clients.size === 0) {
        if (Date.now() - entry.room.lastActivity > 60_000) bluffRooms.delete(code);
        continue;
      }
      if (entry.room.tick()) broadcastBluff(entry);
    }
  }, 220);

  server.listen(port, host, () => {
    const ips = Object.values(os.networkInterfaces())
      .flat()
      .filter((n) => n && n.family === 'IPv4' && !n.internal)
      .map((n) => `http://${n.address}:${port}`);
    console.log(`\nGame Hub Multiplayer ready!`);
    console.log(`  Local: http://localhost:${port}`);
    if (ips.length) console.log(`  LAN:   ${ips.join(', ')}`);
    console.log('');
  });
});
