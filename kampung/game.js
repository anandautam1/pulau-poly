import * as THREE from 'three';
import { generateVillage, roadLen, pointInRect, segPointDist, toLocal } from './gen.js';
import { buildVillage, makeBikeModel } from './build.js';
import { startNet } from '../net.js';
import { CONFIG } from '../config.js';

const $ = (id) => document.getElementById(id);
const clamp = THREE.MathUtils.clamp;
const isMobile = matchMedia('(pointer: coarse)').matches;

// ── Seed = room code ─────────────────────────────────────────
const cleanSeed = (s) => (s || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
const WORDS = ['kopi', 'sate', 'bakso', 'tempe', 'cilok', 'seblak', 'gethuk', 'klepon', 'wedang', 'mendoan'];
const randomSeed = () => `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${Math.floor(Math.random() * 900 + 100)}`;
let seed = cleanSeed(decodeURIComponent(location.hash.slice(1))) || randomSeed();
history.replaceState(null, '', `#${seed}`);
addEventListener('hashchange', () => location.reload());

const COLORS = ['#ff7a59', '#4fa3ff', '#ffd34d', '#b07cff', '#2fbf71', '#ff6fb5', '#38d6d6', '#ff9f43'];
const me = { name: localStorage.getItem('pp-name') || `Rider${Math.floor(Math.random() * 90 + 10)}`, color: COLORS[Math.floor(Math.random() * COLORS.length)], score: 0 };

// ── Generate ─────────────────────────────────────────────────
const V = generateVillage(seed);
console.info(`[kampung] seed "${seed}": ${V.stats.houses} rumah, ${V.stats.roads} jalan, generated in ${V.stats.ms} ms`);

// ── Renderer / scene ─────────────────────────────────────────
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: !isMobile, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.25 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const FOG = new THREE.Color('#f1d2a4');
scene.fog = new THREE.Fog(FOG, 70, 260);
scene.background = FOG;
{ // late-afternoon sky dome (menjelang maghrib)
  const g = new THREE.SphereGeometry(500, 24, 12);
  const top = new THREE.Color('#78aee6'), hor = new THREE.Color('#f6cf98'), c = new THREE.Color(), cols = [];
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { c.copy(hor).lerp(top, clamp(p.getY(i) / 220, 0, 1) ** 0.6); cols.push(c.r, c.g, c.b); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false })));
}
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 700);
scene.add(new THREE.HemisphereLight('#cfe0ff', '#7a6545', 1.15));
const sun = new THREE.DirectionalLight('#ffd7a1', 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -45, right: 45, top: 45, bottom: -45, near: 1, far: 200 });
sun.shadow.bias = -0.0006;
scene.add(sun, sun.target);
const SUN_DIR = new THREE.Vector3(-0.75, 0.55, 0.35).normalize();

const fitFov = () => { camera.fov = innerWidth < innerHeight ? 75 : 60; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
fitFov();
addEventListener('resize', () => { fitFov(); renderer.setSize(innerWidth, innerHeight); });

scene.add(buildVillage(V, { isMobile }));

// ── Spatial lookup for physics ───────────────────────────────
const CELL = 12;
const grid = new Map();
const key = (cx, cz) => cx * 10007 + cz;
function insert(obj, x, z, rad) {
  rad += 1.5;
  for (let cx = Math.floor((x - rad) / CELL); cx <= Math.floor((x + rad) / CELL); cx++)
    for (let cz = Math.floor((z - rad) / CELL); cz <= Math.floor((z + rad) / CELL); cz++) {
      const k = key(cx, cz);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k).push(obj);
    }
}
for (const r of V.rects) if (r.kind !== 'lapangan') insert({ t: 'rect', r }, r.x, r.z, Math.hypot(r.w, r.d) / 2);
for (const c of V.circles) insert({ t: 'circle', c }, c.x, c.z, c.r);
for (const rd of V.roads) {
  const L = roadLen(rd);
  for (let s = 0; s <= L; s += CELL / 2) insert({ t: 'road', rd }, rd.ax + ((rd.bx - rd.ax) / L) * s, rd.az + ((rd.bz - rd.az) / L) * s, rd.w);
}
for (const p of V.sawah) insert({ t: 'sawah', p }, p.x, p.z, 7);
V.bumps.forEach((b, i) => insert({ t: 'bump', b, i }, b.x, b.z, b.w));
const near = (x, z) => grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || [];

