// ─────────────────────────────────────────────────────────────
//  Kampung generator. Pure data, no three.js.
//  Same seed (the room code) → same village on every device,
//  so no map data ever goes over the network.
//
//  Order: river → kampung → main roads & crossings → landmarks
//         → gang (alleys) → houses → detail → sawah
//  (Main roads come right before landmarks so the landmarks face a road.)
// ─────────────────────────────────────────────────────────────

export const GEN_VERSION = 1; // bump if the generator changes, so old room codes don't mismatch

export function seeded(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// ── 2D geometry helpers (x, z plane) ─────────────────────────
// Rect = {x, z, w, d, rot}. Local +x axis = (cos rot, -sin rot), local +z axis = (sin rot, cos rot)
// (matches three.js rotation.y, so the generator and the renderer agree)
export function toLocal(r, px, pz) {
  const dx = px - r.x, dz = pz - r.z, c = Math.cos(r.rot), s = Math.sin(r.rot);
  return [dx * c - dz * s, dx * s + dz * c];
}
export function toWorld(r, lx, lz) {
  const c = Math.cos(r.rot), s = Math.sin(r.rot);
  return [r.x + lx * c + lz * s, r.z - lx * s + lz * c];
}
export function pointInRect(r, px, pz, m = 0) {
  const [lx, lz] = toLocal(r, px, pz);
  return Math.abs(lx) < r.w / 2 + m && Math.abs(lz) < r.d / 2 + m;
}
function corners(r) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => toWorld(r, (a * r.w) / 2, (b * r.d) / 2));
}
function rectsOverlap(a, b, m) {
  const A = corners({ ...a, w: a.w + m * 2, d: a.d + m * 2 }), B = corners(b);
  for (const r of [a, b]) {
    const c = Math.cos(r.rot), s = Math.sin(r.rot);
    for (const [ax, az] of [[c, -s], [s, c]]) {
      let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
      for (const [x, z] of A) { const p = x * ax + z * az; a0 = Math.min(a0, p); a1 = Math.max(a1, p); }
      for (const [x, z] of B) { const p = x * ax + z * az; b0 = Math.min(b0, p); b1 = Math.max(b1, p); }
      if (a1 < b0 || b1 < a0) return false;
    }
  }
  return true;
}
export function segPointDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l2 = dx * dx + dz * dz;
  let t = l2 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(ax + dx * t - px, az + dz * t - pz);
}
function segsCross(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
/** Where segment a→b first crosses c→d, as a fraction along a→b (or null) */
function crossT(a, b, c, d) {
  const rx = b[0] - a[0], rz = b[1] - a[1], sx = d[0] - c[0], sz = d[1] - c[1];
  const den = rx * sz - rz * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * sz - (c[1] - a[1]) * sx) / den, u = ((c[0] - a[0]) * rz - (c[1] - a[1]) * rx) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? t : null;
}
function segSegDist(a, b, c, d) {
  if (segsCross(a, b, c, d)) return 0;
  return Math.min(segPointDist(...a, ...c, ...d), segPointDist(...b, ...c, ...d), segPointDist(...c, ...a, ...b), segPointDist(...d, ...a, ...b));
}
/** Does a road segment (with half-width m) touch the rect? */
function segHitsRect(rd, r, m) {
  if (segPointDist(r.x, r.z, rd.ax, rd.az, rd.bx, rd.bz) > Math.hypot(r.w, r.d) / 2 + m) return false;
  const [x0, z0] = toLocal(r, rd.ax, rd.az), [x1, z1] = toLocal(r, rd.bx, rd.bz);
  const hx = r.w / 2 + m, hz = r.d / 2 + m;
  let t0 = 0, t1 = 1;
  const dx = x1 - x0, dz = z1 - z0;
  for (const [p, q] of [[-dx, x0 + hx], [dx, hx - x0], [-dz, z0 + hz], [dz, hz - z0]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; if (t > t0) t0 = t; } else { if (t < t0) return false; if (t < t1) t1 = t; }
  }
  return true;
}
export const roadLen = (rd) => Math.hypot(rd.bx - rd.ax, rd.bz - rd.az);

