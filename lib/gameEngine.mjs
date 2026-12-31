// Shared Paper.io 2 online multiplayer simulation engine (authoritative server-side).
// G=96 giant island (~5,500 cells) with RLE-compressed snapshots for ultra-fast real-time sync!
export const G = 96;
export const C = G / 2;
export const MAP_BINS = 144;
export const MAP_TYPES = ['circle', 'blob', 'squircle', 'clover', 'diamond'];
export const MIN_EMPTY_FOR_SPAWN = 25;

export const PALETTE = [
  null,
  { id: 1, name: 'Blue',    fill: '#2b95ff', top: '#68b9ff', rim: '#1152a3', trail: '#7ec7ff' },
  { id: 2, name: 'Coral',   fill: '#fb7185', top: '#ffa6b4', rim: '#be123c', trail: '#fecdd3' },
  { id: 3, name: 'Emerald', fill: '#10b981', top: '#50e3b2', rim: '#086949', trail: '#84ecc8' },
  { id: 4, name: 'Amber',   fill: '#f5b82e', top: '#ffd86b', rim: '#a86f04', trail: '#ffe38c' },
  { id: 5, name: 'Violet',  fill: '#a855f7', top: '#cc94ff', rim: '#6b21a8', trail: '#dfbeff' },
  { id: 6, name: 'Cyan',    fill: '#06b6d4', top: '#5ce5fa', rim: '#0e7490', trail: '#90ecfb' },
  { id: 7, name: 'Orange',  fill: '#f97316', top: '#ffa461', rim: '#c2410c', trail: '#fdba74' },
  { id: 8, name: 'Lime',    fill: '#84cc16', top: '#b5ed58', rim: '#4d7c0f', trail: '#d9f99d' },
  { id: 9, name: 'Crimson', fill: '#ef4444', top: '#ff7e7e', rim: '#991b1b', trail: '#ffa6a6' },
  { id: 10, name: 'Teal',   fill: '#14b8a6', top: '#5eead4', rim: '#0f766e', trail: '#99f6e4' },
];

const BOT_NAMES = ['Blud', 'Ray', 'Mint', 'Nova', 'Kairo', 'Zed', 'Pip', 'Rex'];
const BOT_ARCHETYPES = [
  { key: 'H', trailRange: 9.0, loopMin: 5.5, loopMax: 10.5, speedMul: 0.94, fleeDist: 0.0 },
  { key: 'N', trailRange: 5.5, loopMin: 3.8, loopMax: 6.8,  speedMul: 0.90, fleeDist: 5.8 },
  { key: 'S', trailRange: 6.5, loopMin: 8.0, loopMax: 14.5, speedMul: 0.96, fleeDist: 0.0 },
  { key: 'E', trailRange: 6.0, loopMin: 6.5, loopMax: 12.0, speedMul: 0.92, fleeDist: 4.5 },
];

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function makeMapSpec(reqType = 'random') {
  const type = reqType === 'random' ? MAP_TYPES[Math.floor(Math.random() * MAP_TYPES.length)] : (MAP_TYPES.includes(reqType) ? reqType : 'circle');
  const p2 = Math.random() * Math.PI * 2;
  const p3 = Math.random() * Math.PI * 2;
  const p4 = Math.random() * Math.PI * 2;
  const a2 = type === 'blob' ? (2.2 + Math.random() * 4.0) : 0;
  const a3 = type === 'blob' ? (1.2 + Math.random() * 3.0) : 0;
  const a4 = type === 'blob' ? (0.6 + Math.random() * 2.0) : 0;
  const rot = Math.random() * Math.PI * 2;
  const radii = new Float32Array(MAP_BINS);
  for (let i = 0; i < MAP_BINS; i++) {
    const th = (i / MAP_BINS) * Math.PI * 2;
    let r = 42.5;
    if (type === 'circle') {
      r = 43.0;
    } else if (type === 'squircle') {
      const ct = Math.abs(Math.cos(th)), st = Math.abs(Math.sin(th));
      r = Math.min(43.8, 39.2 / Math.pow(Math.pow(ct, 4) + Math.pow(st, 4), 0.25));
    } else if (type === 'diamond') {
      const ct = Math.abs(Math.cos(th)), st = Math.abs(Math.sin(th));
      r = 43.5 / Math.pow(Math.pow(ct, 1.35) + Math.pow(st, 1.35), 1 / 1.35);
    } else if (type === 'clover') {
      r = 36.5 + 6.2 * Math.cos(4 * (th + rot * 0.25));
    } else {
      r = 36.2 + a2 * Math.cos(2 * th + p2) + a3 * Math.cos(3 * th + p3) + a4 * Math.cos(4 * th + p4);
    }
    radii[i] = Math.max(24.0, Math.min(44.2, r));
  }
  const mask = new Uint8Array(G * G);
  let cells = 0;
  for (let y = 0; y < G; y++) {
    for (let x = 0; x < G; x++) {
      const dx = x + 0.5 - C, dy = y + 0.5 - C;
      if (Math.hypot(dx, dy) <= radiusAt({ radii }, Math.atan2(dy, dx))) {
        mask[y * G + x] = 1;
        cells++;
      }
    }
  }
  return { type, radii: Array.from(radii), mask, cells };
}

