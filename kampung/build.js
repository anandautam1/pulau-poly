// ─────────────────────────────────────────────────────────────
//  Turns generator data into three.js meshes.
//  Almost everything is an InstancedMesh of a handful of unit shapes
//  (box, hip roof, gable roof, cylinder…) tinted per instance, so a
//  whole village costs only a few draw calls. That's the phone budget.
//
//  When the Blender kit is ready, swap a unit shape for a kit piece:
//  e.g. batches.roofHip → instanced copy of 'limasan_roof.glb'.
// ─────────────────────────────────────────────────────────────
import * as THREE from 'three';
import { toWorld, roadLen } from './gen.js';

const TAU = Math.PI * 2;
const col = new THREE.Color();
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(0, 0, 0, 'YXZ'), v = new THREE.Vector3(), s3 = new THREE.Vector3();

// ── Unit shapes (base sits on y=0, 1×1×1) ────────────────────
function polyGeom(tris) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris.flat(2), 3));
  g.computeVertexNormals();
  return g;
}
function hipRoof(rr) { // ridge from x=-rr..rr at y=1. rr=0 → pyramid
  const A = [-0.5, 0, 0.5], B = [0.5, 0, 0.5], C = [0.5, 0, -0.5], D = [-0.5, 0, -0.5], P = [-rr, 1, 0], Q = [rr, 1, 0];
  return polyGeom([[A, B, Q], [A, Q, P], [C, D, P], [C, P, Q], [B, C, Q], [D, A, P]]);
}
function gableRoof() { // ridge along x
  const A = [-0.5, 0, 0.5], B = [0.5, 0, 0.5], C = [0.5, 0, -0.5], D = [-0.5, 0, -0.5], P = [-0.5, 1, 0], Q = [0.5, 1, 0];
  return polyGeom([[A, B, Q], [A, Q, P], [C, D, P], [C, P, Q], [B, C, Q], [D, A, P]]);
}

class Batch {
  constructor(geom, mat) { this.geom = geom; this.mat = mat; this.items = []; }
  /** position, scale, yaw/pitch/roll, color */
  add(x, y, z, sx, sy, sz, yaw = 0, color = '#ffffff', pitch = 0, roll = 0) { this.items.push([x, y, z, sx, sy, sz, yaw, pitch, roll, color]); }
  build(shadows = true) {
    if (!this.items.length) return null;
    const mesh = new THREE.InstancedMesh(this.geom, this.mat, this.items.length);
    this.items.forEach(([x, y, z, sx, sy, sz, yaw, pitch, roll, c], i) => {
      e.set(pitch, yaw, roll);
      m4.compose(v.set(x, y, z), q.setFromEuler(e), s3.set(sx, sy, sz));
      mesh.setMatrixAt(i, m4);
      mesh.setColorAt(i, col.set(c));
    });
    mesh.castShadow = shadows; mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }
}

/** Put a part in a rect's local frame (lx, lz relative to its center; yaw relative to its rotation) */
function inFrame(batch, r, lx, y, lz, sx, sy, sz, color, yaw = 0, pitch = 0, roll = 0) {
  const [x, z] = toWorld(r, lx, lz);
  batch.add(x, y, z, sx, sy, sz, r.rot + yaw, color, pitch, roll);
}

function textPlane(lines, w, h, { bg = '#ffffff', fg = '#c62828', font = 'bold', border } = {}) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = Math.round(1024 * (h / w));
  const g = c.getContext('2d');
  g.fillStyle = bg; g.fillRect(0, 0, c.width, c.height);
  if (border) { g.strokeStyle = border; g.lineWidth = 16; g.strokeRect(8, 8, c.width - 16, c.height - 16); }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const lh = c.height / (lines.length + 0.4);
  lines.forEach((ln, i) => {
    const [txt, color = fg, scale = 1] = Array.isArray(ln) ? ln : [ln];
    let size = lh * 0.72 * scale;
    g.font = `${font} ${size}px system-ui, sans-serif`;
    while (g.measureText(txt).width > c.width * 0.92 && size > 8) { size -= 2; g.font = `${font} ${size}px system-ui, sans-serif`; }
    g.fillStyle = color;
    g.fillText(txt, c.width / 2, lh * (i + 0.7));
  });
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: tex, side: THREE.DoubleSide }));
}

