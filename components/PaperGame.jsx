'use client';

import { useEffect, useRef, useState } from 'react';
import { startP2PSession } from '../lib/p2pSession.mjs';

const G = 96;
const C = G / 2;
const MAP_BINS = 144;
const PAL = [
  null,
  { fill: '#2b95ff', top: '#68b9ff', rim: '#1152a3', trail: '#7ec7ff' },
  { fill: '#fb7185', top: '#ffa6b4', rim: '#be123c', trail: '#fecdd3' },
  { fill: '#10b981', top: '#50e3b2', rim: '#086949', trail: '#84ecc8' },
  { fill: '#f5b82e', top: '#ffd86b', rim: '#a86f04', trail: '#ffe38c' },
  { fill: '#a855f7', top: '#cc94ff', rim: '#6b21a8', trail: '#dfbeff' },
  { fill: '#06b6d4', top: '#5ce5fa', rim: '#0e7490', trail: '#90ecfb' },
  { fill: '#f97316', top: '#ffa461', rim: '#c2410c', trail: '#fdba74' },
  { fill: '#84cc16', top: '#b5ed58', rim: '#4d7c0f', trail: '#d9f99d' },
  { fill: '#ef4444', top: '#ff7e7e', rim: '#991b1b', trail: '#ffa6a6' },
  { fill: '#14b8a6', top: '#5eead4', rim: '#0f766e', trail: '#99f6e4' },
];
const getPal = (c) => PAL[c] || PAL[1];

const FOAM = Array.from({ length: 44 }, () => ({
  ang: Math.random() * Math.PI * 2,
  rOff: 0.9 + Math.random() * 8.5,
  spd: (Math.random() < 0.5 ? 1 : -1) * (0.025 + Math.random() * 0.055),
  sz: 2.5 + Math.random() * 4.5,
}));

function decodeRLE(rle) {
  const arr = new Uint8Array(G * G);
  let idx = 0;
  for (let i = 0; i < rle.length; i += 2) {
    const c = rle[i], cnt = rle[i + 1];
    arr.fill(c, idx, Math.min(G * G, idx + cnt));
    idx += cnt;
  }
  return arr;
}

const EDGE_W = G + 1;

// Visually close only isolated 1-cell trapped pinholes (3+ cardinal neighbors share one color)
// without expanding real territory boundaries or eating neighboring open floor.
function smoothRenderGrid(src) {
  const g = new Uint8Array(src);
  for (let y = 1; y < G - 1; y++) {
    const row = y * G;
    for (let x = 1; x < G - 1; x++) {
      const i = row + x;
      if (g[i] !== 0) continue;
      const n = src[i - G], s = src[i + G], w = src[i - 1], e = src[i + 1];
      if (n && ((n === s && n === w) || (n === s && n === e) || (n === w && n === e))) {
        g[i] = n;
      } else if (s && s === w && s === e) {
        g[i] = s;
      }
    }
  }
  return g;
}

// Trace exact unit-grid boundary loops per color, run bounded shared-vertex Taubin smoothing
// (zero area loss, melts boxy 90° staircases without inflating spikes!),
// and emit symmetric C1 quadratic B-spline Path2Ds so shared borders never gap or overlap.
function buildCurvedPaths(rawGrid) {
  const grid = smoothRenderGrid(rawGrid);
  const edgesByColor = new Map();
  const nbrs = new Map();
  const linkUndir = (a, b) => {
    let s = nbrs.get(a);
    if (!s) { s = new Set(); nbrs.set(a, s); }
    s.add(b);
  };
  const pushEdge = (c, sx, sy, ex, ey, dir) => {
    let m = edgesByColor.get(c);
    if (!m) { m = new Map(); edgesByColor.set(c, m); }
    const k = sy * EDGE_W + sx;
    const k2 = ey * EDGE_W + ex;
    let list = m.get(k);
    if (!list) { list = []; m.set(k, list); }
    list.push({ ex, ey, dir });
    linkUndir(k, k2);
    linkUndir(k2, k);
  };

  for (let y = 0; y < G; y++) {
    const row = y * G;
    for (let x = 0; x < G; x++) {
      const c = grid[row + x];
      if (!c) continue;
      if (y === 0 || grid[row - G + x] !== c) pushEdge(c, x, y, x + 1, y, 0);
      if (x === G - 1 || grid[row + x + 1] !== c) pushEdge(c, x + 1, y, x + 1, y + 1, 1);
      if (y === G - 1 || grid[row + G + x] !== c) pushEdge(c, x + 1, y + 1, x, y + 1, 2);
      if (x === 0 || grid[row + x - 1] !== c) pushEdge(c, x, y + 1, x, y, 3);
    }
  }

  // Flat-array Taubin smoothing across ALL shared boundary vertices (< 0.5 ms!)
  const vCount = nbrs.size;
  const vIdx = new Map();
  const ox = new Float32Array(vCount);
  const oy = new Float32Array(vCount);
  const px = new Float32Array(vCount);
  const py = new Float32Array(vCount);
  const tx = new Float32Array(vCount);
  const ty = new Float32Array(vCount);
  const n0 = new Int32Array(vCount).fill(-1);
  const n1 = new Int32Array(vCount).fill(-1);
  const pinnedMap = new Uint8Array(vCount);

  let vi = 0;
  for (const k of nbrs.keys()) {
    vIdx.set(k, vi);
    const x = k % EDGE_W;
    const y = (k / EDGE_W) | 0;
    ox[vi] = x; oy[vi] = y;
    px[vi] = x; py[vi] = y;
    vi++;
  }
  for (const [k, nbSet] of nbrs.entries()) {
    const id = vIdx.get(k);
    if (nbSet.size !== 2) {
      pinnedMap[id] = 1;
    } else {
      const it = nbSet.values();
      n0[id] = vIdx.get(it.next().value);
      n1[id] = vIdx.get(it.next().value);
    }
  }

  const MAX_SHIFT = 0.6;
  const smoothPass = (factor) => {
    for (let i = 0; i < vCount; i++) {
      if (pinnedMap[i]) { tx[i] = px[i]; ty[i] = py[i]; continue; }
      const a = n0[i], b = n1[i];
      const ax = (px[a] + px[b]) * 0.5;
      const ay = (py[a] + py[b]) * 0.5;
      let nx = px[i] + factor * (ax - px[i]);
      let ny = py[i] + factor * (ay - py[i]);
      const dx = nx - ox[i], dy = ny - oy[i];
      const d = Math.hypot(dx, dy);
      if (d > MAX_SHIFT) {
        const s = MAX_SHIFT / d;
        nx = ox[i] + dx * s;
        ny = oy[i] + dy * s;
      }
      tx[i] = nx; ty[i] = ny;
    }
    px.set(tx); py.set(ty);
  };
  for (let it = 0; it < 12; it++) {
    smoothPass(0.5);
    smoothPass(-0.5);
  }

  const result = [];
  for (const [c, edgeMap] of edgesByColor.entries()) {
    const path = new Path2D();
    for (const [startKey, startList] of edgeMap.entries()) {
      while (startList.length > 0) {
        const first = startList.pop();
        const sx0 = startKey % EDGE_W;
        const sy0 = (startKey / EDGE_W) | 0;
        const keys = [startKey];
        let cx = first.ex, cy = first.ey, dir = first.dir;
        let guard = 0;
        while ((cx !== sx0 || cy !== sy0) && guard++ < 25000) {
          const k = cy * EDGE_W + cx;
          keys.push(k);
          const list = edgeMap.get(k);
          if (!list || list.length === 0) break;
          let pickIdx = 0;
          if (list.length > 1) {
            const pref = [(dir + 1) & 3, dir, (dir + 3) & 3];
            for (let p = 0; p < pref.length; p++) {
              const found = list.findIndex((e) => e.dir === pref[p]);
              if (found !== -1) { pickIdx = found; break; }
            }
          }
          const next = list.splice(pickIdx, 1)[0];
          cx = next.ex; cy = next.ey; dir = next.dir;
        }

        const n = keys.length;
        if (n < 3) continue;
        const ids = new Int32Array(n);
        for (let i = 0; i < n; i++) ids[i] = vIdx.get(keys[i]);

        const i0 = ids[0], iLast = ids[n - 1];
        const stX = pinnedMap[i0] ? px[i0] : (px[iLast] + px[i0]) * 0.5;
        const stY = pinnedMap[i0] ? py[i0] : (py[iLast] + py[i0]) * 0.5;
        path.moveTo(stX, stY);
        for (let i = 0; i < n; i++) {
          const cur = ids[i];
          const nxt = ids[(i + 1) % n];
          if (pinnedMap[cur]) {
            if (i > 0) path.lineTo(px[cur], py[cur]);
            if (!pinnedMap[nxt]) path.lineTo((px[cur] + px[nxt]) * 0.5, (py[cur] + py[nxt]) * 0.5);
          } else {
            path.quadraticCurveTo(px[cur], py[cur], (px[cur] + px[nxt]) * 0.5, (py[cur] + py[nxt]) * 0.5);
          }
        }
        path.closePath();
      }
    }
    result.push({ c, path });
  }
  return result;
}