export function radiusAt(spec, ang) {
  const a = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const fidx = (a / (Math.PI * 2)) * MAP_BINS;
  const i0 = Math.floor(fidx) % MAP_BINS;
  const i1 = (i0 + 1) % MAP_BINS;
  const fr = fidx - Math.floor(fidx);
  return spec.radii[i0] * (1 - fr) + spec.radii[i1] * fr;
}

export class GameRoom {
  constructor(code, opts = {}) {
    this.code = code;
    this.mapPref = opts.mapPref || 'random';
    this.botTarget = Number.isFinite(opts.bots) ? Math.max(0, Math.min(8, opts.bots)) : 6;
    this.owner = new Uint8Array(G * G);
    this.map = makeMapSpec(this.mapPref);
    this.players = new Map();
    this.nextPid = 1;
    this.ticks = 0;
    this.events = [];
    this.winner = null;
    this.resetTimer = 0;
    this.lastActivity = Date.now();
    this.gridVer = 1;
    this.cachedRle = null;
    this.syncBots();
  }

  _markGridDirty() {
    this.gridVer++;
    this.cachedRle = null;
  }

  _allocColor(prefColor) {
    if (prefColor >= 1 && prefColor <= 10) {
      let used = false;
      for (const a of this.players.values()) if (a.colorId === prefColor) { used = true; break; }
      if (!used) return prefColor;
    }
    for (let c = 1; c <= 10; c++) {
      let used = false;
      for (const a of this.players.values()) if (a.colorId === c) { used = true; break; }
      if (!used) return c;
    }
    return ((this.nextPid - 1) % 10) + 1;
  }

  _countEmpty() {
    let c = 0;
    for (let i = 0; i < G * G; i++) if (this.map.mask[i] && this.owner[i] === 0) c++;
    return c;
  }

  _countOwn(slot) {
    let c = 0;
    for (let i = 0; i < G * G; i++) if (this.owner[i] === slot) c++;
    return c;
  }

  _findSpawn(minHeadDist = 14.0) {
    const alive = Array.from(this.players.values()).filter(a => a.alive);
    const cands = [];
    // Sample every 2nd cell on the huge 96x96 island for instant spawn lookup
    for (let y = 3; y < G - 3; y += 2) {
      for (let x = 3; x < G - 3; x += 2) {
        const i = y * G + x;
        if (!this.map.mask[i] || this.owner[i] !== 0) continue;
        const cx = x + 0.5, cy = y + 0.5;
        if (Math.hypot(cx - C, cy - C) > radiusAt(this.map, Math.atan2(cy - C, cx - C)) - 4.5) continue;
        let nb = 0;
        for (let dy = -2; dy <= 2; dy += 2)
          for (let dx = -2; dx <= 2; dx += 2)
            if (this.map.mask[(y + dy) * G + (x + dx)] && this.owner[(y + dy) * G + (x + dx)] === 0) nb++;
        if (nb >= 7) cands.push([cx, cy]);
      }
    }
    if (cands.length === 0) {
      for (let t = 0; t < 40; t++) {
        const ang = Math.random() * Math.PI * 2;
        const r = Math.random() * Math.max(6, radiusAt(this.map, ang) - 5.5);
        const cx = C + Math.cos(ang) * r, cy = C + Math.sin(ang) * r;
        if (this.map.mask[Math.floor(cy) * G + Math.floor(cx)]) return { x: cx, y: cy };
      }
      return { x: C, y: C };
    }
    for (const reqD of [minHeadDist, 9.0, 5.0, 0]) {
      for (let t = 0; t < Math.min(80, cands.length); t++) {
        const [px, py] = cands[Math.floor(Math.random() * cands.length)];
        let ok = true;
        for (const a of alive) {
          if (Math.hypot(px - a.x, py - a.y) < reqD) { ok = false; break; }
        }
        if (ok) return { x: px, y: py };
      }
    }
    return { x: cands[0][0], y: cands[0][1] };
  }