// ── Names ────────────────────────────────────────────────────
const PRE = ['Suka', 'Karang', 'Sido', 'Tegal', 'Wono', 'Banyu', 'Sumber', 'Kali', 'Ngadi', 'Rejo', 'Margo', 'Tirto'];
const SUF = ['maju', 'rejo', 'mulyo', 'sari', 'urip', 'agung', 'harjo', 'asri', 'makmur', 'jaya', 'luhur', 'wangi'];
const MASJID = ['Al-Ikhlas', 'Baiturrahman', 'Al-Hidayah', 'Nurul Huda', 'At-Taqwa', 'Al-Falah', 'Darussalam', 'Al-Muttaqin'];
const WARUNG = ['Warung Bu Siti', 'Warung Mak Ijah', 'Warung Pak Darto', 'Warmindo Barokah', 'Warung Bu Tum', 'Toko Kelontong Sumber Rejeki'];
const KIDS = ['Muhammad Rizky', 'Bagus Saputra', 'Dimas Prasetyo', 'Fajar Nugroho', 'Arif Hidayat', 'Bima Setiawan', 'Yoga Pratama'];

export const PALETTE = {
  walls: ['#f2efe6', '#e8dcc0', '#bfe3c0', '#f5c6c6', '#bcd9ef', '#f3e3a0', '#d9c6e8', '#e9b97a', '#c9e6d9'],
  genteng: ['#c4603a', '#b5502f', '#cf7046', '#a84a2c', '#c86a44'],
  seng: '#8d949b',
  motor: ['#1d1d1f', '#c62828', '#1e4fa3', '#eeeeee', '#2e7d32', '#6a1b9a'],
  cloth: ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#ffffff', '#fb8c00', '#8e24aa', '#00acc1', '#f06292'],
  sawah: ['#7cb342', '#8bc34a', '#9ccc65', '#c0ca33', '#6fa5b5', '#7fb069', '#a5c25b'],
};