const hw = V.river.width / 2;
function terrainAt(x, z) {
  for (const c of V.crossings) {
    const dx = Math.abs(x - c.x), dz = Math.abs(z - c.z);
    if (dx < c.len / 2 && dz < c.w / 2 + (c.type === 'ford' ? 1.5 : 0)) {
      const ramp = clamp((c.len / 2 - dx) / 2.5, 0, 1);
      return c.type === 'ford' ? { y: -0.6 * ramp, s: 'ford', c } : { y: 0.3 * ramp, s: c.type === 'bamboo' ? 'bambu' : 'beton', c };
    }
  }
  if (Math.abs(x - V.river.x(z)) < hw) return { y: -1.1, s: 'kali' };
  let best = null;
  for (const o of near(x, z)) {
    if (o.t === 'road' && !o.rd.kind.startsWith('bridge') && o.rd.kind !== 'ford' && segPointDist(x, z, o.rd.ax, o.rd.az, o.rd.bx, o.rd.bz) < o.rd.w / 2 + 0.2) {
      if (!best || o.rd.kind === 'jalan') best = o.rd.kind;
    } else if (o.t === 'sawah' && !best && pointInRect(o.p, x, z)) best = 'sawah';
  }
  return { y: 0, s: best || 'rumput' };
}
const MAXV = { jalan: 17, gang: 12, beton: 15, bambu: 8, ford: 4, rumput: 10, sawah: 5, kali: 1.5 };
const SURFACE_NAME = { jalan: 'jalan desa', gang: 'gang', beton: 'jembatan beton', bambu: 'jembatan bambu', ford: 'ngarungi kali', rumput: 'rumput', sawah: 'sawah (becek!)', kali: 'nyemplung kali' };

// ── Name tags ────────────────────────────────────────────────
function makeNameTag(text, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.font = 'bold 56px system-ui, sans-serif';
  const w = Math.min(500, g.measureText(text).width + 50);
  g.fillStyle = 'rgba(0,0,0,0.45)'; g.beginPath(); g.roundRect((512 - w) / 2, 20, w, 88, 44); g.fill();
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false }));
  s.scale.set(2, 0.5, 1); s.position.y = 2.5;
  return s;
}

// ── The player's bike ────────────────────────────────────────
function makeRider(color, bikeColor) {
  const root = new THREE.Group(), tilt = new THREE.Group();
  tilt.add(makeBikeModel(bikeColor, color));
  root.add(tilt);
  scene.add(root);
  return { root, tilt };
}
const spawn = (() => { // start at your kampung's markas, else on the main road
  const k = V.kampung[Math.random() < 0.5 ? 0 : 1];
  const rd = V.roads.find((r) => r.k === k.i && r.main);
  return { x: rd.ax + (rd.bx - rd.ax) * 0.5, z: rd.az + (rd.bz - rd.az) * 0.5, h: Math.atan2(rd.bx - rd.ax, rd.bz - rd.az) };
})();
const bike = { ...makeRider(me.color, '#1e4fa3'), x: spawn.x, y: 0, z: spawn.z, h: spawn.h, v: 0, vy: 0, air: false, lean: 0, pitch: 0, surf: 'jalan', drown: 0, safe: { ...spawn } };
const bumpSide = new Map();

// ── Input ────────────────────────────────────────────────────
const keys = {};
let playing = false;
addEventListener('keydown', (e) => { if (e.target.tagName === 'INPUT') return; keys[e.code] = true; if (e.code === 'KeyM') toggleMap(); if (e.code === 'KeyV') toggleVoice(); if (e.code === 'KeyR') respawn('Balik ke jalan'); });
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