  _paintSpawnPatch(slot, sx, sy, rad = 3, onlyEmpty = false) {
    let painted = 0;
    const r2 = rad * rad + 1;
    for (let dy = -rad; dy <= rad; dy++) {
      for (let dx = -rad; dx <= rad; dx++) {
        const gx = Math.floor(sx + dx), gy = Math.floor(sy + dy);
        if (gx < 0 || gy < 0 || gx >= G || gy >= G) continue;
        const idx = gy * G + gx;
        if (!this.map.mask[idx] || dx * dx + dy * dy > r2) continue;
        if (onlyEmpty && this.owner[idx] !== 0) continue;
        this.owner[idx] = slot;
        painted++;
      }
    }
    if (painted > 0) this._markGridDirty();
    return painted;
  }

  addHuman(id, name, colorId) {
    const slot = this.nextPid++;
    const cid = this._allocColor(colorId);
    const spot = this._findSpawn(16.0);
    const cleanName = String(name || 'Player').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
    const agent = {
      id, slot, colorId: cid, name: cleanName, isBot: false,
      x: spot.x, y: spot.y, homeX: spot.x, homeY: spot.y,
      lastInX: spot.x, lastInY: spot.y,
      angle: Math.random() * Math.PI * 2,
      targetAngle: null,
      speed: 0.42,
      alive: true, trail: [], trailLen: 0,
      wallBoost: 0, boostSmooth: 0, kills: 0, score: 0,
      respawnTimer: 0, deadBy: '', deadById: '',
      archIdx: -1, botPhase: 'out', botTarget: 8,
    };
    this._paintSpawnPatch(slot, spot.x, spot.y, 3, false);
    this.players.set(id, agent);
    this.lastActivity = Date.now();
    return agent;
  }

  removePlayer(id) {
    const a = this.players.get(id);
    if (!a) return;
    let changed = false;
    for (let i = 0; i < G * G; i++) if (this.owner[i] === a.slot) { this.owner[i] = 0; changed = true; }
    if (changed) this._markGridDirty();
    this.players.delete(id);
    this.syncBots();
  }

  setInput(id, angle) {
    const a = this.players.get(id);
    if (!a || !Number.isFinite(angle)) return;
    a.targetAngle = angle;
    this.lastActivity = Date.now();
  }

  respawnHuman(id) {
    const a = this.players.get(id);
    if (!a || a.isBot || a.alive || this.winner) return;
    const spot = this._findSpawn(13.0);
    a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
    a.lastInX = spot.x; a.lastInY = spot.y;
    a.angle = Math.random() * Math.PI * 2;
    a.trail = []; a.trailLen = 0; a.wallBoost = 0; a.boostSmooth = 0;
    a.alive = true; a.deadBy = ''; a.deadById = ''; a.respawnTimer = 0;
    this._paintSpawnPatch(a.slot, spot.x, spot.y, 3, false);
    this.events.push({ type: 'spawn', x: spot.x, y: spot.y, c: a.colorId, name: a.name });
  }

  setSettings({ mapPref, bots }) {
    if (mapPref && (mapPref === 'random' || MAP_TYPES.includes(mapPref))) this.mapPref = mapPref;
    if (Number.isFinite(bots)) this.botTarget = Math.max(0, Math.min(8, Math.round(bots)));
    this.syncBots();
  }

  syncBots() {
    const curBots = Array.from(this.players.values()).filter(a => a.isBot);
    if (curBots.length > this.botTarget) {
      for (const b of curBots.slice(this.botTarget)) {
        for (let i = 0; i < G * G; i++) if (this.owner[i] === b.slot) this.owner[i] = 0;
        this._markGridDirty();
        this.players.delete(b.id);
      }
    } else {
      for (let i = curBots.length; i < this.botTarget; i++) {
        const id = `bot_${this.nextPid}`;
        const slot = this.nextPid++;
        const cid = this._allocColor(0);
        const archIdx = i % BOT_ARCHETYPES.length;
        const arch = BOT_ARCHETYPES[archIdx];
        const spot = this._findSpawn(15.0);
        const b = {
          id, slot, colorId: cid, name: BOT_NAMES[i % BOT_NAMES.length], isBot: true,
          x: spot.x, y: spot.y, homeX: spot.x, homeY: spot.y,
          lastInX: spot.x, lastInY: spot.y,
          angle: Math.random() * Math.PI * 2, targetAngle: null,
          speed: 0.36 * arch.speedMul,
          alive: true, trail: [], trailLen: 0,
          wallBoost: 0, boostSmooth: 0, kills: 0, score: 0,
          respawnTimer: 0, deadBy: '', deadById: '',
          archIdx, botPhase: 'out', botTarget: arch.loopMin + Math.random() * (arch.loopMax - arch.loopMin),
        };
        this._paintSpawnPatch(slot, spot.x, spot.y, 3, true);
        this.players.set(id, b);
      }
    }
  }