// ── The generator ────────────────────────────────────────────
export function generateVillage(seedStr, region = 'jawa') {
  const t0 = performance.now();
  const r = seeded(`kampung:v${GEN_VERSION}:${region}:${seedStr}`);
  const R = (a, b) => a + r() * (b - a);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const chance = (p) => r() < p;

  const W = 440, H = 320;
  const roads = [];   // {ax, az, bx, bz, w, kind:'jalan'|'gang'|'bridge-*'|'ford', k}
  const rects = [];   // solid footprints {x, z, w, d, rot, kind, ...}
  const circles = []; // small solid things {x, z, r}
  const landmarks = []; // for callouts & minimap {type, name, x, z, k}
  const addRect = (o) => { rects.push(o); return o; };
  const rectFree = (c, m = 0.8) => rects.every((o) =>
    Math.hypot(o.x - c.x, o.z - c.z) > (Math.hypot(o.w, o.d) + Math.hypot(c.w, c.d)) / 2 + m || !rectsOverlap(c, o, m));
  const roadsFree = (c, m = 0.6, ignore = null) => roads.every((rd) => rd === ignore || !segHitsRect(rd, c, rd.w / 2 + m));

  // 1. River (a smooth meander) ──────────────────────────────
  const river = { a1: R(10, 20), f1: R(0.008, 0.014), p1: R(0, 6.28), a2: R(3, 6), f2: R(0.03, 0.05), p2: R(0, 6.28), width: R(10, 14) };
  const riverX = (z) => river.a1 * Math.sin(z * river.f1 + river.p1) + river.a2 * Math.sin(z * river.f2 + river.p2);
  river.x = riverX;

  // 2. Two kampung, one per bank ─────────────────────────────
  const n1 = pick(PRE) + pick(SUF);
  let n2 = pick(PRE) + pick(SUF);
  while (n2 === n1) n2 = pick(PRE) + pick(SUF);
  const kampung = [-1, 1].map((side, i) => ({
    i, side, name: i === 0 ? n1 : n2,
    cx: side * R(120, 128), cz: R(-25, 25), rx: 62, rz: 100,
  }));
  const inK = (k, x, z, s = 1) => ((x - k.cx) / (k.rx * s)) ** 2 + ((z - k.cz) / (k.rz * s)) ** 2 < 1;
  const whichK = (x, z, s = 1) => kampung.find((k) => inK(k, x, z, s));

  // 3. Main roads + river crossings ──────────────────────────
  const nCross = chance(0.5) ? 3 : 2;
  const crossZ = nCross === 2 ? [R(-100, -35), R(35, 100)] : [R(-110, -65), R(-20, 20), R(65, 110)];
  const types = ['concrete', 'bamboo', 'ford'];
  for (let i = types.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [types[i], types[j]] = [types[j], types[i]]; }
  const crossings = crossZ.map((z, i) => {
    const type = types[i];
    const w = type === 'concrete' ? 7 : type === 'bamboo' ? 3 : 5;
    const c = { type, x: riverX(z), z, w, len: river.width + 6 };
    roads.push({ ax: c.x - c.len / 2, az: z, bx: c.x + c.len / 2, bz: z, w, kind: type === 'ford' ? 'ford' : `bridge-${type}`, k: -1 });
    landmarks.push({ type: 'crossing', name: type === 'concrete' ? 'Jembatan beton' : type === 'bamboo' ? 'Jembatan bambu' : 'Ngarungi irigasi (dangkal)', x: c.x, z, k: -1 });
    return c;
  });

  for (const k of kampung) {
    const z0 = k.cz - k.rz * 0.88, z1 = k.cz + k.rz * 0.88;
    const v = { ax: k.cx + R(-6, 6), az: z0, bx: k.cx + R(-6, 6), bz: z1, w: 5, kind: 'jalan', k: k.i, main: true };
    roads.push(v);
    k.vertX = (z) => v.ax + ((z - z0) / (z1 - z0)) * (v.bx - v.ax);
    k.z0 = z0; k.z1 = z1;
    // Crossing connectors: bank → kampung edge → main road
    k.entrances = [];
    for (const c of crossings) {
      const bankX = c.x + k.side * (c.len / 2);
      const xe = k.cx - k.side * k.rx * 0.72;
      const zc = Math.max(z0 + 6, Math.min(z1 - 6, c.z));
      roads.push({ ax: bankX, az: c.z, bx: xe, bz: c.z, w: 5, kind: 'jalan', k: -1, main: true });
      if (Math.abs(zc - c.z) < 0.5) roads.push({ ax: xe, az: c.z, bx: k.vertX(c.z), bz: c.z, w: 5, kind: 'jalan', k: k.i, main: true });
      else roads.push({ ax: xe, az: c.z, bx: k.vertX(zc), bz: zc, w: 5, kind: 'jalan', k: k.i, main: true });
      k.entrances.push({ x: xe, z: c.z, crossing: c });
    }
    // Road out the back of the kampung
    const cz2 = k.cz + R(-15, 15);
    roads.push({ ax: k.vertX(cz2), az: cz2, bx: k.cx + k.side * k.rx * 0.93, bz: cz2 + R(-8, 8), w: 5, kind: 'jalan', k: k.i, main: true });
  }

  // Place a footprint beside a road, facing it (used by landmarks and houses)
  function besideRoad(rd, s, side, w, d, gap) {
    const L = roadLen(rd), dx = (rd.bx - rd.ax) / L, dz = (rd.bz - rd.az) / L;
    const nx = -dz * side, nz = dx * side; // normal pointing to this side
    const off = rd.w / 2 + gap + d / 2;
    const x = rd.ax + dx * s + nx * off, z = rd.az + dz * s + nz * off;
    return { x, z, w, d, rot: Math.atan2(-nx, -nz) }; // local +z faces the road
  }
  function placeAlong(list, w, d, gap, tries, kk, s = 0.85) {
    for (let i = 0; i < tries; i++) {
      const rd = pick(list), L = roadLen(rd);
      if (L < w + 6) continue;
      const c = besideRoad(rd, R(w / 2 + 3, L - w / 2 - 3), chance(0.5) ? 1 : -1, w, d, gap);
      if (inK(kk, c.x, c.z, s) && rectFree(c, 1.5) && roadsFree(c, 0.8)) return c;
    }
    return null;
  }

  // 4. Landmarks (before alleys, so alleys grow around them) ─
  for (const k of kampung) {
    const mains = roads.filter((rd) => rd.k === k.i && rd.main);
    const lap = placeAlong(mains, 42, 28, 2, 200, k, 0.8);
    if (lap) { addRect({ ...lap, kind: 'lapangan', solid: false }); landmarks.push({ type: 'lapangan', name: `Lapangan ${k.name}`, x: lap.x, z: lap.z, k: k.i }); }
    const msj = placeAlong(mains, 15, 15, 4, 200, k, 0.7);
    if (msj) {
      const name = `Masjid ${pick(MASJID)}`;
      addRect({ ...msj, kind: 'masjid', name, minaret: chance(0.5) ? 1 : -1 });
      landmarks.push({ type: 'masjid', name, x: msj.x, z: msj.z, k: k.i });
    }
    const war = placeAlong(mains, 7, 5.5, 1.2, 200, k);
    if (war) { const name = pick(WARUNG); addRect({ ...war, kind: 'warung', name }); landmarks.push({ type: 'warung', name, x: war.x, z: war.z, k: k.i }); }
    const pos = placeAlong(mains, 3.4, 3.4, 0.8, 200, k);
    if (pos) { addRect({ ...pos, kind: 'posronda' }); landmarks.push({ type: 'posronda', name: `Pos Ronda ${k.name}`, x: pos.x, z: pos.z, k: k.i }); }
    // Gapura (gate) over every road that enters the kampung
    k.entrances.forEach((e, j) => {
      const yaw = Math.PI / 2; // connector roads run along x
      const span = 5 + 1.6;
      const g = { x: e.x, z: e.z, rot: yaw, span, name: `Gapura ${k.name}`, kampung: k.name };
      k.gapura = k.gapura || [];
      k.gapura.push(g);
      for (const s of [-1, 1]) circles.push({ x: e.x, z: e.z + s * span / 2, r: 0.6 });
      landmarks.push({ type: 'gapura', name: `Gapura ${j === 0 ? 'utama ' : ''}${k.name}`, x: e.x, z: e.z, k: k.i });
    });
  }

  // 5. Gang (alleys) branch off the jalan desa ──────────────
  for (const k of kampung) {
    let queue = roads.filter((rd) => rd.k === k.i).map((rd) => ({ rd, level: 0 }));
    while (queue.length) {
      const next = [];
      for (const { rd, level } of queue) {
        if (level >= 3) continue;
        const L = roadLen(rd), dx = (rd.bx - rd.ax) / L, dz = (rd.bz - rd.az) / L;
        for (let s = R(8, 14); s < L - 8; s += R(17, 27)) {
          for (const side of [-1, 1]) {
            if (!chance(level === 0 ? 0.8 : level === 1 ? 0.55 : 0.35)) continue;
            let len = level === 0 ? R(25, 55) : R(14, 32);
            const ang = Math.atan2(dx * side, -dz * side) + R(-0.12, 0.12); // perpendicular to the parent
            const ux = Math.cos(ang), uz = Math.sin(ang);
            const sx = rd.ax + dx * s + ux * (rd.w / 2 - 0.3), sz = rd.az + dz * s + uz * (rd.w / 2 - 0.3);
            // Shrink until the end is inside the kampung
            while (len > 10 && !inK(k, sx + ux * len, sz + uz * len, 0.96)) len *= 0.8;
            if (len <= 10) continue;
            const g = { ax: sx, az: sz, bx: sx + ux * len, bz: sz + uz * len, w: 2.8, kind: 'gang', k: k.i };
            // Run into another road? End there and make a junction (real gang networks loop like this)
            let hit = null, ht = 1;
            for (const o of roads) {
              if (o === rd) continue;
              const t = crossT([g.ax, g.az], [g.bx, g.bz], [o.ax, o.az], [o.bx, o.bz]);
              if (t !== null && t < ht) { ht = t; hit = o; }
            }
            if (hit) {
              if (ht * len < 10) continue;
              g.bx = g.ax + ux * len * ht; g.bz = g.az + uz * len * ht;
            }
            const p0 = [sx + ux * 3, sz + uz * 3], p1 = [g.bx - (hit ? ux * 3 : 0), g.bz - (hit ? uz * 3 : 0)];
            const ok = roads.every((o) => o === rd || o === hit || segSegDist(p0, p1, [o.ax, o.az], [o.bx, o.bz]) > o.w / 2 + 9)
              && rects.every((o) => !segHitsRect(g, o, 2.2))
              && circles.every((c) => segPointDist(c.x, c.z, g.ax, g.az, g.bx, g.bz) > 2.5);
            if (ok) { roads.push(g); if (!hit) next.push({ rd: g, level: level + 1 }); else if (roadLen(g) > 20) next.push({ rd: g, level: level + 1 }); }
          }
        }
      }
      queue = next;
    }
  }

  // Markas (the stash you'll raid later): a little shed beside an alley
  for (const k of kampung) {
    const gangs = roads.filter((rd) => rd.k === k.i && rd.kind === 'gang');
    const m = placeAlong(gangs.length ? gangs : roads.filter((rd) => rd.k === k.i), 3.2, 3.2, 1, 200, k);
    if (m) { addRect({ ...m, kind: 'markas' }); k.markas = { x: m.x, z: m.z }; landmarks.push({ type: 'markas', name: `Markas ${k.name}`, x: m.x, z: m.z, k: k.i }); }
  }

  // 6. Houses fill the lots ─────────────────────────────────
  const houses = [];
  for (const rd of roads) {
    if (rd.k < 0) continue;
    const k = kampung[rd.k], L = roadLen(rd);
    for (const side of [-1, 1]) {
      let s = R(2, 5);
      while (s < L - 4) {
        const style = chance(0.1) ? 'joglo' : chance(0.6) ? 'limasan' : 'pelana';
        const w = style === 'joglo' ? R(9, 11) : R(5.5, 8.5), d = style === 'joglo' ? R(9, 11) : R(6, 9);
        const yard = R(1.2, 3);
        const c = besideRoad(rd, s + w / 2, side, w, d, yard);
        if (inK(k, c.x, c.z, 0.98) && rectFree(c, 0.9) && roadsFree(c, 0.6) && circles.every((o) => !pointInRect(c, o.x, o.z, 1))) {
          const seng = chance(0.08);
          houses.push(addRect({
            ...c, kind: 'house', style, yard, h: R(2.9, 3.6),
            wall: pick(PALETTE.walls), roof: seng ? PALETTE.seng : pick(PALETTE.genteng), roofH: style === 'pelana' ? R(1.6, 2.2) : R(2, 2.8),
            plint: chance(0.7), door: R(-0.25, 0.25),
          }));
          s += w + R(0.6, 3);
        } else s += 2;
      }
    }
  }

  // Rumah belakang: a second row squeezed in behind the street-facing houses
  const firstRow = houses.slice();
  const houseAt = (c, extra) => {
    const seng = chance(0.1);
    return addRect({ ...c, kind: 'house', h: R(2.8, 3.4), wall: pick(PALETTE.walls), roof: seng ? PALETTE.seng : pick(PALETTE.genteng), plint: chance(0.6), door: R(-0.25, 0.25), ...extra });
  };
  for (const h of firstRow) {
    if (!chance(0.75)) continue;
    const style = chance(0.6) ? 'limasan' : 'pelana';
    const w = R(5.5, 8), d = R(5.5, 8);
    const [x, z] = toWorld(h, R(-1, 1), -(h.d / 2 + R(1, 2.2) + d / 2));
    const c = { x, z, w, d, rot: h.rot + (chance(0.25) ? Math.PI : 0) };
    const k = kampung.find((kk) => inK(kk, x, z, 0.98));
    if (k && rectFree(c, 0.8) && roadsFree(c, 0.8) && circles.every((o) => !pointInRect(c, o.x, o.z, 1)))
      houses.push(houseAt(c, { style, yard: 0, roofH: style === 'pelana' ? R(1.5, 2) : R(1.9, 2.5) }));
  }

  // 7. Detail: the stuff that makes it feel like Indonesia ──
  const roadDist = (x, z) => Math.min(...roads.map((rd) => segPointDist(x, z, rd.ax, rd.az, rd.bx, rd.bz) - rd.w / 2));
  const spotFree = (x, z, rr = 1) => roadDist(x, z) > rr && rects.every((o) => !pointInRect(o, x, z, rr)) && circles.every((c) => Math.hypot(c.x - x, c.z - z) > c.r + rr);
  const onLand = (x, z) => Math.abs(x - riverX(z)) > river.width / 2 + 2 && Math.abs(x) < W / 2 - 4 && Math.abs(z) < H / 2 - 4;

  // Tiang listrik along the jalan, with tangled kabel
  const poles = [];
  for (const rd of roads) {
    if (rd.kind !== 'jalan') continue;
    const L = roadLen(rd), dx = (rd.bx - rd.ax) / L, dz = (rd.bz - rd.az) / L;
    for (let s = R(3, 10); s < L - 2; s += R(24, 30)) {
      const x = rd.ax + dx * s - dz * (rd.w / 2 + 1.1), z = rd.az + dz * s + dx * (rd.w / 2 + 1.1);
      if (onLand(x, z) && rects.every((o) => !pointInRect(o, x, z, 0.4))) { poles.push({ x, z }); circles.push({ x, z, r: 0.25 }); }
    }
  }
  const wires = []; // [x1, y1, z1, x2, y2, z2, sag]
  poles.forEach((p, i) => {
    const near = poles.map((q, j) => [Math.hypot(q.x - p.x, q.z - p.z), j]).filter(([d, j]) => j > i && d < 36).sort((a, b) => a[0] - b[0]).slice(0, 2);
    for (const [, j] of near) for (let n = 0; n < 3; n++) wires.push([p.x, 6.6 - n * 0.35, p.z, poles[j].x, 6.6 - n * 0.35 + R(-0.1, 0.1), poles[j].z, R(0.5, 1.2)]);
    // service drops to the nearest houses
    houses.map((h) => [Math.hypot(h.x - p.x, h.z - p.z), h]).filter(([d]) => d < 16).sort((a, b) => a[0] - b[0]).slice(0, 3)
      .forEach(([, h]) => { const [fx, fz] = toWorld(h, R(-h.w / 3, h.w / 3), h.d / 2); wires.push([p.x, 6.2, p.z, fx, h.h + 0.3, fz, R(0.3, 0.8)]); });
  });

  // Jemuran (laundry lines) and parked motor
  const jemuran = [], motors = [];
  for (const h of houses) {
    if (chance(0.3)) {
      const sx = chance(0.5) ? 1 : -1;
      const [x, z] = toWorld(h, sx * (h.w / 2 + 1.1), R(-h.d / 4, h.d / 4));
      if (spotFree(x, z, 0.8)) {
        const j = { x, z, rot: h.rot, len: 3, cloth: Array.from({ length: 3 + Math.floor(r() * 4) }, () => pick(PALETTE.cloth)) };
        if (rectFree({ x, z, w: 0.6, d: 3, rot: h.rot }, 0.2)) { jemuran.push(j); circles.push({ x, z, r: 0.3 }); }
      }
    }
    if (chance(0.55) && h.yard > 1.8) {
      const n = chance(0.3) ? 2 : 1;
      for (let i = 0; i < n; i++) {
        const [x, z] = toWorld(h, (i - (n - 1) / 2) * 1.1 + R(-0.3, 0.3), h.d / 2 + h.yard * 0.55);
        motors.push({ x, z, rot: h.rot + Math.PI / 2 + R(-0.35, 0.35), color: pick(PALETTE.motor) });
        circles.push({ x, z, r: 0.6 });
      }
    }
  }

  // Trees: pohon pisang in the gaps, kelapa here and there, bambu by the river
  const trees = [];
  const tryTree = (type, x, z, rr) => {
    if (onLand(x, z) && spotFree(x, z, rr) && trees.every((t) => Math.hypot(t.x - x, t.z - z) > 2.2)) {
      trees.push({ type, x, z, s: R(0.8, 1.25), rot: R(0, 6.28) }); circles.push({ x, z, r: type === 'bambu' ? 1 : 0.35 }); return true;
    }
    return false;
  };
  for (const k of kampung) {
    for (let i = 0; i < 260; i++) { const a = R(0, 6.28), d = Math.sqrt(r()); tryTree(chance(0.8) ? 'pisang' : 'kelapa', k.cx + Math.cos(a) * d * k.rx * 1.05, k.cz + Math.sin(a) * d * k.rz * 1.05, 1); }
  }
  for (let i = 0; i < 70; i++) { const z = R(-H / 2, H / 2), s = chance(0.5) ? 1 : -1; tryTree('bambu', riverX(z) + s * (river.width / 2 + R(2.5, 5)), z, 1.5); }
  for (let i = 0; i < 160; i++) tryTree(chance(0.5) ? 'kelapa' : 'pisang', R(-W / 2, W / 2), R(-H / 2, H / 2), 1);

  // Gerobak bakso, polisi tidur, 17-an bunting, spanduk sunatan
  const gerobak = [], bumps = [], bunting = [], spanduk = [];
  const kRoads = roads.filter((rd) => rd.k >= 0);
  for (const k of kampung) {
    const mine = kRoads.filter((rd) => rd.k === k.i);
    for (let i = 0, placed = 0; i < 40 && placed < 3; i++) {
      const rd = pick(mine), L = roadLen(rd), s = R(3, L - 3), dx = (rd.bx - rd.ax) / L, dz = (rd.bz - rd.az) / L, side = chance(0.5) ? 1 : -1;
      const x = rd.ax + dx * s - dz * side * (rd.w / 2 + 0.9), z = rd.az + dz * s + dx * side * (rd.w / 2 + 0.9);
      if (spotFree(x, z, 0.5)) {
        gerobak.push({ x, z, rot: Math.atan2(dx, dz) }); circles.push({ x, z, r: 0.8 }); placed++;
      }
    }
    // spanduk sunatan across one alley
    const gangs = mine.filter((rd) => rd.kind === 'gang' && roadLen(rd) > 14);
    if (gangs.length) {
      const rd = pick(gangs), L = roadLen(rd), s = R(5, L - 5);
      spanduk.push({ x: rd.ax + ((rd.bx - rd.ax) / L) * s, z: rd.az + ((rd.bz - rd.az) / L) * s, rot: Math.atan2(rd.bx - rd.ax, rd.bz - rd.az), span: rd.w + 1.4, text: pick(KIDS) });
    }
  }
  for (const rd of kRoads) {
    const L = roadLen(rd);
    if (L > 12 && chance(rd.kind === 'gang' ? 0.45 : 0.6)) {
      const s = R(0.3, 0.7) * L;
      bumps.push({ x: rd.ax + ((rd.bx - rd.ax) / L) * s, z: rd.az + ((rd.bz - rd.az) / L) * s, rot: Math.atan2(rd.bx - rd.ax, rd.bz - rd.az), w: rd.w });
    }
    if (L > 10 && chance(rd.kind === 'jalan' ? 0.5 : 0.25)) {
      const s = R(0.2, 0.8) * L, h = R(3.8, 4.8);
      bunting.push({ x: rd.ax + ((rd.bx - rd.ax) / L) * s, z: rd.az + ((rd.bz - rd.az) / L) * s, rot: Math.atan2(rd.bx - rd.ax, rd.bz - rd.az), span: rd.w + 2.5, h });
    }
  }

  // Sawah plots between river and kampung, and a gubuk + scarecrows
  const sawah = [], gubuk = [], scarecrows = [];
  const seedNum = Math.floor(r() * 1000);
  for (let z = -H / 2 + 6; z < H / 2 - 6; z += 9) {
    for (let x = -W / 2 + 6; x < W / 2 - 6; x += 11) {
      const c = { x, z, w: 10.2, d: 8.2, rot: 0 };
      if (Math.abs(x - riverX(z)) < river.width / 2 + 9) continue;
      if (whichK(x, z, 1.06)) continue;
      if (Math.abs(x) > 95) continue;
      if (!roadsFree(c, 1)) continue;
      if (trees.some((t) => pointInRect(c, t.x, t.z, 1))) continue;
      const block = Math.floor((x + 1000) / 33) * 31 + Math.floor((z + 1000) / 27);
      const base = PALETTE.sawah[(block * 7 + seedNum) % PALETTE.sawah.length];
      sawah.push({ ...c, color: r() < 0.82 ? base : pick(PALETTE.sawah) });
    }
  }
  for (let i = 0; i < 3 && sawah.length; i++) {
    const p = pick(sawah);
    if (i === 0) { const g = addRect({ x: p.x, z: p.z, w: 3, d: 3, rot: R(0, 6.28), kind: 'gubuk' }); gubuk.push(g); landmarks.push({ type: 'gubuk', name: 'Gubuk sawah', x: p.x, z: p.z, k: -1 }); }
    else scarecrows.push({ x: p.x + R(-3, 3), z: p.z + R(-2, 2), rot: R(0, 6.28) });
  }

  const ms = performance.now() - t0;
  return {
    seed: seedStr, region, W, H, river, kampung, crossings, roads, rects, circles, landmarks,
    houses, poles, wires, jemuran, motors, trees, gerobak, bumps, bunting, spanduk, sawah, gubuk, scarecrows,
    stats: { houses: houses.length, roads: roads.length, ms: Math.round(ms) },
  };
}