export function buildVillage(v0, { isMobile = false } = {}) {
  const V = v0;
  const group = new THREE.Group();
  const solid = new THREE.MeshLambertMaterial({ flatShading: true });
  const twoSided = new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide });
  const B = {
    box: new Batch(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), solid),
    hip: new Batch(hipRoof(0.25), twoSided),
    pyr: new Batch(hipRoof(0), twoSided),
    gable: new Batch(gableRoof(), twoSided),
    cyl: new Batch(new THREE.CylinderGeometry(0.5, 0.5, 1, 7).translate(0, 0.5, 0), solid),
    cone: new Batch(new THREE.ConeGeometry(0.5, 1, 8).translate(0, 0.5, 0), solid),
    dome: new Batch(new THREE.SphereGeometry(0.5, 12, 6, 0, TAU, 0, Math.PI / 2), solid),
    tri: new Batch(polyGeom([[[-0.5, 0, 0], [0.5, 0, 0], [0, -1, 0]]]), twoSided),
    leaf: new Batch(new THREE.BoxGeometry(1, 1, 1), twoSided),
  };
  const lines = []; // wire vertices
  const sag = (x1, y1, z1, x2, y2, z2, s, n = 8) => {
    for (let i = 0; i < n; i++) {
      const a = i / n, b = (i + 1) / n;
      lines.push(x1 + (x2 - x1) * a, y1 + (y2 - y1) * a - s * 4 * a * (1 - a), z1 + (z2 - z1) * a,
        x1 + (x2 - x1) * b, y1 + (y2 - y1) * b - s * 4 * b * (1 - b), z1 + (z2 - z1) * b);
    }
  };

  // ── Ground with a river channel cut out ────────────────────
  const rv = V.river, hw = rv.width / 2;
  const EXT_X = 420, EXT_Z = 320, ZS = 4, NX = 48;
  const gPos = [], gCol = [], gIdx = [];
  const grass = new THREE.Color('#8cbf5e'), yard = new THREE.Color('#b9b878'), tmp = new THREE.Color();
  for (const side of [-1, 1]) {
    const base = gPos.length / 3;
    let rows = 0;
    for (let z = -EXT_Z; z <= EXT_Z; z += ZS, rows++) {
      const edge = rv.x(z) + side * hw, far = side * EXT_X;
      for (let i = 0; i <= NX; i++) {
        const t = (i / NX) ** 1.6; // denser near the river
        const x = edge + (far - edge) * t;
        gPos.push(x, 0, z);
        const k = V.kampung.find((kk) => ((x - kk.cx) / (kk.rx * 1.05)) ** 2 + ((z - kk.cz) / (kk.rz * 1.05)) ** 2 < 1);
        tmp.copy(k ? yard : grass).offsetHSL(0, 0, (Math.sin(x * 0.3) * Math.cos(z * 0.27)) * 0.02);
        gCol.push(tmp.r, tmp.g, tmp.b);
      }
    }
    for (let j = 0; j < rows - 1; j++) for (let i = 0; i < NX; i++) {
      const a = base + j * (NX + 1) + i, b = a + 1, c = a + NX + 1, d = c + 1;
      if (side < 0) gIdx.push(a, b, c, b, d, c); else gIdx.push(a, c, b, b, c, d);
    }
  }
  const groundGeom = new THREE.BufferGeometry();
  groundGeom.setAttribute('position', new THREE.Float32BufferAttribute(gPos, 3));
  groundGeom.setAttribute('color', new THREE.Float32BufferAttribute(gCol, 3));
  groundGeom.setIndex(gIdx);
  groundGeom.computeVertexNormals();
  const ground = new THREE.Mesh(groundGeom, new THREE.MeshLambertMaterial({ vertexColors: true }));
  ground.receiveShadow = true;
  group.add(ground);

  // River banks + water
  const wPos = [], bPos = [];
  for (let z = -EXT_Z; z < EXT_Z; z += ZS) {
    const x0 = rv.x(z), x1 = rv.x(z + ZS);
    wPos.push(x0 - hw, -0.35, z, x0 + hw, -0.35, z, x1 + hw, -0.35, z + ZS, x0 - hw, -0.35, z, x1 + hw, -0.35, z + ZS, x1 - hw, -0.35, z + ZS);
    for (const s of [-1, 1]) {
      const a = x0 + s * hw, b = x1 + s * hw;
      bPos.push(a, 0, z, a, -1.2, z, b, -1.2, z + ZS, a, 0, z, b, -1.2, z + ZS, b, 0, z + ZS);
    }
  }
  const plain = (pos) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g; };
  const water = new THREE.Mesh(plain(wPos), new THREE.MeshLambertMaterial({ color: '#5a8f9e', side: THREE.DoubleSide }));
  water.receiveShadow = true;
  const banks = new THREE.Mesh(plain(bPos), new THREE.MeshLambertMaterial({ color: '#7b6046', side: THREE.DoubleSide }));
  group.add(water, banks);

  // ── Roads + sawah as flat, vertex-coloured quads (one mesh) ─
  const fPos = [], fCol = [];
  const quad = (pts, y, color) => {
    col.set(color);
    const [a, b, c, d] = pts;
    for (const p of [a, b, c, a, c, d]) { fPos.push(p[0], y, p[1]); fCol.push(col.r, col.g, col.b); }
  };
  const disc = (x, z, rad, y, color) => {
    col.set(color);
    for (let i = 0; i < 10; i++) {
      const a0 = (i / 10) * TAU, a1 = ((i + 1) / 10) * TAU;
      for (const [px, pz] of [[x, z], [x + Math.cos(a1) * rad, z + Math.sin(a1) * rad], [x + Math.cos(a0) * rad, z + Math.sin(a0) * rad]]) { fPos.push(px, y, pz); fCol.push(col.r, col.g, col.b); }
    }
  };
  for (const rd of V.roads) {
    if (rd.kind.startsWith('bridge') || rd.kind === 'ford') continue;
    const L = roadLen(rd), nx = -(rd.bz - rd.az) / L * rd.w / 2, nz = (rd.bx - rd.ax) / L * rd.w / 2;
    const y = rd.kind === 'gang' ? 0.045 : 0.03;
    const c = rd.kind === 'gang' ? '#bdb8ab' : rd.k < 0 ? '#6a6a66' : '#5a5d61';
    quad([[rd.ax + nx, rd.az + nz], [rd.bx + nx, rd.bz + nz], [rd.bx - nx, rd.bz - nz], [rd.ax - nx, rd.az - nz]], y, c);
    disc(rd.ax, rd.az, rd.w / 2, y, c); disc(rd.bx, rd.bz, rd.w / 2, y, c);
  }
  for (const p of V.sawah) {
    const x0 = p.x - p.w / 2, x1 = p.x + p.w / 2, z0 = p.z - p.d / 2, z1 = p.z + p.d / 2;
    quad([[x0, z1], [x1, z1], [x1, z0], [x0, z0]], 0.02, p.color);
  }
  for (const L of V.landmarks.filter((l) => l.type === 'lapangan')) {
    const r = V.rects.find((o) => o.kind === 'lapangan' && o.x === L.x && o.z === L.z);
    const cs = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => toWorld(r, (a * r.w) / 2, (b * r.d) / 2));
    quad(cs, 0.025, '#6fae4f');
  }
  const flatGeom = new THREE.BufferGeometry();
  flatGeom.setAttribute('position', new THREE.Float32BufferAttribute(fPos, 3));
  flatGeom.setAttribute('color', new THREE.Float32BufferAttribute(fCol, 3));
  flatGeom.computeVertexNormals();
  const flats = new THREE.Mesh(flatGeom, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 }));
  flats.receiveShadow = true;
  group.add(flats);

  // ── Houses ─────────────────────────────────────────────────
  for (const h of V.houses) {
    inFrame(B.box, h, 0, 0, 0, h.w, h.h, h.d, h.wall);
    if (h.plint) inFrame(B.box, h, 0, 0, 0, h.w + 0.05, 0.6, h.d + 0.05, '#7d7d7a');
    const dx = h.door * h.w;
    inFrame(B.box, h, dx, 0, h.d / 2, 0.95, 2.05, 0.1, '#6d4c2f');
    for (const wx of [-0.3, 0.3]) if (Math.abs(wx * h.w - dx) > 1.2) inFrame(B.box, h, wx * h.w, 1.0, h.d / 2, 1.1, 1.0, 0.1, '#2f4558');
    if (h.style === 'limasan') inFrame(B.hip, h, 0, h.h, 0, h.w + 1.2, h.roofH, h.d + 1.2, h.roof);
    else if (h.style === 'pelana') inFrame(B.gable, h, 0, h.h, 0, h.w + 1.0, h.roofH, h.d + 1.2, h.roof);
    else { // joglo: wide low roof + tall centre, and a pendopo-style porch
      inFrame(B.hip, h, 0, h.h, 0, h.w + 2.2, h.roofH * 0.55, h.d + 2.2, h.roof);
      inFrame(B.pyr, h, 0, h.h + h.roofH * 0.45, 0, h.w * 0.55, h.roofH * 1.2, h.d * 0.55, h.roof);
      for (const px of [-0.45, 0.45]) inFrame(B.cyl, h, px * h.w, 0, h.d / 2 + 0.9, 0.22, h.h, 0.22, '#6d4c2f');
    }
  }

  // ── Landmarks ──────────────────────────────────────────────
  for (const r of V.rects) {
    if (r.kind === 'masjid') {
      inFrame(B.box, r, 0, 0, 0, 12, 4.2, 12, '#f4f2ea');
      inFrame(B.box, r, 0, 0, 0, 12.1, 0.8, 12.1, '#2e7d5b');
      inFrame(B.box, r, 0, 0, 6, 2.2, 3, 0.15, '#1f5e43');
      inFrame(B.pyr, r, 0, 4.2, 0, 15.5, 2.2, 15.5, '#2e7d5b');   // tajug: three-tier roof
      inFrame(B.box, r, 0, 5.6, 0, 7, 1.2, 7, '#f4f2ea');
      inFrame(B.pyr, r, 0, 6.6, 0, 9.5, 1.9, 9.5, '#2e7d5b');
      inFrame(B.pyr, r, 0, 8.2, 0, 4.8, 2.6, 4.8, '#2e7d5b');
      inFrame(B.cone, r, 0, 10.5, 0, 0.6, 1.4, 0.6, '#d4af37');   // mustaka
      const mx = r.minaret * 6.2;
      inFrame(B.cyl, r, mx, 0, 6.2, 2.0, 13, 2.0, '#f4f2ea');
      inFrame(B.cyl, r, mx, 10.5, 6.2, 2.8, 0.4, 2.8, '#2e7d5b');
      inFrame(B.dome, r, mx, 13, 6.2, 2.2, 2.2, 2.2, '#2e7d5b');
      inFrame(B.cone, r, mx, 14.0, 6.2, 0.3, 1.4, 0.3, '#d4af37');
    } else if (r.kind === 'lapangan') {
      const line = '#f5f5f5';
      for (const s of [-1, 1]) {
        inFrame(B.box, r, 0, 0.03, s * (r.d / 2 - 1), r.w - 2, 0.03, 0.15, line);
        inFrame(B.box, r, s * (r.w / 2 - 1), 0.03, 0, 0.15, 0.03, r.d - 2, line);
        for (const gz of [-1.6, 1.6]) inFrame(B.cyl, r, s * (r.w / 2 - 1), 0, gz, 0.12, 2.2, 0.12, '#ffffff');
        inFrame(B.box, r, s * (r.w / 2 - 1), 2.15, 0, 0.12, 0.12, 3.3, '#ffffff');
      }
      inFrame(B.box, r, 0, 0.03, 0, 0.15, 0.03, r.d - 2, line);
      // tiang bendera with merah putih
      inFrame(B.cyl, r, 0, 0, -r.d / 2 + 0.3, 0.1, 7, 0.1, '#dddddd');
      inFrame(B.box, r, 0.8, 6.0, -r.d / 2 + 0.3, 1.5, 0.5, 0.03, '#d32f2f');
      inFrame(B.box, r, 0.8, 5.5, -r.d / 2 + 0.3, 1.5, 0.5, 0.03, '#ffffff');
    } else if (r.kind === 'warung') {
      inFrame(B.box, r, 0, 0, -0.5, r.w, 2.7, r.d - 1, '#a87b4f');
      inFrame(B.box, r, 0, 0, r.d / 2 - 1.1, r.w - 0.6, 1.0, 0.5, '#7a5434'); // counter
      inFrame(B.box, r, 0, 2.5, r.d / 2 - 0.2, r.w + 0.4, 0.06, 2.2, '#1e6fb8', 0, 0.25); // tarp awning
      inFrame(B.gable, r, 0, 2.7, -0.5, r.w + 0.6, 1.3, r.d - 0.4, '#a3432a');
      for (let i = 0; i < 10; i++) inFrame(B.box, r, -r.w / 2 + 0.6 + i * ((r.w - 1.2) / 9), 1.7, r.d / 2 - 0.85, 0.22, 0.6, 0.05, ['#e53935', '#fdd835', '#1e88e5', '#43a047', '#fb8c00'][i % 5]); // renceng sachet
      inFrame(B.box, r, 0, 0, r.d / 2 + 1.2, 2.4, 0.45, 0.6, '#8d6e4f'); // bangku
    } else if (r.kind === 'posronda') {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) inFrame(B.cyl, r, a * 1.4, 0, b * 1.4, 0.16, 2.6, 0.16, '#6d4c2f');
      inFrame(B.box, r, 0, 0.55, 0, 3.0, 0.15, 3.0, '#a1887f');
      inFrame(B.hip, r, 0, 2.6, 0, 3.8, 1.2, 3.8, '#8f3b26');
      inFrame(B.cyl, r, 1.3, 1.4, 1.45, 0.18, 0.7, 0.18, '#8d6e4f'); // kentongan
    } else if (r.kind === 'markas') {
      inFrame(B.box, r, 0, 0, 0, 3, 2.3, 3, '#9aa3a8');
      inFrame(B.gable, r, 0, 2.3, 0, 3.4, 0.9, 3.4, '#7c858b');
      inFrame(B.box, r, 0, 0, 1.55, 1.2, 1.9, 0.08, '#4e342e');
      const k = V.kampung.find((kk) => kk.markas && kk.markas.x === r.x && kk.markas.z === r.z);
      const flag = k && k.i === 0 ? '#e53935' : '#1e88e5';
      inFrame(B.cyl, r, 1.9, 0, 1.9, 0.08, 5, 0.08, '#dddddd');
      inFrame(B.box, r, 2.4, 4.2, 1.9, 1.0, 0.6, 0.03, flag);
    } else if (r.kind === 'gubuk') {
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) inFrame(B.cyl, r, a * 1.2, 0, b * 1.2, 0.14, 2.3, 0.14, '#6d4c2f');
      inFrame(B.box, r, 0, 0.6, 0, 2.6, 0.12, 2.6, '#a1887f');
      inFrame(B.hip, r, 0, 2.3, 0, 3.6, 1.3, 3.6, '#5d4630');
    }
  }

  // Gapura (red/white gate with a welcome sign)
  for (const k of V.kampung) for (const g of k.gapura || []) {
    const r = { x: g.x, z: g.z, rot: g.rot };
    for (const s of [-1, 1]) {
      for (let i = 0; i < 6; i++) inFrame(B.box, r, s * g.span / 2, i * 0.85, 0, 0.9, 0.85, 0.9, i % 2 ? '#ffffff' : '#d32f2f');
      inFrame(B.pyr, r, s * g.span / 2, 5.1 + 0.25, 0, 1.0, 0.9, 1.0, '#d32f2f');
    }
    inFrame(B.box, r, 0, 4.4, 0, g.span + 1.4, 1.0, 0.6, '#d32f2f');
    const sign = textPlane([['SELAMAT DATANG', '#c62828', 0.8], [`KAMPUNG ${k.name.toUpperCase()}`, '#1a1a1a', 1]], g.span + 1.2, 0.9);
    const [x, z] = toWorld(r, 0, 0);
    for (const s of [-1, 1]) {
      const m = sign.clone();
      m.position.set(x + Math.sin(g.rot) * 0.32 * s, 4.9, z + Math.cos(g.rot) * 0.32 * s);
      m.rotation.y = g.rot + (s > 0 ? 0 : Math.PI);
      group.add(m);
    }
  }

  // Bridges & the ford
  for (const c of V.crossings) {
    const r = { x: c.x, z: c.z, rot: Math.PI / 2 }; // local z runs along the road (world x)
    if (c.type === 'concrete') {
      inFrame(B.box, r, 0, -0.15, 0, c.w, 0.45, c.len, '#a7a7a2');
      for (const s of [-1, 1]) {
        inFrame(B.box, r, s * (c.w / 2 - 0.15), 0.3, 0, 0.25, 0.8, c.len, '#c9c9c4');
        inFrame(B.box, r, s * (c.w / 2 - 0.15), 1.1, 0, 0.35, 0.12, c.len, '#e0b100');
      }
      for (const pz of [-rv.width / 4, rv.width / 4]) inFrame(B.box, r, 0, -1.5, pz, c.w - 1, 1.4, 0.8, '#8e8e8a');
    } else if (c.type === 'bamboo') {
      inFrame(B.box, r, 0, 0.05, 0, c.w, 0.25, c.len, '#c8a95a');
      for (let z = -c.len / 2 + 0.2; z < c.len / 2; z += 0.45) inFrame(B.box, r, 0, 0.3, z, c.w, 0.04, 0.12, '#a88a42');
      for (const s of [-1, 1]) {
        inFrame(B.cyl, r, s * (c.w / 2), 1.0, 0, 0.1, c.len, 0.1, '#b89b4c', 0, Math.PI / 2);
        for (let z = -c.len / 2 + 0.5; z < c.len / 2; z += 2) inFrame(B.cyl, r, s * (c.w / 2), -1.2, z, 0.12, 2.4, 0.12, '#9c8240');
      }
    } else { // ford: stepping stones + shallow patch
      for (let i = 0; i < 14; i++) {
        const lz = -c.len / 2 + 3 + ((i * 7.3) % (c.len - 6)), lx = (((i * 3.7) % c.w) - c.w / 2) * 0.8;
        inFrame(B.box, r, lx, -0.6, lz, 0.6 + (i % 3) * 0.15, 0.6, 0.5 + (i % 2) * 0.2, '#8d8a84', i);
      }
      const shallow = new THREE.Mesh(new THREE.PlaneGeometry(c.len - 2, c.w + 2), new THREE.MeshLambertMaterial({ color: '#86b3b4', side: THREE.DoubleSide }));
      shallow.rotation.x = -Math.PI / 2; shallow.position.set(c.x, -0.34, c.z);
      group.add(shallow);
    }
  }

  // ── Detail ─────────────────────────────────────────────────
  for (const p of V.poles) {
    B.cyl.add(p.x, 0, p.z, 0.26, 7, 0.26, 0, '#9e9e9a');
    B.box.add(p.x, 6.55, p.z, 1.4, 0.12, 0.12, Math.atan2(p.x, p.z), '#6b6b67');
    if ((Math.abs(p.x * 7 + p.z * 3) | 0) % 7 === 0) B.cyl.add(p.x + 0.35, 5.2, p.z, 0.5, 0.9, 0.5, 0, '#7f8a8f'); // trafo
  }
  for (const w of V.wires) sag(...w);
  for (const j of V.jemuran) {
    const r = { x: j.x, z: j.z, rot: j.rot };
    for (const s of [-1, 1]) inFrame(B.cyl, r, 0, 0, s * 1.5, 0.08, 1.9, 0.08, '#8d6e4f');
    const [ax, az] = toWorld(r, 0, -1.5), [bx, bz] = toWorld(r, 0, 1.5);
    sag(ax, 1.85, az, bx, 1.85, bz, 0.12, 4);
    j.cloth.forEach((c, i) => inFrame(B.box, r, 0, 1.15, -1.2 + (i * 2.4) / Math.max(1, j.cloth.length - 1), 0.03, 0.65, 0.5, c));
  }
  for (const m of V.motors) addMotor(B, m);
  for (const t of V.trees) {
    if (t.type === 'pisang') {
      B.cyl.add(t.x, 0, t.z, 0.32 * t.s, 2.4 * t.s, 0.32 * t.s, 0, '#7f9442');
      for (let i = 0; i < 6; i++) {
        const a = t.rot + (i / 6) * TAU, out = 1.0 * t.s;
        B.leaf.add(t.x + Math.sin(a) * out, 2.3 * t.s, t.z + Math.cos(a) * out, 0.55 * t.s, 0.04, 2.2 * t.s, a, i === 5 ? '#a99c4f' : '#5fa83a', -0.35 + (i % 3) * 0.25);
      }
    } else if (t.type === 'kelapa') {
      const H = 7 * t.s;
      B.cyl.add(t.x, 0, t.z, 0.36, H, 0.36, 0, '#8d7355');
      for (let i = 0; i < 7; i++) {
        const a = t.rot + (i / 7) * TAU;
        B.leaf.add(t.x + Math.sin(a) * 1.3, H - 0.2, t.z + Math.cos(a) * 1.3, 0.5, 0.04, 3.0, a, '#4e9a3a', 0.45);
      }
    } else { // bambu clump
      for (let i = 0; i < 7; i++) {
        const a = t.rot + i * 0.9, d = 0.5 + (i % 3) * 0.3;
        B.cyl.add(t.x + Math.sin(a) * d, 0, t.z + Math.cos(a) * d, 0.16, 6 + (i % 4), 0.16, a, '#7c9a3c', 0.12, 0.08);
      }
      B.cone.add(t.x, 3.5, t.z, 4, 5.5 * t.s, 4, t.rot, '#5d8f35');
    }
  }
  for (const g of V.gerobak) {
    const r = { x: g.x, z: g.z, rot: g.rot };
    inFrame(B.box, r, 0, 0.45, 0, 0.75, 0.85, 1.6, '#e8f1f8');
    inFrame(B.box, r, 0, 1.3, 0.1, 0.65, 0.5, 1.2, '#bfe0ee');
    for (const s of [-1, 1]) inFrame(B.cyl, r, 0.42 * s, 0.35, -0.3, 0.7, 0.1, 0.7, '#333333', 0, 0, Math.PI / 2);
    for (const s of [-1, 1]) inFrame(B.cyl, r, 0.3 * s, 1.3, 0.75, 0.05, 1.0, 0.05, '#888888');
    inFrame(B.box, r, 0, 2.25, 0.1, 1.0, 0.06, 1.9, '#d32f2f');
  }
  for (const b of V.bumps) {
    const r = { x: b.x, z: b.z, rot: b.rot };
    const n = 6;
    for (let i = 0; i < n; i++) inFrame(B.box, r, -b.w / 2 + (b.w / n) * (i + 0.5), 0, 0, b.w / n, 0.14, 0.55, i % 2 ? '#222222' : '#f2c522');
  }
  for (const b of V.bunting) {
    const r = { x: b.x, z: b.z, rot: b.rot };
    for (const s of [-1, 1]) inFrame(B.cyl, r, s * b.span / 2, 0, 0, 0.12, b.h + 0.4, 0.12, '#b89b4c');
    const [ax, az] = toWorld(r, -b.span / 2, 0), [bx, bz] = toWorld(r, b.span / 2, 0);
    sag(ax, b.h, az, bx, b.h, bz, 0.35, 6);
    const n = Math.floor(b.span / 0.55);
    for (let i = 1; i < n; i++) {
      const t = i / n, lx = -b.span / 2 + b.span * t;
      inFrame(B.tri, r, lx, b.h - 0.35 * 4 * t * (1 - t), 0, 0.4, 0.45, 1, i % 2 ? '#ffffff' : '#d32f2f');
    }
  }
  for (const sp of V.spanduk) {
    const r = { x: sp.x, z: sp.z, rot: sp.rot };
    for (const s of [-1, 1]) inFrame(B.cyl, r, s * sp.span / 2, 0, 0, 0.12, 3.4, 0.12, '#b89b4c');
    const banner = textPlane([['TASYAKURAN KHITANAN', '#0d47a1', 0.75], [sp.text, '#c62828', 1], ['Mohon doa restu', '#333333', 0.6]], sp.span, 1.1, { bg: '#fff8e1', border: '#2e7d32' });
    const [x, z] = toWorld(r, 0, 0);
    banner.position.set(x, 2.75, z); banner.rotation.y = sp.rot;
    group.add(banner);
  }
  for (const s of V.scarecrows) {
    const r = { x: s.x, z: s.z, rot: s.rot };
    inFrame(B.cyl, r, 0, 0, 0, 0.1, 1.9, 0.1, '#8d6e4f');
    inFrame(B.box, r, 0, 1.4, 0, 1.4, 0.08, 0.08, '#8d6e4f');
    inFrame(B.box, r, 0, 1.0, 0, 0.6, 0.6, 0.3, '#e53935');
    inFrame(B.box, r, 0, 1.75, 0, 0.3, 0.3, 0.3, '#e0c9a6');
    inFrame(B.cone, r, 0, 1.95, 0, 0.9, 0.35, 0.9, '#d9b26a'); // caping
  }

  for (const b of Object.values(B)) { const m = b.build(); if (m) group.add(m); }
  const wireGeom = new THREE.BufferGeometry();
  wireGeom.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  group.add(new THREE.LineSegments(wireGeom, new THREE.LineBasicMaterial({ color: '#2a2a2a' })));
  return group;
}

