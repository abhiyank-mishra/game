// Pure computational geometry helpers for continuous Polygon-based Paper.io 2 engine.
// Zero grid cells, zero staircases, zero shark fins, exact shoelace area & exact captures!
import pc from 'polygon-clipping';

const round2 = (v) => Math.round(v * 100) / 100;
const ptEq = (a, b, eps = 0.02) => Math.abs(a[0] - b[0]) < eps && Math.abs(a[1] - b[1]) < eps;

export function ringAreaSigned(ring) {
  let s = 0;
  const n = ring.length;
  for (let i = 0; i < n - 1; i++) {
    s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return s * 0.5;
}

export function polyArea(mp) {
  if (!mp || mp.length === 0) return 0;
  let total = 0;
  for (let p = 0; p < mp.length; p++) {
    const poly = mp[p];
    if (!poly || poly.length === 0) continue;
    total += Math.abs(ringAreaSigned(poly[0]));
    for (let h = 1; h < poly.length; h++) total -= Math.abs(ringAreaSigned(poly[h]));
  }
  return Math.max(0, total);
}

export function cleanRing(raw, minDist = 0.04, simplifyEps = 0.02) {
  if (!raw || raw.length < 3) return null;
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const p = [round2(raw[i][0]), round2(raw[i][1])];
    if (!Number.isFinite(p[0]) || !Number.isFinite(p[1])) continue;
    if (out.length === 0 || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) >= minDist) {
      out.push(p);
    }
  }
  while (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < minDist) {
    out.pop();
  }
  if (out.length < 3) return null;

  // Drop nearly collinear micro-vertices AND zero-width fold-back spikes (a->b->a) so Pass-3 strokes never show hairlines!
  if (out.length > 4) {
    const cleaned = [];
    const n = out.length;
    for (let i = 0; i < n; i++) {
      const a = out[(i - 1 + n) % n];
      const b = out[i];
      const c = out[(i + 1) % n];
      if (Math.hypot(c[0] - a[0], c[1] - a[1]) < 0.08) continue;
      if (simplifyEps > 0 && n > 6) {
        const dx = c[0] - a[0], dy = c[1] - a[1];
        const len = Math.hypot(dx, dy);
        if (len < 1e-6) continue;
        const d = Math.abs((b[0] - a[0]) * dy - (b[1] - a[1]) * dx) / len;
        if (d < simplifyEps) continue;
      }
      if (cleaned.length > 0 && Math.hypot(b[0] - cleaned[cleaned.length - 1][0], b[1] - cleaned[cleaned.length - 1][1]) < minDist) continue;
      cleaned.push(b);
    }
    while (cleaned.length > 1 && Math.hypot(cleaned[0][0] - cleaned[cleaned.length - 1][0], cleaned[0][1] - cleaned[cleaned.length - 1][1]) < minDist) {
      cleaned.pop();
    }
    if (cleaned.length >= 3) {
      cleaned.push([cleaned[0][0], cleaned[0][1]]);
      return cleaned;
    }
  }
  out.push([out[0][0], out[0][1]]);
  return out;
}

export function cleanMultiPoly(mp, minPolyArea = 0.12) {
  if (!mp || mp.length === 0) return [];
  const res = [];
  for (let i = 0; i < mp.length; i++) {
    const poly = mp[i];
    if (!poly || !poly[0]) continue;
    const outer = cleanRing(poly[0], 0.03, 0.025);
    if (!outer) continue;
    let area = Math.abs(ringAreaSigned(outer));
    if (area < minPolyArea) continue;
    const holes = [];
    for (let h = 1; h < poly.length; h++) {
      const hr = cleanRing(poly[h], 0.03, 0.025);
      if (!hr) continue;
      const ha = Math.abs(ringAreaSigned(hr));
      if (ha >= minPolyArea) { holes.push(hr); area -= ha; }
    }
    if (area >= minPolyArea) res.push([outer, ...holes]);
  }
  return res;
}

export function roundMultiPoly(mp) {
  if (!mp || mp.length === 0) return [];
  return mp.map((poly) => poly.map((ring) => ring.map((pt) => [round2(pt[0]), round2(pt[1])])));
}

export function circleMultiPoly(cx, cy, r, segs = 28) {
  const ring = [];
  for (let i = 0; i < segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    ring.push([round2(cx + Math.cos(a) * r), round2(cy + Math.sin(a) * r)]);
  }
  ring.push([ring[0][0], ring[0][1]]);
  return [[ring]];
}