const stick = { x: 0, y: 0, id: null };
const joy = $('joystick'), knob = $('knob');
function moveStick(ev) {
  const r = joy.getBoundingClientRect();
  let dx = ev.clientX - (r.left + r.width / 2), dy = ev.clientY - (r.top + r.height / 2);
  const len = Math.hypot(dx, dy), max = r.width / 2;
  if (len > max) { dx *= max / len; dy *= max / len; }
  stick.x = dx / max; stick.y = dy / max;
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
}
joy.addEventListener('pointerdown', (ev) => { stick.id = ev.pointerId; joy.setPointerCapture(ev.pointerId); moveStick(ev); });
joy.addEventListener('pointermove', (ev) => { if (ev.pointerId === stick.id) moveStick(ev); });
const endStick = (ev) => { if (ev.pointerId !== stick.id) return; stick.id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
joy.addEventListener('pointerup', endStick); joy.addEventListener('pointercancel', endStick);

// Camera orbit by dragging (springs back behind the bike)
const cam = { yaw: spawn.h, orbit: 0, pitch: 0.32, dist: 7, drag: null, shake: 0 };
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (ev) => { cam.drag = { id: ev.pointerId, x: ev.clientX, y: ev.clientY }; canvas.setPointerCapture(ev.pointerId); });
canvas.addEventListener('pointermove', (ev) => {
  if (cam.drag?.id !== ev.pointerId) return;
  cam.orbit -= (ev.clientX - cam.drag.x) * 0.006;
  cam.pitch = clamp(cam.pitch + (ev.clientY - cam.drag.y) * 0.004, 0.08, 1.3);
  cam.drag.x = ev.clientX; cam.drag.y = ev.clientY;
});
const endDrag = (ev) => { if (cam.drag?.id === ev.pointerId) cam.drag = null; };
canvas.addEventListener('pointerup', endDrag); canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('wheel', (ev) => { cam.dist = clamp(cam.dist + ev.deltaY * 0.01, 4, 30); }, { passive: true });

// ── HUD bits ─────────────────────────────────────────────────
let toastTimer;
function toast(msg) { $('toast').textContent = msg; $('toast').classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2200); }
$('seed').textContent = seed;
$('stats').textContent = `${V.kampung[0].name} ⟷ ${V.kampung[1].name} · ${V.stats.houses} rumah · ${V.crossings.length} penyeberangan`;
$('seed-input').value = seed;
$('name-input').value = me.name;
$('new-btn').addEventListener('click', () => { location.hash = randomSeed(); });
$('dice-btn').addEventListener('click', () => { $('seed-input').value = randomSeed(); });

function respawn(msg) {
  Object.assign(bike, { x: bike.safe.x, z: bike.safe.z, h: bike.safe.h, y: 0.5, v: 0, vy: 0, drown: 0 });
  cam.yaw = bike.h;
  if (msg) toast(msg);
}