/** A parked or ridden motor (matic scooter), in Batch form for parked ones */
function addMotor(B, m) {
  const r = { x: m.x, z: m.z, rot: m.rot };
  inFrame(B.box, r, 0, 0.25, -0.05, 0.36, 0.45, 1.25, m.color);
  inFrame(B.box, r, 0, 0.7, -0.2, 0.32, 0.12, 0.62, '#1a1a1a');
  inFrame(B.box, r, 0, 0.3, 0.5, 0.4, 0.75, 0.18, m.color);
  inFrame(B.box, r, 0, 1.0, 0.55, 0.66, 0.06, 0.06, '#333333');
  for (const z of [-0.55, 0.58]) inFrame(B.cyl, r, -0.06, 0.28, z, 0.56, 0.12, 0.56, '#1f1f1f', 0, 0, Math.PI / 2);
}

/** Separate (non-instanced) motor + rider group for players */
export function makeBikeModel(color = '#c62828', rider = '#ff7a59', passenger = null) {
  const g = new THREE.Group();
  const mat = (c) => new THREE.MeshLambertMaterial({ color: c, flatShading: true });
  const box = (w, h, d, c, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat(c)); m.position.set(x, y, z); g.add(m); return m; };
  box(0.38, 0.45, 1.25, color, 0, 0.48, -0.05);
  box(0.34, 0.12, 0.62, '#1a1a1a', 0, 0.76, -0.2);
  box(0.42, 0.75, 0.18, color, 0, 0.66, 0.5);
  box(0.7, 0.06, 0.06, '#333', 0, 1.06, 0.55);
  box(0.18, 0.12, 0.05, '#fff7c2', 0, 0.9, 0.6);
  const wheels = [];
  for (const z of [-0.55, 0.58]) {
    const w = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.12, 12), mat('#1f1f1f'));
    w.rotation.z = Math.PI / 2; w.position.set(0, 0.28, z); g.add(w); wheels.push(w);
  }
  const person = (c, z, h = 1) => {
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.22, 0.45 * h, 4, 8), mat(c));
    body.position.set(0, 1.25, z); g.add(body);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.2, 10, 8), mat('#f5f5f5'));
    helm.position.set(0, 1.72, z); g.add(helm);
    for (const s of [-1, 1]) box(0.12, 0.12, 0.5, c, s * 0.2, 0.9, z + 0.2);
    return body;
  };
  person(rider, -0.1);
  if (passenger) person(passenger, -0.55, 0.9);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  g.userData.wheels = wheels;
  return g;
}