export function pointInRing(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 2; i < ring.length - 1; j = i++) {
    const xi = ring[i][0], yi = ring[i][1];
    const xj = ring[j][0], yj = ring[j][1];
    if (((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi)) {
      inside = !inside;
    }
  }
  return inside;
}

export function pointInMultiPoly(px, py, mp) {
  if (!mp || mp.length === 0) return false;
  for (let p = 0; p < mp.length; p++) {
    const poly = mp[p];
    if (!poly || !poly[0] || !pointInRing(px, py, poly[0])) continue;
    let inHole = false;
    for (let h = 1; h < poly.length; h++) {
      if (pointInRing(px, py, poly[h])) { inHole = true; break; }
    }
    if (!inHole) return true;
  }
  return false;
}

export function segIntersect(x1, y1, x2, y2, x3, y3, x4, y4) {
  const dx1 = x2 - x1, dy1 = y2 - y1;
  const dx2 = x4 - x3, dy2 = y4 - y3;
  const denom = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(denom) < 1e-9) return null;
  const t = ((x3 - x1) * dy2 - (y3 - y1) * dx2) / denom;
  const u = ((x3 - x1) * dy1 - (y3 - y1) * dx1) / denom;
  if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
    return { x: x1 + t * dx1, y: y1 + t * dy1, t: Math.max(0, Math.min(1, t)), u: Math.max(0, Math.min(1, u)) };
  }
  return null;
}

function projectOnSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 < 1e-9) return { x: x1, y: y1, t: 0, d2: (px - x1) ** 2 + (py - y1) ** 2 };
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  const x = x1 + dx * t, y = y1 + dy * t;
  return { x, y, t, d2: (px - x) ** 2 + (py - y) ** 2 };
}

export function nearestBoundaryPoint(px, py, mp) {
  let best = null;
  for (let p = 0; p < mp.length; p++) {
    const poly = mp[p];
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      for (let i = 0; i < ring.length - 1; i++) {
        const pr = projectOnSeg(px, py, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
        if (!best || pr.d2 < best.d2) {
          best = { pi: p, ri: r, segIdx: i, t: pr.t, x: pr.x, y: pr.y, d2: pr.d2 };
        }
      }
    }
  }
  return best;
}

export function segmentBoundaryHit(x1, y1, x2, y2, mp) {
  let best = null;
  for (let p = 0; p < mp.length; p++) {
    const poly = mp[p];
    for (let r = 0; r < poly.length; r++) {
      const ring = poly[r];
      for (let i = 0; i < ring.length - 1; i++) {
        const hit = segIntersect(x1, y1, x2, y2, ring[i][0], ring[i][1], ring[i + 1][0], ring[i + 1][1]);
        if (hit && (!best || hit.t < best.t)) {
          best = { pi: p, ri: r, segIdx: i, x: hit.x, y: hit.y, t: hit.t };
        }
      }
    }
  }
  return best || nearestBoundaryPoint(x2, y2, mp);
}

export function safeUnion(a, b) {
  if (!a || a.length === 0) return cleanMultiPoly(b);
  if (!b || b.length === 0) return cleanMultiPoly(a);
  try {
    return cleanMultiPoly(pc.union(a, b));
  } catch {
    return cleanMultiPoly(a);
  }
}

export function safeDiff(a, b) {
  if (!a || a.length === 0) return [];
  if (!b || b.length === 0) return a;
  try {
    return cleanMultiPoly(pc.difference(a, b));
  } catch {
    return a;
  }
}

export function safeIntersect(a, b) {
  if (!a || a.length === 0 || !b || b.length === 0) return [];
  try {
    return cleanMultiPoly(pc.intersection(a, b));
  } catch {
    return a;
  }
}