// ── Minimap (drawn once, then just the dots each frame) ──────
const MAP = { W: V.W + 20, H: V.H + 20 };
function drawMap(canvasEl, scale) {
  canvasEl.width = MAP.W * scale; canvasEl.height = MAP.H * scale;
  const g = canvasEl.getContext('2d');
  const X = (x) => (x + MAP.W / 2) * scale, Z = (z) => (z + MAP.H / 2) * scale;
  g.fillStyle = '#8cbf5e'; g.fillRect(0, 0, canvasEl.width, canvasEl.height);
  g.fillStyle = '#b9b878';
  for (const k of V.kampung) { g.beginPath(); g.ellipse(X(k.cx), Z(k.cz), k.rx * 1.05 * scale, k.rz * 1.05 * scale, 0, 0, Math.PI * 2); g.fill(); }
  for (const p of V.sawah) { g.fillStyle = p.color; g.fillRect(X(p.x - p.w / 2), Z(p.z - p.d / 2), p.w * scale, p.d * scale); }
  g.strokeStyle = '#4f8fb0'; g.lineWidth = V.river.width * scale; g.beginPath();
  for (let z = -MAP.H / 2; z <= MAP.H / 2; z += 4) g.lineTo(X(V.river.x(z)), Z(z));
  g.stroke();
  g.lineCap = 'round';
  for (const rd of V.roads) {
    g.strokeStyle = rd.kind === 'gang' ? '#efe9da' : rd.kind === 'ford' ? '#9fd0d4' : rd.kind.startsWith('bridge') ? '#d7b46a' : '#4a4d52';
    g.lineWidth = Math.max(1.5, rd.w * scale); g.beginPath(); g.moveTo(X(rd.ax), Z(rd.az)); g.lineTo(X(rd.bx), Z(rd.bz)); g.stroke();
  }
  for (const h of V.houses) {
    g.save(); g.translate(X(h.x), Z(h.z)); g.rotate(-h.rot); g.fillStyle = h.roof; g.fillRect((-h.w / 2) * scale, (-h.d / 2) * scale, h.w * scale, h.d * scale); g.restore();
  }
  const ICON = { masjid: '🕌', lapangan: '⚽', posronda: '🛖', warung: '🍵', markas: '🚩', crossing: '🌉', gubuk: '🌾' };
  g.font = `${Math.max(10, 7 * scale)}px serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const l of V.landmarks) {
    if (l.type === 'gapura') { // red/white gate mark
      const u = Math.max(2, 2.2 * scale);
      g.fillStyle = '#d32f2f'; g.fillRect(X(l.x) - u * 0.5, Z(l.z) - u * 2, u, u * 4);
      g.fillStyle = '#fff'; g.fillRect(X(l.x) - u * 0.5, Z(l.z) - u * 0.5, u, u);
      continue;
    }
    g.fillText(l.type === 'crossing' && l.name.includes('Ngarungi') ? '🌊' : ICON[l.type] || '•', X(l.x), Z(l.z));
  }
  if (scale > 1.2) {
    g.font = `bold ${5 * scale}px system-ui`; g.fillStyle = '#3b2f1d';
    for (const k of V.kampung) g.fillText(`Kampung ${k.name}`, X(k.cx), Z(k.cz - k.rz * 1.08));
  }
  return { X, Z };
}
const mini = $('minimap'), miniBase = document.createElement('canvas');
const MINI_SCALE = 1.0 * Math.min(2, devicePixelRatio);
const miniXZ = drawMap(miniBase, MINI_SCALE);
mini.width = miniBase.width; mini.height = miniBase.height;
const big = $('bigmap'), bigBase = document.createElement('canvas');
const BIG_SCALE = 3;
const bigXZ = drawMap(bigBase, BIG_SCALE);
big.width = bigBase.width; big.height = bigBase.height;
function toggleMap() { $('map-overlay').classList.toggle('hidden'); }
mini.addEventListener('click', toggleMap);
$('map-btn').addEventListener('click', toggleMap);
$('map-overlay').addEventListener('click', toggleMap);
function drawDots(ctx, base, XZ, scale) {
  ctx.drawImage(base, 0, 0);
  const arrow = (x, z, h, color) => {
    ctx.save(); ctx.translate(XZ.X(x), XZ.Z(z)); ctx.rotate(-h + Math.PI);
    ctx.fillStyle = color; ctx.strokeStyle = '#000'; ctx.lineWidth = scale * 0.8;
    ctx.beginPath(); ctx.moveTo(0, -6 * scale); ctx.lineTo(4 * scale, 5 * scale); ctx.lineTo(-4 * scale, 5 * scale); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  };
  for (const r of remotes.values()) if (r.seen) arrow(r.root.position.x, r.root.position.z, r.root.rotation.y, r.profile.color);
  arrow(bike.x, bike.z, bike.h, me.color);
}

// ── Landmark callouts ────────────────────────────────────────
function callout() {
  let best = null, bd = 40;
  for (const l of V.landmarks) { const d = Math.hypot(l.x - bike.x, l.z - bike.z); if (d < bd) { bd = d; best = l; } }
  const k = V.kampung.find((kk) => ((bike.x - kk.cx) / kk.rx) ** 2 + ((bike.z - kk.cz) / kk.rz) ** 2 < 1.1);
  const where = k ? `Kampung ${k.name}` : Math.abs(bike.x - V.river.x(bike.z)) < hw + 10 ? 'Pinggir kali' : 'Tengah sawah';
  $('callout').textContent = best ? `📍 ${best.name}${k && !best.name.includes(k.name) ? ` · ${k.name}` : ''}` : `📍 ${where}`;
}

// ── Multiplayer: positions only. The village itself never goes over the wire ──
let net = null;
const remotes = new Map();
function getRemote(id) {
  let r = remotes.get(id);
  if (!r) {
    r = { ...makeRider('#ffffff', '#555555'), profile: { name: '…', color: '#ffffff' }, target: new THREE.Vector3(), h: 0, lean: 0, seen: false };
    r.root.visible = false;
    remotes.set(id, r);
  }
  return r;
}
function setRemoteProfile(r, p) {
  r.profile = { name: String(p.name || '?').slice(0, 16), color: String(p.color || '#fff').slice(0, 9) };
  r.tilt.clear(); r.tilt.add(makeBikeModel('#555555', r.profile.color));
  if (r.tag) r.root.remove(r.tag);
  r.tag = makeNameTag(r.profile.name, r.profile.color); r.root.add(r.tag);
}
function renderPlayers() {
  const rows = [`<li style="color:${me.color}">${me.name} (kamu)</li>`, ...[...remotes.entries()].map(([id, r]) =>
    `<li style="color:${r.profile.color}">${net?.voice.has(id) ? '🎙 ' : ''}${r.profile.name.replace(/[<>&]/g, '')}</li>`)];
  $('players').innerHTML = rows.join('');
}
function connect() {
  net = startNet({
    appId: `${CONFIG.net.appId}/kampung`, roomId: `${seed}`, maxUsers: CONFIG.net.maxPlayers,
    profile: { name: me.name, color: me.color, score: 0 },
    on: {
      join(id) { getRemote(id); renderPlayers(); },
      leave(id) { const r = remotes.get(id); if (r) { scene.remove(r.root); remotes.delete(id); toast(`${r.profile.name} pulang`); } renderPlayers(); },
      profile(id, p) { if (!p) return; const r = getRemote(id); const isNew = r.profile.name === '…'; setRemoteProfile(r, p); if (isNew) toast(`${r.profile.name} gabung`); renderPlayers(); },
      pos(id, d) {
        if (!Array.isArray(d) || d.length < 5) return;
        const r = getRemote(id);
        r.target.set(+d[0] || 0, +d[1] || 0, +d[2] || 0); r.h = +d[3] || 0; r.lean = +d[4] || 0;
        if (!r.seen) { r.root.position.copy(r.target); r.root.visible = r.seen = true; }
      },
      gems() {}, chat() {}, avatarFile() {}, propFile() {}, full() { toast('Room penuh'); },
    },
  });
  setInterval(renderPlayers, 1000);
}
let muted = false;
async function toggleVoice() {
  if (!net) return;
  net.voice.resume();
  const btn = $('mic-btn');
  if (!net.micOn) {
    try { await net.enableMic(); btn.classList.add('on'); toast('Voice on. Yang dekat bisa dengar 🎙'); }
    catch { toast('Mic diblokir. Izinkan mikrofon di browser.'); }
    return;
  }
  muted = !muted; net.setMuted(muted);
  btn.classList.toggle('muted', muted); btn.classList.toggle('on', !muted);
}
$('mic-btn').addEventListener('click', toggleVoice);
$('invite-btn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#${seed}`;
  try {
    if (navigator.share && isMobile) await navigator.share({ title: 'Kampung Raid', text: `Gas ke desa "${seed}"!`, url });
    else { await navigator.clipboard.writeText(url); toast('Link desa disalin!'); }
  } catch { toast(url); }
});