  resetMatch(newMapPref = this.mapPref) {
    this.mapPref = newMapPref;
    this.map = makeMapSpec(this.mapPref);
    this.owner.fill(0);
    this._markGridDirty();
    this.ticks = 0;
    this.winner = null;
    this.resetTimer = 0;
    this.events = [{ type: 'newmap', mapType: this.map.type }];
    for (const a of this.players.values()) {
      const spot = this._findSpawn(15.0);
      a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
      a.lastInX = spot.x; a.lastInY = spot.y;
      a.angle = Math.random() * Math.PI * 2;
      a.trail = []; a.trailLen = 0; a.wallBoost = 0; a.boostSmooth = 0;
      a.alive = true; a.deadBy = ''; a.deadById = ''; a.kills = 0; a.score = 0; a.respawnTimer = 0;
      this._paintSpawnPatch(a.slot, spot.x, spot.y, 3, a.isBot);
    }
  }

  _ownerAt(x, y) {
    const gx = Math.floor(x), gy = Math.floor(y);
    if (gx < 0 || gy < 0 || gx >= G || gy >= G) return 0;
    return this.owner[gy * G + gx];
  }

  _nearestHome(a) {
    let bx = a.homeX, by = a.homeY, bd = 1e9;
    for (let y = 0; y < G; y += 3) {
      for (let x = 0; x < G; x += 3) {
        if (this.owner[y * G + x] !== a.slot) continue;
        const d = (x + 0.5 - a.x) ** 2 + (y + 0.5 - a.y) ** 2;
        if (d < bd) { bd = d; bx = x + 0.5; by = y + 0.5; }
      }
    }
    return { x: bx, y: by };
  }

  _maxBotsAllowed(emptyCount) {
    if (emptyCount < MIN_EMPTY_FOR_SPAWN) return 0;
    const frac = emptyCount / this.map.cells;
    if (frac >= 0.45) return this.botTarget;
    if (frac >= 0.25) return Math.max(2, Math.ceil(this.botTarget * 0.6));
    if (frac >= 0.10) return Math.max(1, Math.ceil(this.botTarget * 0.35));
    return 1;
  }

  _stampBarrier(pt, slot, barrier) {
    const px = Array.isArray(pt) ? pt[0] : pt.x;
    const py = Array.isArray(pt) ? pt[1] : pt.y;
    const gx = Math.floor(px), gy = Math.floor(py);
    if (gx >= 0 && gy >= 0 && gx < G && gy < G && this.map.mask[gy * G + gx]) {
      barrier[gy * G + gx] = 1;
      if (this.owner[gy * G + gx] !== slot) {
        this.owner[gy * G + gx] = slot;
        this._markGridDirty();
      }
    }
    // Only seal the single nearest outward wall cell when right on the rim (no 3x3 extra bloat!)
    const pAng = Math.atan2(py - C, px - C);
    const pLim = radiusAt(this.map, pAng);
    if (Math.hypot(px - C, py - C) >= pLim - 0.95) {
      const wx = Math.floor(C + Math.cos(pAng) * (pLim - 0.25));
      const wy = Math.floor(C + Math.sin(pAng) * (pLim - 0.25));
      if (wx >= 0 && wy >= 0 && wx < G && wy < G && this.map.mask[wy * G + wx]) {
        const wi = wy * G + wx;
        barrier[wi] = 1;
        if (this.owner[wi] !== slot) {
          this.owner[wi] = slot;
          this._markGridDirty();
        }
      }
    }
  }

