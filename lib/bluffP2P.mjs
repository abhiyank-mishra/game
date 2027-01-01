// Vercel-native WebRTC P2P transport for Bluff multiplayer rooms (3–12 friends, zero bots, zero voice).
import { BluffRoom } from './bluffEngine.mjs';

const ROOM_PREFIX = 'bluffhub-room-';
const CHUNK_SIZE = 9000;
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ],
};

function sendChunked(conn, obj, nextChunkId) {
  if (!conn || !conn.open) return;
  const raw = JSON.stringify(obj);
  if (raw.length <= CHUNK_SIZE) {
    try { conn.send(obj); } catch {}
    return;
  }
  const cid = nextChunkId();
  const total = Math.ceil(raw.length / CHUNK_SIZE);
  for (let i = 0; i < total; i++) {
    try {
      conn.send({ _ch: cid, i, n: total, d: raw.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE) });
    } catch {}
  }
}

function makeReassembler(onComplete) {
  const pending = new Map();
  return (msg) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg._ch === undefined) { onComplete(msg); return; }
    let entry = pending.get(msg._ch);
    if (!entry) {
      entry = { parts: new Array(msg.n), got: 0 };
      pending.set(msg._ch, entry);
      if (pending.size > 16) pending.delete(pending.keys().next().value);
    }
    if (entry.parts[msg.i] === undefined) {
      entry.parts[msg.i] = msg.d;
      entry.got++;
    }
    if (entry.got >= msg.n) {
      pending.delete(msg._ch);
      try { onComplete(JSON.parse(entry.parts.join(''))); } catch {}
    }
  };
}

function makeRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

export function cleanBluffCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
}

export function dispatchBluffAction(room, playerId, msg) {
  if (!room || !playerId || !msg) return { ok: false, error: 'Invalid action.' };
  switch (msg.t) {
    case 'cfg':
      return room.setConfig(playerId, { deckCount: msg.deckCount, deckTheme: msg.deckTheme });
    case 'start':
      return room.startGame(playerId);
    case 'play':
      return room.playCards(playerId, msg.cardIds, msg.rank);
    case 'pass':
      return room.passTurn(playerId);
    case 'bluff':
      return room.callBluff(playerId);
    case 'lobby':
      return room.returnToLobby(playerId);
    case 'fx':
      return room.sendFx(playerId, msg.kind, msg.text);
    default:
      return { ok: false, error: 'Unknown action.' };
  }
}