// ── Physics + game loop ──────────────────────────────────────
const clock = new THREE.Clock();
let lastSend = 0, lastCallout = 0, lastSent = '';
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();

function updateBike(dt) {
  let steer = 0, gas = 0;
  if (playing && $('map-overlay').classList.contains('hidden')) {
    steer = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick.x;
    gas = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown || keys.Space ? 1 : 0) - stick.y;
    steer = clamp(steer, -1, 1); gas = clamp(gas, -1, 1);
  }
  const T = terrainAt(bike.x, bike.z);
  if (!bike.air) bike.surf = T.s;
  const vmax = MAXV[bike.surf] * (keys.ShiftLeft || keys.ShiftRight ? 1.15 : 1);

  // throttle / brake / reverse
  if (!bike.air) {
    if (gas > 0) bike.v += gas * 8 * dt * (bike.v < vmax ? 1 : 0);
    else if (gas < 0) bike.v += gas * (bike.v > 0.5 ? 16 : 4) * dt;
    bike.v -= bike.v * (gas === 0 ? 0.6 : 0.15) * dt;
    if (bike.v > vmax) bike.v -= (bike.v - vmax) * 2.5 * dt; // mud / water drag
    bike.v = clamp(bike.v, -4, 22);
    const turn = 2.3 * (1 - 0.45 * clamp(Math.abs(bike.v) / 17, 0, 1)) * clamp(Math.abs(bike.v) / 4, 0, 1);
    bike.h -= steer * turn * Math.sign(bike.v || 1) * dt;
  }
  const fx = Math.sin(bike.h), fz = Math.cos(bike.h);
  const ox = bike.x, oz = bike.z;
  bike.x += fx * bike.v * dt; bike.z += fz * bike.v * dt;

  // polisi tidur: crossing one launches you
  for (const o of near(bike.x, bike.z)) {
    if (o.t !== 'bump') continue;
    const b = o.b, ax = Math.sin(b.rot), az = Math.cos(b.rot);
    const along = (bike.x - b.x) * ax + (bike.z - b.z) * az, across = (bike.x - b.x) * az - (bike.z - b.z) * ax;
    const side = Math.sign(along), prev = bumpSide.get(o.i);
    if (Math.abs(across) < b.w / 2 + 0.3 && Math.abs(along) < 3 && prev !== undefined && prev !== side && !bike.air && Math.abs(bike.v) > 1) {
      bike.vy = clamp(Math.abs(bike.v) * 0.32, 0.8, 6.5); bike.air = true; cam.shake = 0.25;
      if (Math.abs(bike.v) > 9) toast(['Wuuush! 🛵💨', 'Polisi tidur!', 'Awas shock-nya!'][Math.floor(Math.random() * 3)]);
    }
    bumpSide.set(o.i, side);
  }

  // collisions with houses, poles, trees, parked motors…
  const R = 0.55;
  for (const o of near(bike.x, bike.z)) {
    if (o.t === 'rect') {
      const r = o.r, [lx, lz] = toLocal(r, bike.x, bike.z), ex = r.w / 2 + R, ez = r.d / 2 + R;
      if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
        const px = ex - Math.abs(lx), pz = ez - Math.abs(lz);
        const c = Math.cos(r.rot), s = Math.sin(r.rot);
        let nx, nz;
        if (px < pz) { const sg = Math.sign(lx) || 1; nx = c * sg; nz = -s * sg; bike.x += nx * px; bike.z += nz * px; }
        else { const sg = Math.sign(lz) || 1; nx = s * sg; nz = c * sg; bike.x += nx * pz; bike.z += nz * pz; }
        hit(fx * nx + fz * nz);
      }
    } else if (o.t === 'circle') {
      const c = o.c, dx = bike.x - c.x, dz = bike.z - c.z, d = Math.hypot(dx, dz), m = c.r + R * 0.7;
      if (d < m && d > 1e-4) { bike.x = c.x + (dx / d) * m; bike.z = c.z + (dz / d) * m; hit((fx * dx + fz * dz) / d); }
    }
  }
  // bridge rails
  if (T.c && T.c.type !== 'ford' && Math.abs(bike.x - T.c.x) < T.c.len / 2 - 1.5) {
    const lim = T.c.w / 2 - 0.45;
    if (Math.abs(bike.z - T.c.z) > lim) { bike.z = T.c.z + Math.sign(bike.z - T.c.z) * lim; bike.v *= 0.97; }
  }
  // edge of the world
  if (Math.abs(bike.x) > V.W / 2 - 3 || Math.abs(bike.z) > V.H / 2 - 3) { bike.x = clamp(bike.x, -V.W / 2 + 3, V.W / 2 - 3); bike.z = clamp(bike.z, -V.H / 2 + 3, V.H / 2 - 3); bike.v *= 0.5; }

  // vertical
  const gy = terrainAt(bike.x, bike.z).y;
  if (bike.air || bike.y > gy + 0.05) {
    bike.vy -= 22 * dt; bike.y += bike.vy * dt;
    if (bike.y <= gy) { bike.y = gy; if (bike.air && bike.vy < -6) cam.shake = 0.2; bike.vy = 0; bike.air = false; }
    else bike.air = true;
  } else { bike.y = gy; bike.vy = 0; }

  // fell in the river?
  if (bike.surf === 'kali' && bike.y < -0.6) {
    bike.drown += dt;
    if (bike.drown > 1.2) respawn('Nyemplung kali! 💦');
  } else { bike.drown = 0; if (!bike.air && T.s !== 'kali' && T.s !== 'ford' && Math.hypot(bike.x - bike.safe.x, bike.z - bike.safe.z) > 6) bike.safe = { x: ox, z: oz, h: bike.h }; }

  // visuals
  const targetLean = steer * clamp(bike.v / 12, 0, 1) * 0.42;
  bike.lean += (targetLean - bike.lean) * Math.min(1, dt * 8);
  bike.pitch += ((bike.air ? -bike.vy * 0.04 : 0) - bike.pitch) * Math.min(1, dt * 10);
  const shake = bike.surf === 'bambu' || bike.surf === 'sawah' ? Math.sin(performance.now() * 0.06) * 0.025 * clamp(Math.abs(bike.v) / 6, 0, 1) : 0;
  bike.root.position.set(bike.x, bike.y + shake, bike.z);
  bike.root.rotation.y = bike.h;
  bike.tilt.rotation.set(bike.pitch, 0, bike.lean);
}
function hit(dot) {
  if (dot < -0.3 && Math.abs(bike.v) > 2) {
    if (Math.abs(bike.v) > 8) { toast(['Gubrak! 💥', 'Aduh!', 'Nabrak, mas!'][Math.floor(Math.random() * 3)]); cam.shake = 0.35; }
    bike.v *= -0.25;
  } else bike.v *= 0.985;
}

