// Vercel-native WebRTC P2P multiplayer transport powered by PeerJS + our exact GameRoom engine.
// Zero custom server, zero Redis, zero 5-minute Hobby timeouts, and direct friend-to-friend sync!
import { GameRoom } from './gameEngine.mjs';

const ROOM_PREFIX = 'pio2v2-room-';
const CHUNK_SIZE = 9000;
const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
  ],
};

// Split large JSON polygon snapshots into <=9KB chunks so Android/iOS Chrome WebRTC DataChannels NEVER drop them!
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
      entry = { parts: new Array(msg.n), got: 0, ts: Date.now() };
      pending.set(msg._ch, entry);
      if (pending.size > 16) {
        const oldest = pending.keys().next().value;
        pending.delete(oldest);
      }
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

export function cleanRoomCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6) || 'OPEN';
}

export async function startP2PSession({ mode, code, name, colorId, mapPref, bots, onMessage, onError, onClose }) {
  const { Peer } = await import('peerjs');
  const isQuickPlay = mode === 'join' && cleanRoomCode(code) === 'OPEN';
  const targetCode = mode === 'create' ? makeRoomCode() : cleanRoomCode(code);

  let closed = false;
  let peer = null;
  let loopId = null;
  let tickerWorker = null;
  let activeConn = null;
  let room = null;
  let clients = null; // Map<conn, { pid, lastSentGridVer }>
  let currentHandler = () => {};
  let chunkSeq = 1;
  const nextCid = () => chunkSeq++;

  const stopLoop = () => {
    if (loopId) { clearInterval(loopId); loopId = null; }
    if (tickerWorker) { try { tickerWorker.terminate(); } catch {} tickerWorker = null; }
  };

  const startLoop = (fn, ms) => {
    // Inline Blob Worker avoids Chrome's aggressive 1 Hz throttling on backgrounded host tabs!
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

  const startHost = (roomCode, fallbackToJoinOnTaken) => {
    if (closed) return;
    room = new GameRoom(roomCode, { mapPref: mapPref || 'random', bots: Number.isFinite(bots) ? bots : 6 });
    clients = new Map();
    let seq = 1;
    let hostStarted = false;

    const beginHostPlay = () => {
      if (hostStarted || closed) return;
      hostStarted = true;
      const hostAgent = room.addHuman('host', name, Number(colorId) || 0);
      onMessage({
        t: 'welcome',
        id: 'host',
        code: room.code,
        colorId: hostAgent.colorId,
        mapType: room.map.type,
        net: 'HOST',
      });
      onMessage(room.snapshot(true));

      let hostLastGv = room.gridVer;
      let lastRemoteFullAt = 0;
      let tickNo = 0;
      // HOST runs at silky 60 Hz locally; remote P2P guests get 20 Hz slim (~350B) + <=8 Hz full polygon snapshots!
      startLoop(() => {
        if (closed || !room) return;
        tickNo++;
        room.step(0.5);
        const gv = room.gridVer;
        const hostDirty = gv !== hostLastGv;
        const hostSnap = room.snapshot(hostDirty);
        if (hostDirty) hostLastGv = gv;
        onMessage(hostSnap);

        if (clients.size > 0) {
          const hasImportant = room.events.some((e) => e.type === 'kill' || e.type === 'win' || e.type === 'newmap');
          const nowMs = Date.now();
          const allowFull = hasImportant || (nowMs - lastRemoteFullAt >= 125);
          if (tickNo % 3 === 0 || hasImportant) {
            let fullSnap = null;
            let slimSnap = null;
            let sentFull = false;
            for (const [conn, info] of clients.entries()) {
              if (!conn.open) continue;
              if (info.lastSentGridVer !== gv && allowFull) {
                if (!fullSnap) fullSnap = room.snapshot(true);
                sendChunked(conn, fullSnap, nextCid);
                info.lastSentGridVer = gv;
                sentFull = true;
              } else {
                if (!slimSnap) slimSnap = room.snapshot(false);
                sendChunked(conn, slimSnap, nextCid);
              }
            }
            if (sentFull) lastRemoteFullAt = nowMs;
          }
        }
      }, 16);

      currentHandler = (msg) => {
        if (!room) return;
        if (msg.t === 'in') room.setInput('host', Number(msg.ang));
        else if (msg.t === 'reset') room.resetMatch(msg.mapPref || room.mapPref);
        else if (msg.t === 'cfg') room.setSettings({ mapPref: msg.mapPref, bots: Number(msg.bots) });
      };
    };

    // Start local gameplay right away while PeerJS registers signaling (or immediately if signaling is slow)
    if (!fallbackToJoinOnTaken) beginHostPlay();

    let p;
    try {
      p = new Peer(ROOM_PREFIX + roomCode, { config: ICE_CONFIG });
    } catch (e) {
      // Insecure HTTP mobile browsers may block WebRTC; keep local host+bots match playable cleanly!
      if (!hostStarted) beginHostPlay();
      onMessage({ t: 'net', net: 'LOCAL' });
      return;
    }
    peer = p;

    p.on('open', () => {
      if (closed) return;
      beginHostPlay();
      onMessage({ t: 'net', net: 'HOST' });
    });

    p.on('connection', (conn) => {
      if (closed) return;
      let pid = null;
      const info = { pid: null, lastSentGridVer: 0 };
      clients.set(conn, info);

      const onGuestData = makeReassembler((msg) => {
        if (!room) return;
        if (msg.t === 'join') {
          if (pid) room.removePlayer(pid);
          pid = `p_${seq++}`;
          info.pid = pid;
          const ag = room.addHuman(pid, msg.name, Number(msg.colorId) || 0);
          sendChunked(conn, {
            t: 'welcome',
            id: pid,
            code: room.code,
            colorId: ag.colorId,
            mapType: room.map.type,
            net: 'P2P',
          }, nextCid);
          sendChunked(conn, room.snapshot(true), nextCid);
          info.lastSentGridVer = room.gridVer;
          return;
        }
        if (!pid) return;
        if (msg.t === 'in') room.setInput(pid, Number(msg.ang));
        else if (msg.t === 'reset') room.resetMatch(msg.mapPref || room.mapPref);
        else if (msg.t === 'cfg') room.setSettings({ mapPref: msg.mapPref, bots: Number(msg.bots) });
      });
      conn.on('data', onGuestData);

      const drop = () => {
        if (pid && room) { room.removePlayer(pid); pid = null; }
        clients.delete(conn);
      };
      conn.on('close', drop);
      conn.on('error', drop);
    });

    p.on('error', (err) => {
      if (closed) return;
      if (err?.type === 'unavailable-id') {
        if (fallbackToJoinOnTaken) {
          try { p.destroy(); } catch {}
          peer = null;
          room = null;
          clients = null;
          startGuest(roomCode, false);
          return;
        }
        if (mode === 'create') {
          // Rare 4-char collision: retry with a fresh code
          const retry = makeRoomCode();
          teardown();
          closed = false;
          startHost(retry, false);
          return;
        }
      }
      // If signaling temporarily fails after host already started, keep solo+bots match alive!
      onMessage({ t: 'net', net: 'LOCAL' });
      if (!hostStarted) {
        if (fallbackToJoinOnTaken) beginHostPlay();
        else onError?.(`Signaling issue: ${err?.message || err?.type || 'Could not host room'}`);
      }
    });
  };

  const startGuest = (roomCode, allowHostFallback) => {
    if (closed) return;
    let joined = false;
    let openTimer = null;

    let p;
    try {
      p = new Peer({ config: ICE_CONFIG });
    } catch (e) {
      if (allowHostFallback) {
        startHost(roomCode, false);
        return;
      }
      onError?.('WebRTC unavailable over HTTP here — open on HTTPS (Vercel) or use Create Room.');
      return;
    }
    peer = p;

    const fallbackToHost = () => {
      if (closed || joined) return;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      try { p.destroy(); } catch {}
      peer = null;
      activeConn = null;
      startHost(roomCode, false);
    };

    p.on('open', () => {
      if (closed) return;
      const conn = p.connect(ROOM_PREFIX + roomCode, {
        reliable: true,
        serialization: 'json',
      });
      activeConn = conn;

      openTimer = setTimeout(() => {
        if (closed || joined) return;
        if (allowHostFallback) fallbackToHost();
        else {
          teardown();
          onError?.(`Room ${roomCode} not found or host is offline.`);
        }
      }, 6500);

      conn.on('open', () => {
        if (closed) return;
        joined = true;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        conn.send({ t: 'join', name, colorId: Number(colorId) || 0 });
        currentHandler = (msg) => {
          if (conn.open) { try { conn.send(msg); } catch {} }
        };
      });

      const onHostData = makeReassembler((msg) => {
        if (closed || !msg || typeof msg !== 'object') return;
        onMessage(msg);
      });
      conn.on('data', onHostData);

      conn.on('close', () => {
        if (closed) return;
        if (openTimer) { clearTimeout(openTimer); openTimer = null; }
        if (!joined && allowHostFallback) {
          fallbackToHost();
          return;
        }
        teardown();
        onError?.('Host left the room.');
        onClose?.();
      });

      conn.on('error', () => {
        if (closed) return;
        if (!joined && allowHostFallback) fallbackToHost();
      });
    });

    p.on('error', (err) => {
      if (closed) return;
      if (openTimer) { clearTimeout(openTimer); openTimer = null; }
      if (!joined && allowHostFallback && err?.type === 'peer-unavailable') {
        fallbackToHost();
        return;
      }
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

  if (mode === 'create') {
    startHost(targetCode, false);
  } else if (isQuickPlay) {
    // Quick Play tries joining OPEN first; if nobody hosts OPEN yet, you become host cleanly!
    startGuest('OPEN', true);
  } else {
    startGuest(targetCode, false);
  }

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