// Build a smooth capsule polygon around a polyline (used for kill trail-bridges!)
export function polylineRibbonPoly(pts, halfW = 0.72) {
  if (!pts || pts.length === 0) return [];
  const pieces = [];
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (i < pts.length - 1) {
      const q = pts[i + 1];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const len = Math.hypot(dx, dy);
      if (len >= 0.05) {
        const nx = (-dy / len) * halfW, ny = (dx / len) * halfW;
        const capX = (dx / len) * halfW * 0.45, capY = (dy / len) * halfW * 0.45;
        pieces.push([[[
          [p[0] - capX + nx, p[1] - capY + ny],
          [q[0] + capX + nx, q[1] + capY + ny],
          [q[0] + capX - nx, q[1] + capY - ny],
          [p[0] - capX - nx, p[1] - capY - ny],
          [p[0] - capX + nx, p[1] - capY + ny],
        ]]]);
      }
    }
    if (i === 0 || i === pts.length - 1 || i % 2 === 0) {
      pieces.push(circleMultiPoly(p[0], p[1], halfW, 8));
    }
  }
  if (pieces.length === 0) return [];
  try {
    return cleanMultiPoly(pc.union(...pieces));
  } catch {
    let acc = pieces[0];
    for (let i = 1; i < pieces.length; i++) acc = safeUnion(acc, pieces[i]);
    return acc;
  }
}

// Extract self-crossing closed sub-loops from a trail polyline (so figure-8 / spirals fill cleanly!)
function extractSelfLoops(rawTrail) {
  const pts = rawTrail.map((p) => [p[0], p[1]]);
  const loops = [];
  let guard = 0;
  while (guard++ < 16) {
    let found = false;
    for (let i = 0; i < pts.length - 3; i++) {
      for (let j = i + 2; j < pts.length - 1; j++) {
        const hit = segIntersect(
          pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1],
          pts[j][0], pts[j][1], pts[j + 1][0], pts[j + 1][1]
        );
        if (!hit) continue;
        if (Math.hypot(hit.x - pts[i][0], hit.y - pts[i][1]) < 0.08 && j === i + 2) continue;
        const inter = [hit.x, hit.y];
        const loop = cleanRing([inter, ...pts.slice(i + 1, j + 1), inter], 0.03, 0.015);
        if (loop) loops.push([[loop]]);
        pts.splice(i + 1, j - i, inter);
        found = true;
        break;
      }
      if (found) break;
    }
    if (!found) break;
  }
  return { simpleTrail: pts, loops };
}

function walkArc(ring, startHit, endHit, forward) {
  const m = ring.length - 1; // unique vertices [0..m-1]
  const pts = [[endHit.x, endHit.y]];
  if (forward) {
    let idx = (startHit.segIdx + 1) % m;
    const stopIdx = (endHit.segIdx + 1) % m;
    let guard = 0;
    const out = [[startHit.x, startHit.y]];
    while (idx !== stopIdx && guard++ <= m) {
      out.push(ring[idx]);
      idx = (idx + 1) % m;
    }
    out.push([endHit.x, endHit.y]);
    return out;
  } else {
    let idx = startHit.segIdx;
    const stopIdx = endHit.segIdx;
    let guard = 0;
    const out = [[startHit.x, startHit.y]];
    while (idx !== stopIdx && guard++ <= m) {
      out.push(ring[idx]);
      idx = (idx - 1 + m) % m;
    }
    out.push([endHit.x, endHit.y]);
    return out;
  }
}

// In Paper.io 2, any gap/hole completely enclosed inside a player's own territory automatically fills in!
export function fillEnclosedHoles(mp) {
  if (!mp || mp.length === 0) return [];
  return mp.map((poly) => (poly && poly[0] ? [poly[0]] : poly)).filter((poly) => poly && poly[0]);
}

// When another player cuts across a narrow bridge and splits an enemy's territory into disconnected pieces,
// automatically drop all smaller orphaned islands so only the main connected territory remains!
export function keepMainPolygon(mp) {
  if (!mp || mp.length <= 1) return mp || [];
  let best = mp[0];
  let bestArea = polyArea([mp[0]]);
  for (let i = 1; i < mp.length; i++) {
    const a = polyArea([mp[i]]);
    if (a > bestArea) {
      bestArea = a;
      best = mp[i];
    }
  }
  return [best];
}