function rrect(ctx, x, y, w, h, r) {
  if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function traceIsland(ctx, radii, mid, cs, oy = 0, rAdd = 0) {
  ctx.beginPath();
  for (let i = 0; i <= MAP_BINS; i++) {
    const idx = i % MAP_BINS;
    const th = (idx / MAP_BINS) * Math.PI * 2;
    const r = (radii[idx] + rAdd) * cs;
    const x = mid + Math.cos(th) * r;
    const y = mid + oy + Math.sin(th) * r;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function radiusAt(radii, ang) {
  const a = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const f = (a / (Math.PI * 2)) * MAP_BINS;
  const i0 = Math.floor(f) % MAP_BINS, i1 = (i0 + 1) % MAP_BINS, fr = f - Math.floor(f);
  return radii[i0] * (1 - fr) + radii[i1] * fr;
}

export default function PaperGame() {
  const canvasRef = useRef(null);
  const transportRef = useRef(null);
  const stateRef = useRef(null);
  const gridRef = useRef(new Uint8Array(G * G));
  const pathsRef = useRef([]);
  const prevColorPathMapRef = useRef(new Map());
  const lastRleKeyRef = useRef('');
  const snapBufRef = useRef([]);
  const lastRafRef = useRef(0);
  const camRef = useRef({ x: C, y: C, cs: 26 });
  const fxRef = useRef({ particles: [], waves: [], popups: [], takeovers: [] });
  const myIdRef = useRef(null);
  const netModeRef = useRef('P2P');
  const ptrRef = useRef({ active: false, x: 0, y: 0 });
  const myScreenRef = useRef({ x: 0, y: 0 });
  const lastSendRef = useRef(0);
  const floorPatRef = useRef(null);

  const [inGame, setInGame] = useState(false);
  const [name, setName] = useState('Player');
  const [colorId, setColorId] = useState(1);
  const [roomInput, setRoomInput] = useState('');
  const [mapPref, setMapPref] = useState('random');
  const [bots, setBots] = useState(6);
  const [connErr, setConnErr] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [roomCode, setRoomCode] = useState('');
  const [netMode, setNetMode] = useState('P2P');
  const [copied, setCopied] = useState(false);
  const [hud, setHud] = useState({ pct: 0, kills: 0, mapType: 'circle', lb: [], dead: null, spectating: '', respIn: 0, winner: null, resetIn: 0, feed: [], online: 0 });

  useEffect(() => {
    try {
      const savedName = localStorage.getItem('paperio_name');
      const savedColor = Number(localStorage.getItem('paperio_color'));
      if (savedName) setName(savedName);
      if (savedColor >= 1 && savedColor <= 10) setColorId(savedColor);
      const q = new URLSearchParams(window.location.search).get('room');
      if (q) setRoomInput(q.toUpperCase());
    } catch {}
  }, []);

  function send(obj) {
    transportRef.current?.send(obj);
  }

  function handleServerMsg(msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'welcome') {
      myIdRef.current = msg.id;
      lastRleKeyRef.current = '';
      snapBufRef.current = [];
      prevColorPathMapRef.current = new Map();
      setRoomCode(msg.code);
      if (msg.net) { setNetMode(msg.net); netModeRef.current = msg.net; }
      setConnecting(false);
      setInGame(true);
      const url = new URL(window.location.href);
      url.searchParams.set('room', msg.code);
      window.history.replaceState({}, '', url.toString());
      return;
    }

    if (msg.t === 'state') {
      stateRef.current = msg;
      const oldPathMap = prevColorPathMapRef.current;
      if (msg.rle) {
        const rleKey = msg.gv ? String(msg.gv) : msg.rle.join(',');
        if (rleKey !== lastRleKeyRef.current) {
          lastRleKeyRef.current = rleKey;
          const decoded = decodeRLE(msg.rle);
          gridRef.current = decoded;
          const nextPaths = typeof Path2D !== 'undefined' ? buildCurvedPaths(decoded) : [];
          const nextMap = new Map();
          for (let i = 0; i < nextPaths.length; i++) nextMap.set(nextPaths[i].c, nextPaths[i].path);
          pathsRef.current = nextPaths;
          prevColorPathMapRef.current = nextMap;
        }
      }
      const fx = fxRef.current;

      // Timestamped snapshot buffer for constant-velocity 60Hz interpolation (zero sawtooth jitter!)
      const nowMs = performance.now();
      const aMap = new Map();
      for (const a of msg.a) aMap.set(a.id, { x: a.x, y: a.y, ang: a.ang, alive: a.alive });
      const buf = snapBufRef.current;
      buf.push({ t: nowMs, agents: aMap });
      while (buf.length > 20 || (buf.length > 2 && buf[0].t < nowMs - 700)) buf.shift();

      const feedAdd = [];
      for (const ev of msg.ev || []) {
        const pal = getPal(ev.c);
        if (ev.type === 'kill') {
          const stolenTxt = ev.takenPct > 0 ? ` (+${ev.takenPct}%)` : '';
          feedAdd.push(`${ev.killer || 'Wall'} cut ${ev.victim}${stolenTxt}`);
          const kPal = ev.killerColor ? getPal(ev.killerColor) : pal;
          fx.waves.push({ x: ev.x, y: ev.y, c: kPal.top, life: 28, max: 28, maxR: 6.5 });
          fx.popups.push({ x: ev.x, y: ev.y - 1.2, txt: ev.takenPct > 0 ? `KILL! +${ev.takenPct}%` : 'KILL!', c: '#fde047', life: 48, max: 48 });
          if (ev.takenPct > 0 && ev.killerColor) {
            const victimOldPath = oldPathMap.get(ev.c);
            if (victimOldPath) {
              fx.takeovers.push({ path: victimOldPath, fromC: ev.c, toC: ev.killerColor, x: ev.x, y: ev.y, life: 28, max: 28 });
            }
          }
          for (let i = 0; i < 18; i++) {
            const ang = Math.random() * Math.PI * 2;
            const spd = 0.08 + Math.random() * 0.24;
            fx.particles.push({ x: ev.x, y: ev.y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd, rot: Math.random() * Math.PI, vrot: (Math.random() - 0.5) * 0.25, sz: 0.24 + Math.random() * 0.22, life: 26, max: 26, c: i % 4 === 0 ? '#fff' : kPal.fill });
          }
        } else if (ev.type === 'cap') {
          fx.waves.push({ x: ev.x, y: ev.y, c: pal.top, life: 22, max: 22, maxR: 5.0 });
          fx.popups.push({ x: ev.x, y: ev.y - 1.2, txt: `+${ev.pct}%`, c: pal.top, life: 36, max: 36 });
        } else if (ev.type === 'win') {
          feedAdd.push(`${ev.name} conquered 100%!`);
        }
      }

      const me = msg.a.find((x) => x.id === myIdRef.current);
      const lb = [...msg.a].sort((a, b) => b.pct - a.pct).slice(0, 6);
      const online = msg.a.filter((x) => !x.isBot).length;
      const killerAlive = me && !me.alive && me.deadById ? msg.a.find((x) => x.id === me.deadById && x.alive) : null;
      const leaderAlive = lb.find((x) => x.alive) || lb[0];
      setHud((prev) => ({
        pct: me ? me.pct : 0,
        kills: me ? me.kills : 0,
        mapType: msg.mapType,
        lb,
        dead: me && !me.alive && !msg.win ? (me.deadBy || 'Enemy') : null,
        spectating: me && !me.alive && !msg.win ? (killerAlive?.name || leaderAlive?.name || '') : '',
        respIn: me && !me.alive && !msg.win ? (me.respIn || 0) : 0,
        winner: msg.win,
        resetIn: msg.resetIn || 0,
        online,
        feed: feedAdd.length ? [...feedAdd, ...prev.feed].slice(0, 4) : prev.feed,
      }));
    }
  }

  async function connectAndEnter(mode, customCode = '') {
    setConnErr('');
    setConnecting(true);
    try {
      localStorage.setItem('paperio_name', name.trim() || 'Player');
      localStorage.setItem('paperio_color', String(colorId));
    } catch {}
    if (transportRef.current) {
      const old = transportRef.current;
      transportRef.current = null;
      try { old.close(); } catch {}
    }

    const wsOverride = process.env.NEXT_PUBLIC_WS_URL;
    if (wsOverride) {
      setNetMode('WS');
      netModeRef.current = 'WS';
      const ws = new WebSocket(wsOverride);
      const adapter = {
        send: (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); },
        close: () => { try { ws.close(); } catch {} },
      };
      transportRef.current = adapter;
      ws.onopen = () => {
        if (mode === 'create') adapter.send({ t: 'create', name, colorId, mapPref, bots });
        else adapter.send({ t: 'join', code: customCode || 'OPEN', name, colorId, mapPref, bots });
      };
      ws.onerror = () => { setConnErr('Could not connect to WebSocket server.'); setConnecting(false); setInGame(false); };
      ws.onclose = () => { if (transportRef.current === adapter) { setConnecting(false); setInGame(false); } };
      ws.onmessage = (e) => {
        let msg;
        try { msg = JSON.parse(e.data); } catch { return; }
        handleServerMsg(msg);
      };
      return;
    }

    // Default Vercel-native mode: host-authoritative WebRTC P2P multiplayer (zero custom server needed!)
    try {
      const session = await startP2PSession({
        mode,
        code: customCode || 'OPEN',
        name,
        colorId,
        mapPref,
        bots,
        onMessage: handleServerMsg,
        onError: (errMsg) => {
          setConnErr(errMsg || 'Connection error.');
          setConnecting(false);
          setInGame(false);
        },
        onClose: () => {
          if (transportRef.current === session) {
            setConnecting(false);
            setInGame(false);
          }
        },
      });
      transportRef.current = session;
    } catch (e) {
      setConnErr(e?.message || 'Could not start multiplayer session.');
      setConnecting(false);
      setInGame(false);
    }
  }

  function copyInvite() {
    navigator.clipboard?.writeText(`${window.location.origin}/?room=${roomCode}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  // Aim directly from your cube's ACTUAL rendered screen position to the live cursor/touch point!
  useEffect(() => {
    const pushAim = (cx, cy, force = false) => {
      ptrRef.current.active = true;
      ptrRef.current.x = cx;
      ptrRef.current.y = cy;
      if (!myIdRef.current) return;
      const now = performance.now();
      const minGap = netModeRef.current === 'HOST' ? 16 : 28;
      if (!force && now - lastSendRef.current < minGap) return;
      lastSendRef.current = now;
      const sx = myScreenRef.current.x || window.innerWidth / 2;
      const sy = myScreenRef.current.y || window.innerHeight / 2;
      const dx = cx - sx;
      const dy = cy - sy;
      if (Math.hypot(dx, dy) < 14) return;
      send({ t: 'in', ang: Math.atan2(dy, dx) });
    };
    const onMove = (e) => pushAim(e.clientX, e.clientY);
    const onDown = (e) => pushAim(e.clientX, e.clientY, true);
    const onTouch = (e) => { if (e.touches && e.touches[0]) pushAim(e.touches[0].clientX, e.touches[0].clientY); };
    const onKey = (e) => {
      const m = { d: 0, arrowright: 0, s: Math.PI / 2, arrowdown: Math.PI / 2, a: Math.PI, arrowleft: Math.PI, w: -Math.PI / 2, arrowup: -Math.PI / 2 };
      const k = e.key.toLowerCase();
      if (k in m) {
        ptrRef.current.active = false;
        send({ t: 'in', ang: m[k] });
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerdown', onDown, { passive: true });
    window.addEventListener('touchmove', onTouch, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('touchmove', onTouch);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // 60 FPS Zoomed-In Paper.io 2 Camera Renderer (with viewport culling for giant G=96 island!)
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');

    if (!floorPatRef.current) {
      const fc = document.createElement('canvas');
      fc.width = 48; fc.height = 48;
      const f = fc.getContext('2d');
      f.fillStyle = '#f2faf9'; f.fillRect(0, 0, 48, 48);
      f.fillStyle = '#e6f2f0'; f.fillRect(0, 0, 24, 24); f.fillRect(24, 24, 24, 24);
      floorPatRef.current = fc;
    }

    let raf = 0;
    lastRafRef.current = performance.now();
    const render = () => {
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastRafRef.current) / 1000));
      lastRafRef.current = now;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = window.innerWidth, h = window.innerHeight;
      if (cv.width !== Math.floor(w * dpr) || cv.height !== Math.floor(h * dpr)) {
        cv.width = Math.floor(w * dpr); cv.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const t = now / 1000;

      // Sunlit tropical ocean backdrop
      const og = ctx.createRadialGradient(w * 0.5, h * 0.45, Math.min(w, h) * 0.1, w / 2, h / 2, Math.max(w, h) * 0.78);
      og.addColorStop(0, '#36c2ff');
      og.addColorStop(0.55, '#1285d6');
      og.addColorStop(1, '#074382');
      ctx.fillStyle = og;
      ctx.fillRect(0, 0, w, h);

      const st = stateRef.current;
      const grid = gridRef.current;
      const radii = st ? st.radii : Array(MAP_BINS).fill(42.5);
      const cam = camRef.current;

      // Constant-velocity interpolation: ultra-low 34ms delay when HOST (0ms in-process), 68ms for remote P2P/WS
      const interpPos = new Map();
      const buf = snapBufRef.current;
      const interpDelay = netModeRef.current === 'HOST' ? 38 : 68;
      if (buf.length >= 2) {
        const renderT = now - interpDelay;
        let s0 = buf[0], s1 = buf[buf.length - 1];
        for (let i = 0; i < buf.length - 1; i++) {
          if (buf[i].t <= renderT && renderT <= buf[i + 1].t) {
            s0 = buf[i]; s1 = buf[i + 1];
            break;
          }
          if (buf[i].t > renderT) { s0 = s1 = buf[i]; break; }
        }
        const span = Math.max(1, s1.t - s0.t);
        const alpha = s0 === s1 ? 1 : Math.max(0, Math.min(1, (renderT - s0.t) / span));
        for (const [id, a1] of s1.agents.entries()) {
          const a0 = s0.agents.get(id);
          if (!a0 || !a0.alive || !a1.alive || Math.hypot(a1.x - a0.x, a1.y - a0.y) > 8) {
            interpPos.set(id, { x: a1.x, y: a1.y, ang: a1.ang });
          } else {
            let da = a1.ang - a0.ang;
            while (da > Math.PI) da -= Math.PI * 2;
            while (da < -Math.PI) da += Math.PI * 2;
            interpPos.set(id, {
              x: a0.x + (a1.x - a0.x) * alpha,
              y: a0.y + (a1.y - a0.y) * alpha,
              ang: a0.ang + da * alpha,
            });
          }
        }
      } else if (buf.length === 1) {
        for (const [id, a1] of buf[0].agents.entries()) {
          interpPos.set(id, { x: a1.x, y: a1.y, ang: a1.ang });
        }
      }
      const getPose = (a) => interpPos.get(a.id) || a;

      // Authentic zoomed-in Paper.io 2 follow camera — when dead, spectate your KILLER first!
      const me = st?.a?.find((x) => x.id === myIdRef.current);
      const leader = st?.a?.reduce((best, a) => (!best || a.pct > best.pct ? a : best), null);
      const killer = (me && !me.alive && me.deadById) ? st?.a?.find((x) => x.id === me.deadById && x.alive) : null;
      const focusRaw = (me && me.alive) ? me : (killer || (leader && leader.alive ? leader : null));
      const focusAgent = focusRaw ? getPose(focusRaw) : null;

      const baseCs = Math.max(22, Math.min(w, h) / 18.5);
      const zoomOutFactor = me && me.alive ? Math.max(0.62, 1.0 - (me.pct / 160)) : 0.76;
      const targetCs = inGame && focusAgent ? baseCs * zoomOutFactor : Math.max(8, Math.min(w, h) / 96);
      const targetX = inGame && focusAgent ? focusAgent.x : C;
      const targetY = inGame && focusAgent ? focusAgent.y : C;
      const camLerp = 1 - Math.exp(-(me && me.alive ? 22 : 6.5) * dt);
      const csLerp = 1 - Math.exp(-3.2 * dt);
      cam.x += (targetX - cam.x) * (inGame ? camLerp : 1 - Math.exp(-4 * dt));
      cam.y += (targetY - cam.y) * (inGame ? camLerp : 1 - Math.exp(-4 * dt));
      cam.cs += (targetCs - cam.cs) * csLerp;

      const cs = cam.cs;
      const fx = fxRef.current;
      const ox = w / 2 - cam.x * cs;
      const oy = h / 2 - cam.y * cs;
      const mid = C * cs;

      // Update live screen position of player cube & continuously re-aim toward stationary/moving cursor!
      if (inGame && me && me.alive) {
        const myP = getPose(me);
        const msx = ox + myP.x * cs;
        const msy = oy + myP.y * cs;
        myScreenRef.current.x = msx;
        myScreenRef.current.y = msy;
        if (ptrRef.current.active && myIdRef.current) {
          const minGap = netModeRef.current === 'HOST' ? 16 : 30;
          if (now - lastSendRef.current >= minGap) {
            const dx = ptrRef.current.x - msx;
            const dy = ptrRef.current.y - msy;
            if (Math.hypot(dx, dy) >= 14) {
              lastSendRef.current = now;
              send({ t: 'in', ang: Math.atan2(dy, dx) });
            }
          }
        }
      }

      // Visible world grid bounds for ultra-fast culling on the giant 96x96 island
      const vx0 = Math.max(0, Math.floor((0 - ox) / cs) - 2);
      const vy0 = Math.max(0, Math.floor((0 - oy) / cs) - 2);
      const vx1 = Math.min(G - 1, Math.ceil((w - ox) / cs) + 2);
      const vy1 = Math.min(G - 1, Math.ceil((h - oy) / cs) + 2);

      ctx.save();
      ctx.translate(ox, oy);

      // Pulsing surf waves matching exact giant island contour
      for (const wp of [(t * 0.35) % 1, (t * 0.35 + 0.5) % 1]) {
        ctx.strokeStyle = `rgba(224,242,254,${((1 - wp) * 0.42).toFixed(3)})`;
        ctx.lineWidth = Math.max(2, cs * 0.15);
        traceIsland(ctx, radii, mid, cs, cs * 0.35, 0.5 + wp * 3.8);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(224,242,254,0.38)';
      for (const f of FOAM) {
        const fa = f.ang + t * f.spd;
        const fr = radiusAt(radii, fa) + f.rOff;
        ctx.beginPath(); ctx.arc(mid + Math.cos(fa) * fr * cs, mid + Math.sin(fa) * fr * cs, f.sz, 0, Math.PI * 2); ctx.fill();
      }

      // Drop shadow + 3D sandy cliff skirt
      ctx.fillStyle = 'rgba(6, 40, 78, 0.46)';
      traceIsland(ctx, radii, mid, cs, cs * 0.9, 0.45); ctx.fill();
      const cg = ctx.createLinearGradient(mid, mid, mid, mid + 46 * cs);
      cg.addColorStop(0, '#f3ebd8'); cg.addColorStop(0.65, '#d9cbb0'); cg.addColorStop(1, '#ae9b76');
      ctx.fillStyle = cg;
      traceIsland(ctx, radii, mid, cs, cs * 0.58, 0.16); ctx.fill();

      // Clipped checkerboard island floor + culled 3D beveled territories
      ctx.save();
      traceIsland(ctx, radii, mid, cs, 0, 0); ctx.clip();
      ctx.fillStyle = ctx.createPattern(floorPatRef.current, 'repeat') || '#f8fffe';
      ctx.fillRect(vx0 * cs, vy0 * cs, (vx1 - vx0 + 1) * cs, (vy1 - vy0 + 1) * cs);

      // Draw crisp silky-curved 3D territories (zero boxy grid staircases!)
      const cPaths = pathsRef.current;
      if (cPaths.length > 0) {
        ctx.save();
        ctx.scale(cs, cs);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        // Pass 1: 3D extruded bevel rims shifted downward (drawn first so rims never overlap neighbor tops)
        ctx.save();
        ctx.translate(0, 0.28);
        for (let i = 0; i < cPaths.length; i++) {
          ctx.fillStyle = getPal(cPaths[i].c).rim;
          ctx.fill(cPaths[i].path, 'evenodd');
        }
        ctx.restore();
        // Pass 2: Main curved fills (+ tiny same-color stroke to eliminate subpixel AA hairlines)
        ctx.lineWidth = 0.045;
        for (let i = 0; i < cPaths.length; i++) {
          const p = getPal(cPaths[i].c);
          ctx.fillStyle = p.fill;
          ctx.fill(cPaths[i].path, 'evenodd');
          ctx.strokeStyle = p.fill;
          ctx.stroke(cPaths[i].path);
        }
        // Pass 3: Subtle crisp glossy edge highlight around every curved territory
        ctx.strokeStyle = 'rgba(255,255,255,0.28)';
        ctx.lineWidth = 0.075;
        for (let i = 0; i < cPaths.length; i++) {
          ctx.stroke(cPaths[i].path);
        }
        // Pass 4: Smooth takeover wash animations when a killer absorbs a victim's territory!
        for (let i = fx.takeovers.length - 1; i >= 0; i--) {
          const to = fx.takeovers[i];
          const p = 1 - to.life / to.max;
          const ease = 1 - Math.pow(1 - p, 3);
          const fadeAlpha = (1 - ease) * 0.92;
          const waveR = 0.8 + ease * 42;
          ctx.save();
          // Keep old victim color fading outside expanding killer wave for smooth absorption feel
          ctx.globalAlpha = fadeAlpha;
          ctx.fillStyle = getPal(to.fromC).fill;
          ctx.fill(to.path, 'evenodd');
          // Bright glossy takeover sweep wave across the absorbed territory
          ctx.clip(to.path, 'evenodd');
          ctx.globalAlpha = (1 - ease) * 0.55;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(to.x, to.y, waveR, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          if (--to.life <= 0) fx.takeovers.splice(i, 1);
        }
        ctx.restore();
      } else {
        const bev = Math.max(2.5, cs * 0.24);
        const ds = cs + 0.65;
        for (let y = vy0; y <= vy1; y++) {
          const row = y * G;
          for (let x = vx0; x <= vx1; x++) {
            const c = grid[row + x];
            if (!c) continue;
            const below = y + 1 < G ? grid[row + G + x] : 0;
            if (below !== c) { ctx.fillStyle = getPal(c).rim; ctx.fillRect(x * cs, y * cs + bev, ds, ds); }
          }
        }
        for (let y = vy0; y <= vy1; y++) {
          const row = y * G;
          for (let x = vx0; x <= vx1; x++) {
            const c = grid[row + x];
            if (c) { ctx.fillStyle = getPal(c).fill; ctx.fillRect(x * cs, y * cs, ds, ds); }
          }
        }
      }
      ctx.restore();

      // White crisp island lip
      ctx.strokeStyle = 'rgba(255,255,255,0.94)';
      ctx.lineWidth = Math.max(2.5, cs * 0.14);
      traceIsland(ctx, radii, mid, cs, 0, 0); ctx.stroke();

      // Shockwaves
      for (let i = fx.waves.length - 1; i >= 0; i--) {
        const wv = fx.waves[i];
        const p = 1 - wv.life / wv.max;
        ctx.strokeStyle = wv.c; ctx.globalAlpha = 1 - p; ctx.lineWidth = Math.max(2, (4 - p * 3));
        ctx.beginPath(); ctx.arc(wv.x * cs, wv.y * cs, (0.6 + p * wv.maxR) * cs, 0, Math.PI * 2); ctx.stroke();
        if (--wv.life <= 0) fx.waves.splice(i, 1);
      }
      ctx.globalAlpha = 1;

      if (st && st.a) {
        // Seamless 3D Paper.io 2 ribbon trails (exact matching base color -> merges invisibly into own territory!)
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        for (const a of st.a) {
          if (!a.alive || !a.trail || a.trail.length < 1) continue;
          const ip = getPose(a);
          const pal = getPal(a.c);
          const tPts = [...a.trail, [ip.x, ip.y]];
          const buildTrailPath = () => {
            ctx.beginPath();
            ctx.moveTo(tPts[0][0] * cs, tPts[0][1] * cs);
            if (tPts.length === 2) {
              ctx.lineTo(tPts[1][0] * cs, tPts[1][1] * cs);
            } else {
              for (let i = 1; i < tPts.length - 1; i++) {
                const mx = (tPts[i][0] + tPts[i + 1][0]) * 0.5 * cs;
                const my = (tPts[i][1] + tPts[i + 1][1]) * 0.5 * cs;
                ctx.quadraticCurveTo(tPts[i][0] * cs, tPts[i][1] * cs, mx, my);
              }
              const last = tPts[tPts.length - 1];
              ctx.lineTo(last[0] * cs, last[1] * cs);
            }
          };

          // Soft ambient drop shadow beneath the ribbon
          ctx.save();
          ctx.translate(0, Math.max(2.5, cs * 0.16));
          buildTrailPath();
          ctx.strokeStyle = 'rgba(15,23,42,0.16)';
          ctx.lineWidth = Math.max(5.5, cs * 0.82);
          ctx.stroke();
          ctx.restore();

          // Matching 3D bevel lip underneath (exact same rim color & offset style as territory slabs!)
          ctx.save();
          ctx.translate(0, Math.max(1.8, cs * 0.12));
          buildTrailPath();
          ctx.strokeStyle = pal.rim;
          ctx.lineWidth = Math.max(5, cs * 0.76);
          ctx.stroke();
          ctx.restore();

          // Main seamless ribbon body in EXACT territory fill color (blends invisibly with own territory base!)
          buildTrailPath();
          ctx.strokeStyle = pal.fill;
          ctx.lineWidth = Math.max(5, cs * 0.76);
          ctx.stroke();

          // Subtle glossy center sheen & soft translucent highlight (classic Paper.io 2 ribbon polish)
          ctx.strokeStyle = pal.top;
          ctx.globalAlpha = 0.55;
          ctx.lineWidth = Math.max(3, cs * 0.42);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(255,255,255,0.42)';
          ctx.globalAlpha = 1;
          ctx.lineWidth = Math.max(1.1, cs * 0.14);
          ctx.stroke();

          // Seamless circular anchor weld right where the trail exits the player's territory
          const anchorX = tPts[0][0] * cs, anchorY = tPts[0][1] * cs;
          ctx.fillStyle = pal.fill;
          ctx.beginPath();
          ctx.arc(anchorX, anchorY, Math.max(2.5, cs * 0.42), 0, Math.PI * 2);
          ctx.fill();
        }

        const leaderId = leader?.id;
        for (const a of st.a) {
          if (!a.alive) continue;
          const ip = getPose(a);
          const pal = getPal(a.c);
          const isMe = a.id === myIdRef.current;
          const px = ip.x * cs, py = ip.y * cs;
          if (px < -ox - 100 || px > w - ox + 100 || py < -oy - 100 || py > h - oy + 100) continue;

          const sz = Math.max(14, cs * (isMe ? 1.48 : 1.42));
          const hs = sz / 2, rr = sz * 0.28;

          if (a.boost) {
            ctx.save(); ctx.translate(px, py); ctx.rotate(ip.ang);
            ctx.strokeStyle = 'rgba(224,242,254,0.88)'; ctx.lineWidth = Math.max(2, cs * 0.1);
            for (const oy2 of [-sz * 0.35, 0, sz * 0.35]) {
              ctx.beginPath(); ctx.moveTo(-sz * 0.6, oy2); ctx.lineTo(-sz * 1.45, oy2); ctx.stroke();
            }
            ctx.restore();
          }

          ctx.save(); ctx.translate(px, py); ctx.rotate(ip.ang);
          ctx.fillStyle = 'rgba(15,23,42,0.34)'; ctx.beginPath(); rrect(ctx, -hs + 2, -hs + 4, sz, sz, rr); ctx.fill();
          ctx.fillStyle = pal.rim; ctx.beginPath(); rrect(ctx, -hs, -hs + 3.2, sz, sz, rr); ctx.fill();
          ctx.fillStyle = pal.fill; ctx.beginPath(); rrect(ctx, -hs, -hs - 0.6, sz, sz, rr); ctx.fill();
          ctx.fillStyle = pal.top; ctx.beginPath(); rrect(ctx, -hs * 0.72, -hs * 0.78, sz * 0.72, sz * 0.42, rr * 0.6); ctx.fill();
          ctx.strokeStyle = isMe ? '#ffffff' : 'rgba(255,255,255,0.75)'; ctx.lineWidth = isMe ? 2.6 : 1.6;
          ctx.beginPath(); rrect(ctx, -hs, -hs - 0.6, sz, sz, rr); ctx.stroke();
          ctx.fillStyle = '#fff';
          ctx.beginPath(); ctx.arc(hs * 0.44, -hs * 0.27, sz * 0.145, 0, Math.PI * 2); ctx.arc(hs * 0.44, hs * 0.23, sz * 0.145, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.arc(hs * 0.54, -hs * 0.27, sz * 0.075, 0, Math.PI * 2); ctx.arc(hs * 0.54, hs * 0.23, sz * 0.075, 0, Math.PI * 2); ctx.fill();
          ctx.restore();

          if (a.id === leaderId && a.pct > 0) {
            const bob = Math.sin(t * 5) * 2;
            ctx.save(); ctx.translate(px, py - sz * 0.92 + bob);
            ctx.fillStyle = '#fbbf24'; ctx.strokeStyle = '#78350f'; ctx.lineWidth = 1.4;
            ctx.beginPath(); ctx.moveTo(-9, 4); ctx.lineTo(-9, -4); ctx.lineTo(-3.5, 0); ctx.lineTo(0, -8); ctx.lineTo(3.5, 0); ctx.lineTo(9, -4); ctx.lineTo(9, 4); ctx.closePath();
            ctx.fill(); ctx.stroke(); ctx.restore();
          }

          ctx.font = `bold ${Math.max(11, Math.min(16, Math.round(cs * 0.5)))}px system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.strokeStyle = 'rgba(15,23,42,0.88)'; ctx.lineWidth = 3.5;
          ctx.strokeText(a.name, px, py + sz * 0.95);
          ctx.fillStyle = isMe ? '#7dd3fc' : '#ffffff';
          ctx.fillText(a.name, px, py + sz * 0.95);
        }
      }

      // Confetti particles & popups
      for (let i = fx.particles.length - 1; i >= 0; i--) {
        const pt = fx.particles[i];
        pt.x += pt.vx; pt.y += pt.vy; pt.vx *= 0.91; pt.vy *= 0.91; pt.rot += pt.vrot;
        ctx.save(); ctx.globalAlpha = Math.max(0, pt.life / pt.max);
        ctx.translate(pt.x * cs, pt.y * cs); ctx.rotate(pt.rot);
        ctx.fillStyle = pt.c;
        const r = pt.sz * cs;
        ctx.fillRect(-r, -r * 0.55, r * 2, r * 1.1);
        ctx.restore();
        if (--pt.life <= 0) fx.particles.splice(i, 1);
      }
      for (let i = fx.popups.length - 1; i >= 0; i--) {
        const po = fx.popups[i];
        po.y -= 0.05;
        ctx.globalAlpha = Math.max(0, po.life / po.max);
        ctx.font = `bold ${Math.max(14, Math.round(cs * 0.65))}px ui-monospace, monospace`; ctx.textAlign = 'center';
        ctx.strokeStyle = 'rgba(15,23,42,0.9)'; ctx.lineWidth = 4;
        ctx.strokeText(po.txt, po.x * cs, po.y * cs);
        ctx.fillStyle = po.c; ctx.fillText(po.txt, po.x * cs, po.y * cs);
        if (--po.life <= 0) fx.popups.splice(i, 1);
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // Bottom-left giant-map Minimap + Live Camera Viewport Box!
      if (st && inGame) {
        const mSz = Math.min(126, Math.max(88, Math.floor(w * 0.16)));
        const mcs = mSz / G;
        ctx.save(); ctx.translate(16, h - mSz - 16);
        ctx.fillStyle = 'rgba(10, 22, 40, 0.80)'; ctx.strokeStyle = 'rgba(255,255,255,0.34)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(mSz / 2, mSz / 2, mSz / 2 + 5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();

        ctx.save(); traceIsland(ctx, radii, mSz / 2, mcs, 0, 0); ctx.clip();
        ctx.fillStyle = '#143352'; ctx.fillRect(0, 0, mSz, mSz);
        if (pathsRef.current.length > 0) {
          ctx.save();
          ctx.scale(mcs, mcs);
          for (let i = 0; i < pathsRef.current.length; i++) {
            ctx.fillStyle = getPal(pathsRef.current[i].c).fill;
            ctx.fill(pathsRef.current[i].path, 'evenodd');
          }
          ctx.restore();
        } else {
          for (let y = 0; y < G; y += 2) {
            const row = y * G;
            for (let x = 0; x < G; x += 2) {
              const c = grid[row + x];
              if (c) { ctx.fillStyle = getPal(c).fill; ctx.fillRect(x * mcs, y * mcs, mcs * 2.15, mcs * 2.15); }
            }
          }
        }
        // Subtle live camera view rectangle inside minimap
        ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1;
        ctx.strokeRect(vx0 * mcs, vy0 * mcs, (vx1 - vx0) * mcs, (vy1 - vy0) * mcs);
        ctx.restore();

        for (const a of st.a) {
          if (!a.alive) continue;
          const ip = getPose(a);
          ctx.fillStyle = a.id === myIdRef.current ? '#ffffff' : getPal(a.c).fill;
          ctx.beginPath(); ctx.arc(ip.x * mcs, ip.y * mcs, a.id === myIdRef.current ? 3.8 : 2.5, 0, Math.PI * 2); ctx.fill();
          if (a.id === myIdRef.current) { ctx.strokeStyle = '#0f172a'; ctx.lineWidth = 1.2; ctx.stroke(); }
        }
        ctx.restore();
      }

      raf = requestAnimationFrame(render);
    };
    raf = requestAnimationFrame(render);
    return () => cancelAnimationFrame(raf);
  }, [inGame]);

  return (
    <div className="app-root">
      <canvas ref={canvasRef} className="game-canvas" />

      {!inGame && (
        <div className="lobby-wrap">
          <div className="lobby-card glass">
            <div className="brand">
              <h1>Paper.io 2</h1>
              <span className="brand-badge">Giant Map</span>
            </div>
            <p className="subtitle">96×96 giant island • Curved territories • Kill takeover • 3s auto-respawn</p>

            <label className="field">
              <span>Your Name</span>
              <input className="input" maxLength={14} value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter nickname" />
            </label>

            <div className="field">
              <span>Color</span>
              <div className="swatches">
                {PAL.slice(1).map((p, idx) => (
                  <button key={p.fill} type="button" className={`swatch ${colorId === idx + 1 ? 'active' : ''}`} style={{ background: p.fill }} onClick={() => setColorId(idx + 1)} aria-label={p.name} />
                ))}
              </div>
            </div>

            <div className="row-2">
              <label className="field">
                <span>Map Shape</span>
                <select className="select" value={mapPref} onChange={(e) => setMapPref(e.target.value)}>
                  <option value="random">Random</option>
                  <option value="circle">Circle</option>
                  <option value="blob">Organic Blob</option>
                  <option value="squircle">Squircle</option>
                  <option value="clover">Clover</option>
                  <option value="diamond">Diamond</option>
                </select>
              </label>
              <label className="field">
                <span>Fill Bots</span>
                <select className="select" value={bots} onChange={(e) => setBots(Number(e.target.value))}>
                  <option value={0}>0 (PvP Only)</option>
                  <option value={4}>4 Bots</option>
                  <option value={6}>6 Bots</option>
                  <option value={8}>8 Bots</option>
                </select>
              </label>
            </div>

            <div className="row-2">
              <button className="btn btn-primary" disabled={connecting} onClick={() => connectAndEnter('join', 'OPEN')}>{connecting ? 'Connecting...' : 'Quick Play'}</button>
              <button className="btn btn-secondary" disabled={connecting} onClick={() => connectAndEnter('create')}>Create Room</button>
            </div>

            <div className="divider">or join a friend</div>

            <div className="join-row">
              <input className="input" style={{ textTransform: 'uppercase', letterSpacing: '0.12em' }} maxLength={6} value={roomInput} onChange={(e) => setRoomInput(e.target.value.toUpperCase())} placeholder="ROOM CODE" />
              <button className="btn btn-secondary" disabled={connecting} style={{ whiteSpace: 'nowrap' }} onClick={() => connectAndEnter('join', roomInput.trim() || 'OPEN')}>Join</button>
            </div>

            {connErr && <div className="err">{connErr}</div>}
            <div className="hint">Move with Mouse, Touch Drag, or WASD / Arrow Keys</div>
          </div>
        </div>
      )}

      {inGame && (
        <>
          <div className="hud-tl">
            <div className="hud-pill glass">
              <span style={{ color: '#fbbf24', fontWeight: 700 }}>ROOM {roomCode}</span>
              <span>{hud.pct.toFixed(2)}%</span>
              <span>K:{hud.kills}</span>
              <span style={{ color: '#7dd3fc' }}>{hud.online} live</span>
              <span style={{ color: '#86efac', fontSize: 11 }}>{netMode}</span>
              <span style={{ opacity: 0.75, textTransform: 'uppercase' }}>{hud.mapType}</span>
            </div>
            <div className="bar-wrap">
              <div className="bar-fill" style={{ width: `${Math.min(100, hud.pct)}%` }} />
            </div>
          </div>

          <div className="hud-tr glass">
            <div style={{ fontWeight: 700, opacity: 0.85, fontSize: 11, letterSpacing: '0.06em' }}>LEADERBOARD</div>
            {hud.lb.map((a, i) => (
              <div key={a.id} className="lb-row" style={{ color: a.id === myIdRef.current ? '#7dd3fc' : '#fff', opacity: a.alive ? 1 : 0.45 }}>
                <span className="lb-name"><span className="dot" style={{ background: getPal(a.c).fill }} />{i + 1}. {a.name}</span>
                <span>{a.pct.toFixed(1)}%</span>
              </div>
            ))}
          </div>

          <div className="feed" style={{ bottom: 156 }}>
            {hud.feed.map((f, i) => <div key={`${f}-${i}`} className="feed-item">{f}</div>)}
          </div>

          <div className="hud-controls">
            <button className="btn btn-secondary btn-sm glass" onClick={copyInvite}>{copied ? 'Invite Copied!' : 'Copy Invite Link'}</button>
            <button className="btn btn-secondary btn-sm glass" onClick={() => send({ t: 'reset', mapPref })}>New Map</button>
            <button className="btn btn-secondary btn-sm glass" onClick={() => { transportRef.current?.close(); transportRef.current = null; setInGame(false); }}>Lobby</button>
          </div>
        </>
      )}

      {inGame && hud.winner && (
        <div className="overlay-center">
          <div className="modal-card glass">
            <div style={{ fontSize: 12, color: '#fbbf24', fontWeight: 700, letterSpacing: '0.08em' }}>100% MAP CONQUERED</div>
            <div style={{ fontSize: 28, fontWeight: 800, color: getPal(hud.winner.colorId).top }}>{hud.winner.name} Wins!</div>
            <div style={{ fontSize: 13, color: '#94a3b8' }}>Match complete • Room {roomCode}</div>
            <div className="row-2" style={{ marginTop: 4 }}>
              <button className="btn btn-primary" onClick={() => send({ t: 'reset', mapPref })}>Continue</button>
              <button className="btn btn-secondary" onClick={() => { transportRef.current?.close(); transportRef.current = null; setInGame(false); }}>Main Menu</button>
            </div>
          </div>
        </div>
      )}

      {inGame && hud.dead && !hud.winner && (
        <div className="overlay-center">
          <div className="modal-card glass">
            <div style={{ fontSize: 12, color: '#fda4af', fontWeight: 700, letterSpacing: '0.08em' }}>ELIMINATED</div>
            <div style={{ fontSize: 22, fontWeight: 800 }}>Cut by {hud.dead}</div>
            <div style={{ fontSize: 13, color: '#94a3b8' }}>
              Kills: {hud.kills}{hud.spectating ? ` • Watching ${hud.spectating}` : ''}
            </div>
            <div style={{ fontSize: 15, fontWeight: 700, color: '#7dd3fc' }}>
              {hud.respIn > 0 ? `Auto-respawning in ${Math.ceil(hud.respIn)}s...` : 'Respawning...'}
            </div>
            <div className="bar-wrap" style={{ width: '100%' }}>
              <div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, (1 - hud.respIn / 3) * 100))}%` }} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