  _capture(a) {
    const slot = a.slot;
    const barrier = new Uint8Array(G * G);
    for (let i = 0; i < G * G; i++) if (this.owner[i] === slot) barrier[i] = 1;
    for (const pt of a.trail) this._stampBarrier(pt, slot, barrier);
    this._stampBarrier({ x: a.x, y: a.y }, slot, barrier);
    a.trail = []; a.trailLen = 0;

    const W = G + 2, vis = new Uint8Array(W * W), q = new Int32Array(W * W);
    let hd = 0, tl = 0;
    vis[0] = 1; q[tl++] = 0;
    while (hd < tl) {
      const cur = q[hd++], cx = cur % W, cy = (cur / W) | 0;
      if (cx > 0 && !vis[cur - 1] && (cx - 2 < 0 || cx - 1 >= G || cy - 1 < 0 || cy - 1 >= G || !barrier[(cy - 1) * G + (cx - 2)])) { vis[cur - 1] = 1; q[tl++] = cur - 1; }
      if (cx + 1 < W && !vis[cur + 1] && (cy - 1 < 0 || cy - 1 >= G || cx >= G || !barrier[(cy - 1) * G + cx])) { vis[cur + 1] = 1; q[tl++] = cur + 1; }
      if (cy > 0 && !vis[cur - W] && (cx - 1 < 0 || cx - 1 >= G || cy - 2 < 0 || !barrier[(cy - 2) * G + (cx - 1)])) { vis[cur - W] = 1; q[tl++] = cur - W; }
      if (cy + 1 < W && !vis[cur + W] && (cx - 1 < 0 || cx - 1 >= G || cy >= G || !barrier[cy * G + (cx - 1)])) { vis[cur + W] = 1; q[tl++] = cur + W; }
    }
    let gained = 0;
    const flipped = new Uint8Array(G * G);
    for (let y = 0; y < G; y++) {
      for (let x = 0; x < G; x++) {
        const i = y * G + x;
        if (this.map.mask[i] && !vis[(y + 1) * W + (x + 1)] && this.owner[i] !== slot) {
          this.owner[i] = slot;
          flipped[i] = 1;
          gained++;
        }
      }
    }
    if (gained > 0) {
      this._markGridDirty();
      // Kill any enemy whose head, trail, or last territory cell was swallowed (0-area encirclement kill!).
      const cellIdx = (px, py) => {
        const gx = Math.floor(px), gy = Math.floor(py);
        return (gx >= 0 && gy >= 0 && gx < G && gy < G) ? gy * G + gx : -1;
      };
      for (const o of Array.from(this.players.values())) {
        if (!o.alive || o.slot === slot) continue;
        const hi = cellIdx(o.x, o.y);
        let swallowed = hi >= 0 && flipped[hi] === 1;
        if (!swallowed && o.trail.length > 0) {
          for (let ti = 0; ti < o.trail.length; ti++) {
            const bi = cellIdx(o.trail[ti][0], o.trail[ti][1]);
            if (bi >= 0 && flipped[bi] === 1) { swallowed = true; break; }
          }
        }
        if (!swallowed && this._countOwn(o.slot) === 0) swallowed = true;
        if (swallowed) this._kill(o, a);
      }
    }
    if (gained >= 18) {
      this.events.push({ type: 'cap', x: a.x, y: a.y, c: a.colorId, pct: +((gained / this.map.cells) * 100).toFixed(1) });
    }
  }

  _paintBridgePoint(px, py, slot, rad = 0.72) {
    let painted = 0;
    const x0 = Math.max(0, Math.floor(px - rad));
    const x1 = Math.min(G - 1, Math.floor(px + rad));
    const y0 = Math.max(0, Math.floor(py - rad));
    const y1 = Math.min(G - 1, Math.floor(py + rad));
    const r2 = rad * rad;
    for (let gy = y0; gy <= y1; gy++) {
      for (let gx = x0; gx <= x1; gx++) {
        const idx = gy * G + gx;
        if (!this.map.mask[idx] || this.owner[idx] === slot) continue;
        const dx = gx + 0.5 - px, dy = gy + 0.5 - py;
        if (dx * dx + dy * dy <= r2 || (gx === Math.floor(px) && gy === Math.floor(py))) {
          this.owner[idx] = slot;
          painted++;
        }
      }
    }
    return painted;
  }