// Close a player's trail onto their exact territory MultiPolygon — ZERO grid quantization, ZERO extra area!
export function captureTrailOnPoly(basePoly, rawTrail, islandPoly) {
  if (!rawTrail || rawTrail.length < 2) return { poly: basePoly, gainedArea: 0, addedPoly: [] };
  const areaBefore = polyArea(basePoly);
  const { simpleTrail, loops } = extractSelfLoops(rawTrail);

  let next = basePoly;
  for (const lp of loops) next = safeUnion(next, lp);

  if (simpleTrail.length >= 2 && basePoly.length > 0) {
    const startPt = simpleTrail[0];
    const endPt = simpleTrail[simpleTrail.length - 1];
    const hStart = nearestBoundaryPoint(startPt[0], startPt[1], basePoly);
    const hEnd = nearestBoundaryPoint(endPt[0], endPt[1], basePoly);

    if (hStart && hEnd && hStart.pi === hEnd.pi && hStart.ri === hEnd.ri) {
      const ring = basePoly[hStart.pi][hStart.ri];
      const arcFwd = walkArc(ring, hEnd, hStart, true);
      const arcBwd = walkArc(ring, hEnd, hStart, false);
      const c1 = cleanRing([...simpleTrail, ...arcFwd.slice(1, -1)], 0.03, 0.015);
      const c2 = cleanRing([...simpleTrail, ...arcBwd.slice(1, -1)], 0.03, 0.015);
      const u1 = c1 ? safeUnion(next, [[c1]]) : next;
      const u2 = c2 ? safeUnion(next, [[c2]]) : next;
      const a1 = polyArea(u1), a2 = polyArea(u2);
      // Both outer arcs yield the exact same union for exterior loops; pick smaller for concave bays.
      if (a1 >= areaBefore - 0.05 && a2 >= areaBefore - 0.05) {
        next = a1 <= a2 ? u1 : u2;
      } else {
        next = a1 >= a2 ? u1 : u2;
      }
    } else {
      // Cross-island / hole jump: weld a thin seamless bridge ribbon directly along the trail!
      next = safeUnion(next, polylineRibbonPoly(simpleTrail, 0.55));
    }
  }

  // Auto-fill any empty/enemy gap completely enclosed inside the player's polygon!
  next = fillEnclosedHoles(next);
  if (islandPoly && islandPoly.length > 0) next = safeIntersect(next, islandPoly);
  const addedPoly = safeDiff(next, basePoly);
  const gainedArea = Math.max(0, polyArea(next) - areaBefore);
  return { poly: next, gainedArea, addedPoly };
}

export function nearestPointOutsideCheck(px, py, mp) {
  return nearestBoundaryPoint(px, py, mp);
}

export function ringHasTrailOverlap(trail, poly) {
  if (!trail || trail.length === 0 || !poly || poly.length === 0) return false;
  for (let i = 0; i < trail.length; i++) {
    if (pointInMultiPoly(trail[i][0], trail[i][1], poly)) return true;
  }
  return false;
}

export function distToTrail(px, py, trail) {
  let best = 1e9, bestPt = null;
  for (let i = 0; i < trail.length - 1; i++) {
    const pr = projectOnSeg(px, py, trail[i][0], trail[i][1], trail[i + 1][0], trail[i + 1][1]);
    if (pr.d2 < best) { best = pr.d2; bestPt = [pr.x, pr.y]; }
  }
  if (trail.length === 1) {
    const d2 = (px - trail[0][0]) ** 2 + (py - trail[0][1]) ** 2;
    return { dist: Math.sqrt(d2), pt: [trail[0][0], trail[0][1]] };
  }
  return { dist: Math.sqrt(best), pt: bestPt };
}

export function findEmptySpawnPoly(islandPoly, islandRadiiFn, allAgents, C, radius = 3.6) {
  const occupied = allAgents.filter((a) => a.poly && a.poly.length > 0);
  // First pass: check more samples including closer to the island rim so late joiners find real empty floor!
  for (const minHeadDist of [16, 10, 5, 0]) {
    for (let t = 0; t < 260; t++) {
      const ang = Math.random() * Math.PI * 2;
      const rMax = Math.max(4, islandRadiiFn(ang) - radius - 0.6);
      const r = Math.sqrt(Math.random()) * rMax;
      const cx = C + Math.cos(ang) * r;
      const cy = C + Math.sin(ang) * r;
      if (!pointInMultiPoly(cx, cy, islandPoly)) continue;
      let ok = true;
      for (const a of occupied) {
        if (a.alive && Math.hypot(cx - a.x, cy - a.y) < minHeadDist) { ok = false; break; }
        if (pointInMultiPoly(cx, cy, a.poly)) { ok = false; break; }
      }
      if (!ok) continue;
      return { x: cx, y: cy };
    }
  }
  return { x: C, y: C };
}

export function ptEqClose(a, b) {
  return ptEq(a, b);
}