function updateCamera(dt) {
  if (Math.abs(bike.v) > 0.5) {
    let d = bike.h - cam.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    cam.yaw += d * Math.min(1, dt * 3);
  }
  if (!cam.drag) cam.orbit *= Math.pow(0.15, dt);
  const yaw = cam.yaw + cam.orbit + Math.PI;
  const dist = cam.dist + clamp(Math.abs(bike.v) / 17, 0, 1) * 1.5;
  camPos.set(bike.x + Math.sin(yaw) * Math.cos(cam.pitch) * dist, bike.y + 1.2 + Math.sin(cam.pitch) * dist, bike.z + Math.cos(yaw) * Math.cos(cam.pitch) * dist);
  camera.position.lerp(camPos, 1 - Math.pow(0.0001, dt));
  if (camera.position.y < 0.6) camera.position.y = 0.6;
  camLook.set(bike.x + Math.sin(bike.h) * 2, bike.y + 1.3, bike.z + Math.cos(bike.h) * 2);
  camera.lookAt(camLook);
  if (cam.shake > 0) { cam.shake -= dt; camera.position.x += (Math.random() - 0.5) * cam.shake; camera.position.y += (Math.random() - 0.5) * cam.shake; }
  sun.position.set(bike.x + SUN_DIR.x * 100, SUN_DIR.y * 100, bike.z + SUN_DIR.z * 100);
  sun.target.position.set(bike.x, 0, bike.z);
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05), t = clock.elapsedTime;
  updateBike(dt);
  // remote riders
  const k = 1 - Math.exp(-10 * dt);
  for (const [id, r] of remotes) {
    r.root.position.lerp(r.target, k);
    let d = r.h - r.root.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d));
    r.root.rotation.y += d * k; r.tilt.rotation.z += (r.lean - r.tilt.rotation.z) * k;
    net?.voice.setPosition(id, r.root.position);
  }
  updateCamera(dt);
  if (net) {
    camera.updateMatrixWorld(); net.voice.setListener(camera);
    if (t - lastSend > 1 / 15) {
      const msg = [+bike.x.toFixed(2), +bike.y.toFixed(2), +bike.z.toFixed(2), +bike.h.toFixed(2), +bike.lean.toFixed(2)];
      const kk = msg.join();
      if (kk !== lastSent || t - lastSend > 1) { net.sendPos(msg); lastSent = kk; lastSend = t; }
    }
  }
  if (t - lastCallout > 0.3) {
    lastCallout = t; callout();
    $('speed').innerHTML = `${Math.round(Math.abs(bike.v) * 3.6)} <small>km/j</small>`;
    $('surface').textContent = SURFACE_NAME[bike.surf];
    $('calls').textContent = `${renderer.info.render.calls} draw calls`;
  }
  const mctx = mini.getContext('2d'); drawDots(mctx, miniBase, miniXZ, MINI_SCALE);
  if (!$('map-overlay').classList.contains('hidden')) drawDots(big.getContext('2d'), bigBase, bigXZ, BIG_SCALE);
  renderer.render(scene, camera);
});

// ── Start ────────────────────────────────────────────────────
$('start').disabled = false;
$('start').textContent = 'Gas! 🛵';
$('start').onclick = () => {
  me.name = $('name-input').value.trim().slice(0, 16) || me.name;
  localStorage.setItem('pp-name', me.name);
  const s = cleanSeed($('seed-input').value);
  if (s && s !== seed) { location.hash = s; return; } // new village → reload with that seed
  playing = true;
  $('overlay').classList.add('hidden');
  $('hud').classList.remove('hidden');
  connect();
  net.voice.resume();
  renderPlayers();
  toast(isMobile ? 'Joystick: arah + gas/rem' : 'WASD / panah: setir & gas · Spasi: rem · M: peta');
};
if (new URLSearchParams(location.search).has('autoplay')) $('start').click();
window.kampung = { V, bike, seed }; // for poking around in the console
