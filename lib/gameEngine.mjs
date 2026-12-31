// Clean continuous Polygon-based Paper.io 2 multiplayer simulation engine.
// Zero grid cells, zero staircases, zero shark fins, exact captures, exact trail-to-base joins,
// kill trail-bridge unification, encirclement/0-area kills, instant 180° reverse & smooth corner sliding!
import {
  circleMultiPoly,
  cleanRing,
  polyArea,
  pointInMultiPoly,
  segmentBoundaryHit,
  captureTrailOnPoly,
  safeDiff,
  safeUnion,
  safeIntersect,
  polylineRibbonPoly,
  nearestBoundaryPoint,
  ringHasTrailOverlap,
  distToTrail,
  findEmptySpawnPoly,
  fillEnclosedHoles,
  keepMainPolygon,
  roundMultiPoly,
} from './polyMath.mjs';

export const G = 96;
export const C = G / 2;
export const MAP_BINS = 144;
export const MAP_TYPES = ['circle', 'blob', 'squircle', 'clover', 'diamond'];
export const MIN_EMPTY_AREA_FOR_SPAWN = 35;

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
  { key: 'H', trailRange: 9.0,  loopMin: 5.5, loopMax: 9.5,  speedMul: 0.85, fleeDist: 0.0 },
  { key: 'N', trailRange: 5.5,  loopMin: 4.0, loopMax: 6.5,  speedMul: 0.82, fleeDist: 6.2 },
  { key: 'S', trailRange: 6.5,  loopMin: 6.5, loopMax: 11.0, speedMul: 0.87, fleeDist: 0.0 },
  { key: 'E', trailRange: 6.0,  loopMin: 5.5, loopMax: 9.5,  speedMul: 0.84, fleeDist: 5.0 },
];

export function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

export function radiusAt(spec, ang) {
  const a = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const fidx = (a / (Math.PI * 2)) * MAP_BINS;
  const i0 = Math.floor(fidx) % MAP_BINS;
  const i1 = (i0 + 1) % MAP_BINS;
  const fr = fidx - Math.floor(fidx);
  return spec.radii[i0] * (1 - fr) + spec.radii[i1] * fr;
}

export function makeMapSpec(reqType = 'random') {
  const type = reqType === 'random'
    ? MAP_TYPES[Math.floor(Math.random() * MAP_TYPES.length)]
    : (MAP_TYPES.includes(reqType) ? reqType : 'circle');
  const p2 = Math.random() * Math.PI * 2;
  const p3 = Math.random() * Math.PI * 2;
  const p4 = Math.random() * Math.PI * 2;
  const a2 = type === 'blob' ? (2.2 + Math.random() * 4.0) : 0;
  const a3 = type === 'blob' ? (1.2 + Math.random() * 3.0) : 0;
  const a4 = type === 'blob' ? (0.6 + Math.random() * 2.0) : 0;
  const rot = Math.random() * Math.PI * 2;
  const radii = new Array(MAP_BINS);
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
  const ring = [];
  for (let i = 0; i < MAP_BINS; i += 2) {
    const th = (i / MAP_BINS) * Math.PI * 2;
    const r = radii[i];
    ring.push([+(C + Math.cos(th) * r).toFixed(2), +(C + Math.sin(th) * r).toFixed(2)]);
  }
  const clean = cleanRing(ring, 0.05, 0.0) || [...ring, ring[0]];
  const poly = [[clean]];
  const area = Math.max(1, polyArea(poly));
  return { type, radii, poly, cells: area, area };
}

export class GameRoom {
  constructor(code, opts = {}) {
    this.code = code;
    this.mapPref = opts.mapPref || 'random';
    this.botTarget = Number.isFinite(opts.bots) ? Math.max(0, Math.min(8, opts.bots)) : 6;
    this.map = makeMapSpec(this.mapPref);
    this.players = new Map();
    this.nextPid = 1;
    this.ticks = 0;
    this.events = [];
    this.winner = null;
    this.resetTimer = 0;
    this.lastActivity = Date.now();
    this.gridVer = 1;
    this.cachedPolys = null;
    this.syncBots();
  }