  _paintBridgeLine(x0, y0, x1, y1, slot, rad = 0.72) {
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / 0.35));
    let painted = 0;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps;
      painted += this._paintBridgePoint(x0 + (x1 - x0) * f, y0 + (y1 - y0) * f, slot, rad);
    }
    return painted;
  }

  _paintTrailBridge(pts, endX, endY, slot, rad = 0.72) {
    let painted = 0;
    if (pts.length > 0) {
      for (let i = 0; i < pts.length - 1; i++) {
        painted += this._paintBridgeLine(pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], slot, rad);
      }
      const last = pts[pts.length - 1];
      painted += this._paintBridgeLine(last[0], last[1], endX, endY, slot, rad);
    } else {
      painted += this._paintBridgePoint(endX, endY, slot, rad);
    }
    return painted;
  }

  _kill(victim, killer) {
    if (!victim.alive) return;
    const victimTrail = victim.trail;
    victim.alive = false;
    victim.trail = [];
    victim.trailLen = 0;
    victim.score = 0;
    victim.deadBy = killer ? killer.name : 'Trail Cut';
    victim.deadById = killer ? killer.id : '';
    victim.respawnTimer = victim.isBot ? 75 : 90;
    const transferSlot = (killer && killer.alive && killer.slot !== victim.slot) ? killer.slot : 0;
    let takenCells = 0;
    let changed = false;
    for (let i = 0; i < G * G; i++) {
      if (this.owner[i] === victim.slot) {
        this.owner[i] = transferSlot;
        changed = true;
        if (transferSlot) takenCells++;
      }
    }
    // Seamlessly convert victim's entire trail + killer's trail into a joined territory bridge for the killer!
    if (transferSlot) {
      const kTrail = killer.trail || [];
      const b1 = this._paintTrailBridge(victimTrail, victim.x, victim.y, transferSlot, 0.78);
      const b2 = kTrail.length > 0 ? this._paintTrailBridge(kTrail, killer.x, killer.y, transferSlot, 0.78) : 0;
      let b3 = 0;
      if (victimTrail.length > 0) {
        // Connect killer's cut position directly to the nearest point on victim's trail so both sides join cleanly
        let bestP = victimTrail[0], bestD = 1e9;
        for (let i = 0; i < victimTrail.length; i++) {
          const d = Math.hypot(victimTrail[i][0] - killer.x, victimTrail[i][1] - killer.y);
          if (d < bestD) { bestD = d; bestP = victimTrail[i]; }
        }
        b3 = this._paintBridgeLine(killer.x, killer.y, bestP[0], bestP[1], transferSlot, 0.78);
      } else {
        b3 = this._paintBridgeLine(killer.x, killer.y, victim.x, victim.y, transferSlot, 0.78);
      }
      const bridgeAdded = b1 + b2 + b3;
      if (bridgeAdded > 0) {
        takenCells += bridgeAdded;
        changed = true;
      }
      // Killer is now standing on their own newly unified territory — bank/clear their trail cleanly!
      if (kTrail.length > 0) {
        killer.trail = [];
        killer.trailLen = 0;
      }
      killer.lastInX = killer.x;
      killer.lastInY = killer.y;
    }
    if (changed) this._markGridDirty();
    if (killer && killer.slot !== victim.slot) killer.kills++;
    const takenPct = takenCells > 0 ? +((takenCells / this.map.cells) * 100).toFixed(1) : 0;
    this.events.push({
      type: 'kill', x: victim.x, y: victim.y, c: victim.colorId,
      killer: killer ? killer.name : '', victim: victim.name, killerId: killer ? killer.id : '',
      killerColor: killer ? killer.colorId : 0, takenPct,
    });
  }

  _stepBot(a) {
    const arch = BOT_ARCHETYPES[a.archIdx] || BOT_ARCHETYPES[0];
    const inH = this._ownerAt(a.x, a.y) === a.slot;
    let target = a.angle + (Math.random() - 0.5) * 0.14;
    if (arch.fleeDist > 0 && !inH) {
      for (const o of this.players.values()) {
        if (o.slot === a.slot || !o.alive) continue;
        if (Math.hypot(o.x - a.x, o.y - a.y) < arch.fleeDist) {
          const h = this._nearestHome(a);
          a.angle += Math.max(-0.24, Math.min(0.24, wrapAngle(Math.atan2(h.y - a.y, h.x - a.x) - a.angle)));
          return;
        }
      }
    }
    let chased = false, bestD = arch.trailRange;
    for (const o of this.players.values()) {
      if (o.slot === a.slot || !o.alive || o.trail.length < 3) continue;
      for (let i = 0; i < o.trail.length; i += 2) {
        const tp = o.trail[i];
        const d = Math.hypot(tp[0] - a.x, tp[1] - a.y);
        if (d < bestD) { bestD = d; target = Math.atan2(tp[1] - a.y, tp[0] - a.x); chased = true; }
      }
    }
    if (!chased) {
      if (inH) {
        a.botPhase = 'out';
        a.botTarget = arch.loopMin + Math.random() * (arch.loopMax - arch.loopMin);
      } else if (a.trailLen > a.botTarget) {
        a.botPhase = 'ret';
      }
      if (a.botPhase === 'ret') {
        const h = this._nearestHome(a);
        target = Math.atan2(h.y - a.y, h.x - a.x);
      }
    }
    a.angle += Math.max(-0.22, Math.min(0.22, wrapAngle(target - a.angle)));
  }

  step() {
    this.events = [];
    if (this.winner) {
      // Wait on the winner screen — never auto-restart! Players click Continue or Main Menu.
      return;
    }
    this.ticks++;

    const emptyCount = this._countEmpty();
    const maxBots = this._maxBotsAllowed(emptyCount);
    let aliveBots = 0;
    for (const a of this.players.values()) if (a.isBot && a.alive) aliveBots++;

    for (const a of this.players.values()) {
      if (!a.isBot && !a.alive) {
        if (a.respawnTimer > 0) a.respawnTimer--;
        if (a.respawnTimer <= 0) this.respawnHuman(a.id);
        continue;
      }
      if (a.isBot && !a.alive) {
        if (aliveBots >= maxBots || emptyCount < MIN_EMPTY_FOR_SPAWN) continue;
        if (a.respawnTimer > 0) { a.respawnTimer--; continue; }
        const spot = this._findSpawn(12.0);
        const painted = this._paintSpawnPatch(a.slot, spot.x, spot.y, emptyCount > 250 ? 3 : 2, true);
        if (painted > 0) {
          a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
          a.angle = Math.random() * Math.PI * 2;
          a.trail = []; a.trailLen = 0; a.alive = true; a.botPhase = 'out';
          aliveBots++;
          this.events.push({ type: 'spawn', x: spot.x, y: spot.y, c: a.colorId, name: a.name });
        }
      }
    }

    const agents = Array.from(this.players.values());
    for (const a of agents) {
      if (!a.alive) continue;
      // Compute exact local island wall normal & tangent using finite difference (zero corner chatter on squircle/clover/diamond!)
      const pAng = Math.atan2(a.y - C, a.x - C);
      const pDist = Math.hypot(a.x - C, a.y - C);
      const pLim = radiusAt(this.map, pAng) - 0.55;
      const eps = 0.045;
      const rM = radiusAt(this.map, pAng - eps);
      const rP = radiusAt(this.map, pAng + eps);
      const xM = C + Math.cos(pAng - eps) * rM, yM = C + Math.sin(pAng - eps) * rM;
      const xP = C + Math.cos(pAng + eps) * rP, yP = C + Math.sin(pAng + eps) * rP;
      const wallTang = Math.atan2(yP - yM, xP - xM); // CCW tangent
      const outNorm = wallTang - Math.PI / 2;         // Outward normal (pointing to ocean)
      const nearWall = pDist >= pLim - 0.55;

      // Desired steering angle — if hugging the wall and aiming outward, smoothly project onto the wall tangent!
      let wantAng = a.targetAngle;
      let pressingWall = false;
      if (a.isBot) {
        this._stepBot(a);
        wantAng = a.angle;
      } else if (wantAng !== null && nearWall) {
        const outDot = Math.cos(wantAng - outNorm);
        if (outDot > 0.02) {
          pressingWall = true;
          const tOpp = wallTang + Math.PI;
          // Tie-break using current heading `a.angle` so holding straight perpendicular into a corner never flips left/right!
          const refAng = Math.abs(wrapAngle(wallTang - wantAng)) - Math.abs(wrapAngle(tOpp - wantAng));
          if (Math.abs(refAng) < 0.45) {
            wantAng = Math.abs(wrapAngle(wallTang - a.angle)) <= Math.abs(wrapAngle(tOpp - a.angle)) ? wallTang : tOpp;
          } else {
            wantAng = refAng <= 0 ? wallTang : tOpp;
          }
        }
      }
      if (!a.isBot && wantAng !== null) {
        if (pressingWall) {
          const dAng = wrapAngle(wantAng - a.angle);
          a.angle += Math.max(-0.22, Math.min(0.22, dAng));
        } else {
          // Direct instant responsive steering — flips 180° immediately in 1 tick with zero wide U-turn loop!
          a.angle = wantAng;
        }
      }

      // Smoothly ramp wall boost instead of hard 1.0 <-> 1.32 snapping
      const targetBoost = a.wallBoost > 0 ? 1.0 : 0.0;
      a.boostSmooth = (a.boostSmooth || 0) + (targetBoost - (a.boostSmooth || 0)) * 0.22;
      const spd = a.speed * (1.0 + 0.24 * a.boostSmooth);
      if (a.wallBoost > 0) a.wallBoost--;

      let nx = a.x + Math.cos(a.angle) * spd;
      let ny = a.y + Math.sin(a.angle) * spd;
      const nAng = Math.atan2(ny - C, nx - C);
      const wLim = radiusAt(this.map, nAng) - 0.55;
      if (Math.hypot(nx - C, ny - C) > wLim) {
        nx = C + Math.cos(nAng) * wLim;
        ny = C + Math.sin(nAng) * wLim;
        const rM2 = radiusAt(this.map, nAng - eps), rP2 = radiusAt(this.map, nAng + eps);
        const tCCW = Math.atan2(
          Math.sin(nAng + eps) * rP2 - Math.sin(nAng - eps) * rM2,
          Math.cos(nAng + eps) * rP2 - Math.cos(nAng - eps) * rM2
        );
        const tCW = tCCW + Math.PI;
        const slideAng = Math.abs(wrapAngle(tCCW - a.angle)) <= Math.abs(wrapAngle(tCW - a.angle)) ? tCCW : tCW;
        a.angle += wrapAngle(slideAng - a.angle) * 0.38;
        a.wallBoost = 8;
      }
      a.x = nx; a.y = ny;

      if (this._ownerAt(a.x, a.y) === a.slot) {
        a.lastInX = a.x; a.lastInY = a.y;
        if (a.trail.length > 0) this._capture(a);
      } else {
        if (a.trail.length === 0) {
          // Anchor the trail base right at the last point inside own territory so it grows seamlessly from the border!
          const bx = Number.isFinite(a.lastInX) ? a.lastInX : a.x;
          const by = Number.isFinite(a.lastInY) ? a.lastInY : a.y;
          a.trail.push([+bx.toFixed(2), +by.toFixed(2)]);
        }
        const last = a.trail[a.trail.length - 1];
        if (!last || Math.hypot(a.x - last[0], a.y - last[1]) >= 0.42) {
          a.trail.push([+a.x.toFixed(2), +a.y.toFixed(2)]);
          if (last) a.trailLen += Math.hypot(a.x - last[0], a.y - last[1]);
        }
      }

      for (const o of agents) {
        if (!o.alive || o.slot === a.slot) continue;
        let killedO = false;
        for (let i = 0; i < o.trail.length; i++) {
          const tp = o.trail[i];
          if (Math.hypot(a.x - tp[0], a.y - tp[1]) < 0.80) {
            this._kill(o, a);
            killedO = true;
            break;
          }
        }
        if (!killedO && this._ownerAt(a.x, a.y) === a.slot && Math.hypot(a.x - o.x, a.y - o.y) < 0.85) {
          this._kill(o, a);
        }
      }
    }

    for (const a of agents) {
      if (!a.alive) continue;
      const cnt = this._countOwn(a.slot);
      if (cnt === 0) {
        this._kill(a, null);
        continue;
      }
      a.score = +((cnt / this.map.cells) * 100).toFixed(2);
      if (a.score >= 99.0 || cnt >= this.map.cells - 4) {
        this.winner = { name: a.name, colorId: a.colorId, pct: 100.0, id: a.id };
        this.resetTimer = 0;
        this.events.push({ type: 'win', name: a.name, c: a.colorId });
        break;
      }
    }
  }

  snapshot(includeRle = true) {
    let rle = undefined;
    if (includeRle) {
      if (!this.cachedRle) {
        const slotToColor = {};
        for (const a of this.players.values()) slotToColor[a.slot] = a.colorId;
        const out = [];
        let prevC = -1, run = 0;
        for (let i = 0; i < G * G; i++) {
          const s = this.owner[i];
          const c = s ? (slotToColor[s] || 0) : 0;
          if (c === prevC) run++;
          else {
            if (run > 0) out.push(prevC, run);
            prevC = c; run = 1;
          }
        }
        if (run > 0) out.push(prevC, run);
        this.cachedRle = out;
      }
      rle = this.cachedRle;
    }

    const agents = Array.from(this.players.values()).map(a => ({
      id: a.id, name: a.name, c: a.colorId, isBot: a.isBot,
      x: +a.x.toFixed(2), y: +a.y.toFixed(2), ang: +a.angle.toFixed(2),
      alive: a.alive, boost: a.wallBoost > 0, kills: a.kills, pct: a.score,
      deadBy: a.deadBy, deadById: a.deadById || '',
      respIn: (!a.alive && !a.isBot && a.respawnTimer > 0) ? +((a.respawnTimer / 30).toFixed(1)) : 0,
      trail: a.trail,
    }));
    const msg = {
      t: 'state',
      tick: this.ticks,
      gv: this.gridVer,
      code: this.code,
      mapType: this.map.type,
      radii: this.map.radii,
      a: agents,
      ev: this.events,
      win: this.winner,
      resetIn: this.resetTimer > 0 ? Math.ceil(this.resetTimer / 30) : 0,
      bots: this.botTarget,
    };
    if (rle) msg.rle = rle;
    return msg;
  }
}