export async function startBluffP2PSession({ mode, code, name, deckCount, deckTheme, onMessage, onError, onClose }) {
  const { Peer } = await import('peerjs');
  const targetCode = mode === 'create' ? makeRoomCode() : cleanBluffCode(code);
  if (!targetCode) {
    onError?.('Enter a valid room code.');
    return null;
  }

  let closed = false;
  let peer = null;
  let activeConn = null;
  let room = null;
  let clients = null; // Map<conn, pid>
  let loopId = null;
  let tickerWorker = null;
  let currentHandler = () => {};
  let chunkSeq = 1;
  const nextCid = () => chunkSeq++;

  const stopLoop = () => {
    if (loopId) { clearInterval(loopId); loopId = null; }
    if (tickerWorker) { try { tickerWorker.terminate(); } catch {} tickerWorker = null; }
  };

  const startLoop = (fn, ms) => {
    if (typeof Worker !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      try {
        const blob = new Blob([`setInterval(()=>postMessage(1),${ms});`], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        const w = new Worker(url);
        URL.revokeObjectURL(url);
        w.onmessage = fn;
        tickerWorker = w;
        return;
      } catch {}
    }
    loopId = setInterval(fn, ms);
  };

  const teardown = () => {
    closed = true;
    stopLoop();
    if (activeConn) { try { activeConn.close(); } catch {} activeConn = null; }
    if (clients) {
      for (const c of clients.keys()) { try { c.close(); } catch {} }
      clients.clear();
    }
    if (peer) { try { peer.destroy(); } catch {} peer = null; }
    room = null;
  };

  const broadcast = () => {
    if (!room || closed) return;
    onMessage(room.viewFor('host'));
    if (clients) {
      for (const [conn, pid] of clients.entries()) {
        if (pid && conn.open) sendChunked(conn, room.viewFor(pid), nextCid);
      }
    }
  };

  const startHost = (roomCode) => {
    if (closed) return;
    room = new BluffRoom(roomCode, { deckCount, deckTheme });
    room.addPlayer('host', name, true);
    clients = new Map();
    let seq = 1;

    onMessage({ t: 'welcome', id: 'host', code: room.code, net: 'HOST' });
    broadcast();

    startLoop(() => {
      if (closed || !room) return;
      if (room.tick()) broadcast();
    }, 220);

    currentHandler = (msg) => {
      if (!room) return;
      const res = dispatchBluffAction(room, 'host', msg);
      if (res && !res.ok && res.error) onMessage({ t: 'toast', text: res.error });
      broadcast();
    };

    let p;
    try {
      p = new Peer(ROOM_PREFIX + roomCode, { config: ICE_CONFIG });
    } catch {
      onMessage({ t: 'net', net: 'LOCAL' });
      onError?.('WebRTC unavailable here. Friends may not be able to join.');
      return;
    }
    peer = p;

    p.on('open', () => {
      if (!closed) onMessage({ t: 'net', net: 'HOST' });
    });

    p.on('connection', (conn) => {
      if (closed) return;
      let pid = null;
      clients.set(conn, null);

      const onGuestData = makeReassembler((msg) => {
        if (!room || !msg || typeof msg !== 'object') return;
        if (msg.t === 'join') {
          if (pid) room.removePlayer(pid);
          const candidateId = `p_${seq++}`;
          const res = room.addPlayer(candidateId, msg.name, false);
          if (!res.ok) {
            sendChunked(conn, { t: 'err', text: res.error }, nextCid);
            setTimeout(() => { try { conn.close(); } catch {} }, 120);
            return;
          }
          pid = candidateId;
          clients.set(conn, pid);
          sendChunked(conn, { t: 'welcome', id: pid, code: room.code, net: 'P2P' }, nextCid);
          broadcast();
          return;
        }
        if (!pid) return;
        const res = dispatchBluffAction(room, pid, msg);
        if (res && !res.ok && res.error) {
          sendChunked(conn, { t: 'toast', text: res.error }, nextCid);
        }
        broadcast();
      });

      conn.on('data', onGuestData);
      const drop = () => {
        if (pid && room) {
          room.removePlayer(pid);
          pid = null;
          broadcast();
        }
        clients.delete(conn);
      };
      conn.on('close', drop);
      conn.on('error', drop);
    });

    p.on('error', (err) => {
      if (closed) return;
      if (err?.type === 'unavailable-id') {
        const retry = makeRoomCode();
        teardown();
        closed = false;
        startHost(retry);
        return;
      }
      onMessage({ t: 'net', net: 'LOCAL' });
    });
  };

  const startGuest = (roomCode) => {
    if (closed) return;
    let joined = false;
    let openTimer = null;

    let p;
    try {
      p = new Peer({ config: ICE_CONFIG });
    } catch {
      onError?.('WebRTC unavailable here — try HTTPS or LAN mode.');
      return;
    }
    peer = p;

    p.on('open', () => {
      if (closed) return;
      const conn = p.connect(ROOM_PREFIX + roomCode, { reliable: true, serialization: 'json' });
      activeConn = conn;

      openTimer = setTimeout(() => {
        if (closed || joined) return;
        teardown();
        onError?.(`Room ${roomCode} not found or host is offline.`);
      }, 7000);

      conn.on('open', () => {
        if (closed) return;
        joined = true;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        conn.send({ t: 'join', name });
        currentHandler = (msg) => {
          if (conn.open) { try { conn.send(msg); } catch {} }
        };
      });

      const onHostData = makeReassembler((msg) => {
        if (closed || !msg || typeof msg !== 'object') return;
        if (msg.t === 'err') {
          teardown();
          onError?.(msg.text || 'Could not join room.');
          return;
        }
        onMessage(msg);
      });
      conn.on('data', onHostData);

      conn.on('close', () => {
        if (closed) return;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        teardown();
        onError?.('Host closed the room.');
        onClose?.();
      });
    });

    p.on('error', (err) => {
      if (closed) return;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      if (err?.type === 'peer-unavailable') {
        teardown();
        onError?.(`Room ${roomCode} not found or host closed the tab.`);
        return;
      }
      if (!joined) {
        teardown();
        onError?.(`Connection failed: ${err?.message || err?.type || 'Try again'}`);
      }
    });
  };

  if (mode === 'create') startHost(targetCode);
  else startGuest(targetCode);

  return {
    send(msg) {
      if (!closed) currentHandler(msg);
    },
    close() {
      teardown();
      onClose?.();
    },
  };
}