  _markDirty() {
    this.gridVer++;
    this.cachedPolys = null;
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

  _totalClaimedArea() {
    let s = 0;
    for (const a of this.players.values()) if (a.alive) s += a.area || 0;
    return s;
  }

  _makeSpawnPoly(sx, sy, rad = 3.6, subtractOthers = false) {
    let poly = safeIntersect(circleMultiPoly(sx, sy, rad, 28), this.map.poly);
    if (subtractOthers) {
      for (const o of this.players.values()) {
        if (o.alive && o.poly && o.poly.length > 0) poly = safeDiff(poly, o.poly);
      }
    }
    return poly;
  }

  _claimTerritoryFor(ownerAgent, newPoly) {
    ownerAgent.poly = safeIntersect(newPoly, this.map.poly);
    ownerAgent.area = polyArea(ownerAgent.poly);
    for (const o of this.players.values()) {
      if (o.slot === ownerAgent.slot || !o.poly || o.poly.length === 0) continue;
      o.poly = safeDiff(o.poly, ownerAgent.poly);
      o.area = polyArea(o.poly);
    }
    this._markDirty();
  }

  addHuman(id, name, colorId) {
    const slot = this.nextPid++;
    const cid = this._allocColor(colorId);
    const spot = findEmptySpawnPoly(this.map.poly, (ang) => radiusAt(this.map, ang), Array.from(this.players.values()), C, 3.6);
    const cleanName = String(name || 'Player').replace(/[<>]/g, '').trim().slice(0, 14) || 'Player';
    const agent = {
      id, slot, colorId: cid, name: cleanName, isBot: false,
      x: spot.x, y: spot.y, homeX: spot.x, homeY: spot.y,
      angle: Math.random() * Math.PI * 2,
      targetAngle: null,
      speed: 0.41,
      alive: true, inHome: true, trail: [], trailLen: 0,
      poly: [], area: 0,
      wallBoost: 0, boostSmooth: 0, kills: 0, score: 0,
      respawnTimer: 0, deadBy: '', deadById: '',
      archIdx: -1, botPhase: 'out', botTarget: 9,
    };
    const spawnPoly = this._makeSpawnPoly(spot.x, spot.y, 3.6, false);
    this._claimTerritoryFor(agent, spawnPoly);
    agent.score = +((agent.area / this.map.area) * 100).toFixed(2);
    this.players.set(id, agent);
    this.lastActivity = Date.now();
    return agent;
  }

  removePlayer(id) {
    const a = this.players.get(id);
    if (!a) return;
    a.poly = [];
    a.area = 0;
    this.players.delete(id);
    this._markDirty();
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
    const spot = findEmptySpawnPoly(this.map.poly, (ang) => radiusAt(this.map, ang), Array.from(this.players.values()), C, 3.6);
    a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
    a.angle = Math.random() * Math.PI * 2;
    a.trail = []; a.trailLen = 0; a.inHome = true;
    a.wallBoost = 0; a.boostSmooth = 0;
    a.alive = true; a.deadBy = ''; a.deadById = ''; a.respawnTimer = 0;
    this._claimTerritoryFor(a, this._makeSpawnPoly(spot.x, spot.y, 3.6, false));
    a.score = +((a.area / this.map.area) * 100).toFixed(2);
    this.events.push({ type: 'spawn', x: spot.x, y: spot.y, c: a.colorId, name: a.name });
  }

  setSettings({ mapPref, bots }) {
    if (mapPref && (mapPref === 'random' || MAP_TYPES.includes(mapPref))) this.mapPref = mapPref;
    if (Number.isFinite(bots)) this.botTarget = Math.max(0, Math.min(8, Math.round(bots)));
    this.syncBots();
  }

  syncBots() {
    const curBots = Array.from(this.players.values()).filter((a) => a.isBot);
    if (curBots.length > this.botTarget) {
      for (const b of curBots.slice(this.botTarget)) {
        b.poly = []; b.area = 0;
        this.players.delete(b.id);
      }
      this._markDirty();
    } else {
      for (let i = curBots.length; i < this.botTarget; i++) {
        const id = `bot_${this.nextPid}`;
        const slot = this.nextPid++;
        const cid = this._allocColor(0);
        const archIdx = i % BOT_ARCHETYPES.length;
        const arch = BOT_ARCHETYPES[archIdx];
        const spot = findEmptySpawnPoly(this.map.poly, (ang) => radiusAt(this.map, ang), Array.from(this.players.values()), C, 3.4);
        const b = {
          id, slot, colorId: cid, name: BOT_NAMES[i % BOT_NAMES.length], isBot: true,
          x: spot.x, y: spot.y, homeX: spot.x, homeY: spot.y,
          angle: Math.random() * Math.PI * 2, targetAngle: null,
          speed: 0.36 * arch.speedMul,
          alive: true, inHome: true, trail: [], trailLen: 0,
          poly: [], area: 0,
          wallBoost: 0, boostSmooth: 0, kills: 0, score: 0,
          respawnTimer: 0, deadBy: '', deadById: '',
          archIdx, botPhase: 'out', botTarget: arch.loopMin + Math.random() * (arch.loopMax - arch.loopMin),
        };
        const sp = this._makeSpawnPoly(spot.x, spot.y, 3.4, true);
        if (polyArea(sp) >= 6) {
          b.poly = sp;
          b.area = polyArea(sp);
          b.score = +((b.area / this.map.area) * 100).toFixed(2);
          this._markDirty();
        } else {
          b.alive = false;
          b.respawnTimer = 90;
        }
        this.players.set(id, b);
      }
    }
  }

  resetMatch(newMapPref = this.mapPref) {
    this.mapPref = newMapPref;
    this.map = makeMapSpec(this.mapPref);
    this.ticks = 0;
    this.winner = null;
    this.resetTimer = 0;
    this.events = [{ type: 'newmap', mapType: this.map.type }];
    for (const a of this.players.values()) { a.poly = []; a.area = 0; a.score = 0; }
    for (const a of this.players.values()) {
      const spot = findEmptySpawnPoly(this.map.poly, (ang) => radiusAt(this.map, ang), Array.from(this.players.values()), C, a.isBot ? 3.4 : 3.6);
      a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
      a.angle = Math.random() * Math.PI * 2;
      a.trail = []; a.trailLen = 0; a.inHome = true;
      a.wallBoost = 0; a.boostSmooth = 0;
      a.alive = true; a.deadBy = ''; a.deadById = ''; a.kills = 0; a.respawnTimer = 0;
      const sp = this._makeSpawnPoly(spot.x, spot.y, a.isBot ? 3.4 : 3.6, a.isBot);
      a.poly = sp;
      a.area = polyArea(sp);
      a.score = +((a.area / this.map.area) * 100).toFixed(2);
    }
    this._markDirty();
  }

  _maxBotsAllowed(emptyArea) {
    if (emptyArea < MIN_EMPTY_AREA_FOR_SPAWN) return 0;
    const frac = emptyArea / this.map.area;
    if (frac >= 0.45) return this.botTarget;
    if (frac >= 0.25) return Math.max(2, Math.ceil(this.botTarget * 0.6));
    if (frac >= 0.10) return Math.max(1, Math.ceil(this.botTarget * 0.35));
    return 1;
  }

  _nearestHome(a) {
    if (a.poly && a.poly.length > 0) {
      const nb = nearestBoundaryPoint(a.x, a.y, a.poly);
      if (nb) return { x: nb.x, y: nb.y };
    }
    return { x: a.homeX, y: a.homeY };
  }

  _capture(a) {
    const res = captureTrailOnPoly(a.poly, a.trail, this.map.poly);
    const prevArea = a.area;
    a.trail = [];
    a.trailLen = 0;
    a.inHome = true;
    const addedPoly = res.addedPoly;
    if (res.poly && res.poly.length > 0) {
      a.poly = res.poly;
      a.area = polyArea(a.poly);
      this._markDirty();

      // Subtract newly claimed area from every enemy & enforce instant Paper.io 2 encirclement/0-area kills!
      for (const o of Array.from(this.players.values())) {
        if (!o.alive || o.slot === a.slot) continue;
        const headSwallowed = addedPoly.length > 0 && pointInMultiPoly(o.x, o.y, addedPoly);
        const trailSwallowed = addedPoly.length > 0 && ringHasTrailOverlap(o.trail, addedPoly);
        if (o.poly && o.poly.length > 0 && addedPoly.length > 0) {
          o.poly = keepMainPolygon(safeDiff(o.poly, addedPoly));
          o.area = polyArea(o.poly);
          if (o.inHome && o.poly.length > 0 && !pointInMultiPoly(o.x, o.y, o.poly)) {
            o.inHome = false;
          }
        }
        const wipedToZero = o.area < 0.8;
        if (headSwallowed || trailSwallowed || wipedToZero) {
          this._kill(o, a);
        }
      }
    }
    const gained = Math.max(0, a.area - prevArea);
    if (gained >= 14) {
      this.events.push({ type: 'cap', x: a.x, y: a.y, c: a.colorId, pct: +((gained / this.map.area) * 100).toFixed(1) });
    }
  }

  _kill(victim, killer) {
    if (!victim.alive) return;
    const victimTrail = victim.trail || [];
    const victimPoly = victim.poly || [];
    victim.alive = false;
    victim.trail = [];
    victim.trailLen = 0;
    victim.poly = [];
    victim.area = 0;
    victim.score = 0;
    victim.inHome = false;
    victim.deadBy = killer ? killer.name : 'Trail Cut';
    victim.deadById = killer ? killer.id : '';
    victim.respawnTimer = victim.isBot ? 75 : 90;

    let takenPct = 0;
    if (killer && killer.alive && killer.slot !== victim.slot) {
      const before = killer.area;
      // Union killer territory + victim territory + smooth connected ribbon along BOTH trails!
      let unified = safeUnion(killer.poly, victimPoly);
      if (victimTrail.length > 0) {
        const vPts = [...victimTrail, [victim.x, victim.y]];
        unified = safeUnion(unified, polylineRibbonPoly(vPts, 0.72));
      }
      if (killer.trail && killer.trail.length > 0) {
        const kPts = [...killer.trail, [killer.x, killer.y]];
        unified = safeUnion(unified, polylineRibbonPoly(kPts, 0.72));
      }
      // Short hop weld from killer's cut point to victim's trail/head so both kingdoms form 1 unbroken island!
      if (victimTrail.length > 0) {
        const dt = distToTrail(killer.x, killer.y, [...victimTrail, [victim.x, victim.y]]);
        if (dt.pt) unified = safeUnion(unified, polylineRibbonPoly([[killer.x, killer.y], dt.pt], 0.75));
      } else {
        unified = safeUnion(unified, polylineRibbonPoly([[killer.x, killer.y], [victim.x, victim.y]], 0.75));
      }
      unified = fillEnclosedHoles(unified);
      unified = safeIntersect(unified, this.map.poly);
      killer.poly = unified;
      killer.area = polyArea(unified);
      killer.trail = [];
      killer.trailLen = 0;
      killer.inHome = true;
      killer.kills++;
      takenPct = +((Math.max(0, killer.area - before) / this.map.area) * 100).toFixed(1);
      // Also subtract any auto-filled enclosed hole from other enemies caught inside!
      for (const o of Array.from(this.players.values())) {
        if (!o.alive || o.slot === killer.slot || o.slot === victim.slot) continue;
        if (o.poly && o.poly.length > 0) {
          o.poly = keepMainPolygon(safeDiff(o.poly, unified));
          o.area = polyArea(o.poly);
          if (o.area < 0.8 || pointInMultiPoly(o.x, o.y, unified)) {
            this._kill(o, killer);
          } else if (o.inHome && !pointInMultiPoly(o.x, o.y, o.poly)) {
            o.inHome = false;
          }
        }
      }
    }

    this._markDirty();
    this.events.push({
      type: 'kill', x: victim.x, y: victim.y, c: victim.colorId,
      killer: killer ? killer.name : '', victim: victim.name, killerId: killer ? killer.id : '',
      killerColor: killer ? killer.colorId : 0, takenPct,
    });
  }

  _stepBot(a, stepScale) {
    const arch = BOT_ARCHETYPES[a.archIdx] || BOT_ARCHETYPES[0];
    let target = a.angle + (Math.random() - 0.5) * 0.14 * stepScale;
    if (arch.fleeDist > 0 && !a.inHome) {
      for (const o of this.players.values()) {
        if (o.slot === a.slot || !o.alive) continue;
        if (Math.hypot(o.x - a.x, o.y - a.y) < arch.fleeDist) {
          const h = this._nearestHome(a);
          a.angle += Math.max(-0.22 * stepScale, Math.min(0.22 * stepScale, wrapAngle(Math.atan2(h.y - a.y, h.x - a.x) - a.angle)));
          return;
        }
      }
    }
    let chased = false, bestD = arch.trailRange;
    for (const o of this.players.values()) {
      if (o.slot === a.slot || !o.alive || o.trail.length < 2) continue;
      for (let i = 0; i < o.trail.length; i += 2) {
        const tp = o.trail[i];
        const d = Math.hypot(tp[0] - a.x, tp[1] - a.y);
        if (d < bestD) { bestD = d; target = Math.atan2(tp[1] - a.y, tp[0] - a.x); chased = true; }
      }
    }
    if (!chased) {
      if (a.inHome) {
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
    a.angle += Math.max(-0.20 * stepScale, Math.min(0.20 * stepScale, wrapAngle(target - a.angle)));
  }

  // stepScale=1.0 -> 30 Hz step; stepScale=0.5 -> silky 60 Hz host physics with identical world speed!
  step(stepScale = 1.0) {
    this.events = [];
    if (this.winner) return; // Never auto-restart; wait for Continue or Main Menu!
    this.ticks += stepScale;

    const emptyArea = Math.max(0, this.map.area - this._totalClaimedArea());
    const maxBots = this._maxBotsAllowed(emptyArea);
    let aliveBots = 0;
    for (const a of this.players.values()) if (a.isBot && a.alive) aliveBots++;

    for (const a of this.players.values()) {
      if (!a.isBot && !a.alive) {
        a.respawnTimer -= stepScale;
        if (a.respawnTimer <= 0) this.respawnHuman(a.id);
        continue;
      }
      if (a.isBot && !a.alive) {
        if (aliveBots >= maxBots || emptyArea < MIN_EMPTY_AREA_FOR_SPAWN) continue;
        if (a.respawnTimer > 0) { a.respawnTimer -= stepScale; continue; }
        const spot = findEmptySpawnPoly(this.map.poly, (ang) => radiusAt(this.map, ang), Array.from(this.players.values()), C, emptyArea > 350 ? 3.4 : 2.5);
        const sp = this._makeSpawnPoly(spot.x, spot.y, emptyArea > 350 ? 3.4 : 2.5, true);
        if (polyArea(sp) >= 6) {
          a.x = spot.x; a.y = spot.y; a.homeX = spot.x; a.homeY = spot.y;
          a.angle = Math.random() * Math.PI * 2;
          a.trail = []; a.trailLen = 0; a.inHome = true; a.alive = true; a.botPhase = 'out';
          a.poly = sp; a.area = polyArea(sp); a.score = +((a.area / this.map.area) * 100).toFixed(2);
          aliveBots++;
          this._markDirty();
          this.events.push({ type: 'spawn', x: spot.x, y: spot.y, c: a.colorId, name: a.name });
        }
      }
    }

    const agents = Array.from(this.players.values());
    for (const a of agents) {
      if (!a.alive) continue;
      const prevX = a.x, prevY = a.y;

      const pAng = Math.atan2(a.y - C, a.x - C);
      const pDist = Math.hypot(a.x - C, a.y - C);
      const pLim = radiusAt(this.map, pAng) - 0.55;
      const eps = 0.045;
      const rM = radiusAt(this.map, pAng - eps), rP = radiusAt(this.map, pAng + eps);
      const wallTang = Math.atan2(
        Math.sin(pAng + eps) * rP - Math.sin(pAng - eps) * rM,
        Math.cos(pAng + eps) * rP - Math.cos(pAng - eps) * rM
      );
      const outNorm = wallTang - Math.PI / 2;
      const nearWall = pDist >= pLim - 0.55;

      let wantAng = a.targetAngle;
      let pressingWall = false;
      if (a.isBot) {
        this._stepBot(a, stepScale);
        wantAng = a.angle;
      } else if (wantAng !== null && nearWall) {
        const outDot = Math.cos(wantAng - outNorm);
        if (outDot > 0.02) {
          pressingWall = true;
          const tOpp = wallTang + Math.PI;
          const refAng = Math.abs(wrapAngle(wallTang - wantAng)) - Math.abs(wrapAngle(tOpp - wantAng));
          if (Math.abs(refAng) < 0.45) {
            wantAng = Math.abs(wrapAngle(wallTang - a.angle)) <= Math.abs(wrapAngle(tOpp - a.angle)) ? wallTang : tOpp;
          } else {
            wantAng = refAng <= 0 ? wallTang : tOpp;
          }
        }
      }
      if (!a.isBot && wantAng !== null) {
        const delta = wrapAngle(wantAng - a.angle);
        if (pressingWall) {
          const mt = 0.22 * stepScale;
          a.angle += Math.max(-mt, Math.min(mt, delta));
        } else if (Math.abs(delta) > Math.PI * 0.58) {
          // Pulling straight back behind cube -> INSTANT 180° reversal (no giant U-turn circle!)
          a.angle = wantAng;
        } else {
          // Crisp, silky steering curve tracking mouse/touch effortlessly at 60 Hz or 30 Hz
          const mt = 0.44 * stepScale;
          a.angle += Math.max(-mt, Math.min(mt, delta));
        }
      }

      const targetBoost = a.wallBoost > 0 ? 1.0 : 0.0;
      a.boostSmooth = (a.boostSmooth || 0) + (targetBoost - (a.boostSmooth || 0)) * Math.min(1, 0.22 * stepScale);
      const spd = a.speed * stepScale * (1.0 + 0.22 * a.boostSmooth);
      if (a.wallBoost > 0) a.wallBoost -= stepScale;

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
        a.angle += wrapAngle(slideAng - a.angle) * Math.min(1, 0.38 * stepScale);
        a.wallBoost = 8;
      }
      a.x = nx; a.y = ny;

      const nowIn = pointInMultiPoly(a.x, a.y, a.poly);
      if (a.inHome && !nowIn) {
        // Exact polygon boundary crossing point — trail starts literally welded onto the border!
        const hit = segmentBoundaryHit(prevX, prevY, a.x, a.y, a.poly);
        const sx = hit ? hit.x : prevX, sy = hit ? hit.y : prevY;
        a.trail = [[+sx.toFixed(2), +sy.toFixed(2)], [+a.x.toFixed(2), +a.y.toFixed(2)]];
        a.trailLen = Math.hypot(a.x - sx, a.y - sy);
        a.inHome = false;
      } else if (!a.inHome && nowIn) {
        const hit = segmentBoundaryHit(prevX, prevY, a.x, a.y, a.poly);
        if (hit) a.trail.push([+hit.x.toFixed(2), +hit.y.toFixed(2)]);
        this._capture(a);
      } else if (!a.inHome) {
        const last = a.trail[a.trail.length - 1];
        if (!last || Math.hypot(a.x - last[0], a.y - last[1]) >= 0.46) {
          a.trail.push([+a.x.toFixed(2), +a.y.toFixed(2)]);
          if (last) a.trailLen += Math.hypot(a.x - last[0], a.y - last[1]);
        }
      } else {
        a.inHome = true;
      }

      // Trail-cut & inside-base defense collisions
      for (const o of agents) {
        if (!o.alive || o.slot === a.slot) continue;
        let killedO = false;
        if (o.trail.length > 0) {
          const dt = distToTrail(a.x, a.y, o.trail);
          if (dt.dist < 0.78) {
            this._kill(o, a);
            killedO = true;
          }
        }
        if (!killedO && a.inHome && Math.hypot(a.x - o.x, a.y - o.y) < 0.90) {
          this._kill(o, a);
        }
      }
    }

    for (const a of agents) {
      if (!a.alive) continue;
      if (a.area < 0.8) {
        this._kill(a, null);
        continue;
      }
      a.score = +((a.area / this.map.area) * 100).toFixed(2);
      if (a.score >= 99.0 || a.area >= this.map.area - 6) {
        this.winner = { name: a.name, colorId: a.colorId, pct: 100.0, id: a.id };
        this.resetTimer = 0;
        this.events.push({ type: 'win', name: a.name, c: a.colorId });
        break;
      }
    }
  }

  snapshot(includePolys = true) {
    let polys = undefined;
    if (includePolys) {
      if (!this.cachedPolys) {
        this.cachedPolys = Array.from(this.players.values())
          .filter((a) => a.alive && a.poly && a.poly.length > 0)
          .map((a) => ({ c: a.colorId, p: roundMultiPoly(a.poly) }));
      }
      polys = this.cachedPolys;
    }

    const agents = Array.from(this.players.values()).map((a) => ({
      id: a.id, name: a.name, c: a.colorId, isBot: a.isBot,
      x: +a.x.toFixed(2), y: +a.y.toFixed(2), ang: +a.angle.toFixed(2),
      alive: a.alive, boost: a.wallBoost > 0, kills: a.kills, pct: a.score,
      deadBy: a.deadBy, deadById: a.deadById || '',
      respIn: (!a.alive && !a.isBot && a.respawnTimer > 0) ? +((a.respawnTimer / 30).toFixed(1)) : 0,
      trail: a.trail,
    }));
    const hasNewMap = this.events.some((e) => e.type === 'newmap');
    const msg = {
      t: 'state',
      tick: Math.round(this.ticks),
      gv: this.gridVer,
      code: this.code,
      mapType: this.map.type,
      a: agents,
      ev: this.events,
      win: this.winner,
      resetIn: 0,
      bots: this.botTarget,
    };
    if (includePolys || hasNewMap) msg.radii = this.map.radii;
    if (polys) msg.polys = polys;
    return msg;
  }
}
