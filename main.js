import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from './config.js';
import { startNet } from './net.js';

const $ = (id) => document.getElementById(id);

// ── Seeded randomness: same room name → same island for everybody ──
function seeded(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  let a = h >>> 0;
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
let rng = Math.random;
const rand = (a, b, r = rng) => a + r() * (b - a);

// ── Who am I / which room ────────────────────────────────────
const cleanRoom = (s) => (s || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 32);
const WORDS = ['kopi', 'nasi', 'sate', 'mangga', 'pisang', 'ombak', 'gunung', 'bintang', 'kucing', 'naga'];
let roomId = cleanRoom(decodeURIComponent(location.hash.slice(1))) ||
  `${WORDS[Math.floor(Math.random() * WORDS.length)]}-${Math.floor(Math.random() * 900 + 100)}`;
const COLORS = ['#ff7a59', '#4fa3ff', '#ffd34d', '#b07cff', '#2fbf71', '#ff6fb5', '#38d6d6', '#ff9f43'];
const me = {
  name: localStorage.getItem('pp-name') || `Player${Math.floor(Math.random() * 90 + 10)}`,
  color: COLORS[Math.floor(Math.random() * COLORS.length)],
  score: 0,
};

// ── Text from config ─────────────────────────────────────────
document.title = CONFIG.title;
$('title').textContent = CONFIG.title;
$('title-small').textContent = CONFIG.title;
$('tagline').textContent = CONFIG.tagline;
$('artist').textContent = CONFIG.artist;
if (CONFIG.artistLink) $('artist').href = CONFIG.artistLink;
$('name-input').value = me.name;
$('room-input').value = roomId;

// ── Renderer / scene ─────────────────────────────────────────
const isMobile = matchMedia('(pointer: coarse)').matches;
const renderer = new THREE.WebGLRenderer({ canvas: $('game'), antialias: !isMobile });
renderer.setPixelRatio(Math.min(devicePixelRatio, isMobile ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.world.sky);
scene.fog = new THREE.Fog(CONFIG.world.sky, 45, 140);
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 500);
camera.position.set(5, 4, 7);

scene.add(new THREE.HemisphereLight(0xffffff, 0x557766, 1.3));
const sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
sun.castShadow = true;
sun.shadow.mapSize.set(isMobile ? 1024 : 2048, isMobile ? 1024 : 2048);
Object.assign(sun.shadow.camera, { left: -30, right: 30, top: 30, bottom: -30, near: 1, far: 100 });
sun.shadow.bias = -0.0005;
scene.add(sun, sun.target);

const fitFov = () => { camera.fov = innerWidth < innerHeight ? 72 : 55; };
fitFov();
addEventListener('resize', () => {
  fitFov();
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

// ── Helpers ──────────────────────────────────────────────────
const flat = (color) => new THREE.MeshStandardMaterial({ color, flatShading: true, roughness: 0.9 });
const shadows = (obj) => { obj.traverse((o) => { if (o.isMesh) { o.castShadow = o.receiveShadow = true; } }); return obj; };

/** Scale a model to a target height, center it, and put its feet on y=0. Returns footprint radius. */
function fitToHeight(obj, height) {
  obj.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(obj);
  const size = box.getSize(new THREE.Vector3());
  if (size.y > 0) obj.scale.multiplyScalar(height / size.y);
  obj.updateMatrixWorld(true);
  box.setFromObject(obj);
  const c = box.getCenter(new THREE.Vector3());
  obj.position.x -= c.x; obj.position.z -= c.z; obj.position.y -= box.min.y;
  const s = box.getSize(new THREE.Vector3());
  return Math.max(s.x, s.z) / 2;
}

const loader = new GLTFLoader();
const draco = new DRACOLoader();
draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/libs/draco/gltf/');
loader.setDRACOLoader(draco);

/** Load a .glb; resolves null (instead of throwing) if it's missing, so placeholders kick in. */
function loadGLB(url) {
  return new Promise((resolve) => {
    if (!url) return resolve(null);
    loader.load(url, resolve, undefined, () => {
      console.info(`[${CONFIG.title}] ${url} not found, using placeholder`);
      resolve(null);
    });
  });
}

let toastTimer;
function toast(msg) {
  $('toast').textContent = msg;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 2600);
}
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ── Placeholder art (replaced by real .glb files) ────────────
const placeholders = {
  tree() {
    const g = new THREE.Group();
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.25, 1.4, 6), flat(0x8a5a3b));
    trunk.position.y = 0.7;
    g.add(trunk);
    [[1.1, 1.8], [0.85, 2.5], [0.55, 3.1]].forEach(([r, y]) => {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(r, 1.1, 7), flat(0x3f9b4f));
      leaf.position.y = y; g.add(leaf);
    });
    return g;
  },
  rock() {
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(0.8, 0), flat(0x9a9aa5));
    m.scale.set(1, 0.7, 1.2);
    return m;
  },
  collectible() {
    return new THREE.Mesh(new THREE.OctahedronGeometry(0.4, 0),
      new THREE.MeshStandardMaterial({ color: 0xffd34d, emissive: 0xff9a00, emissiveIntensity: 0.6, flatShading: true }));
  },
  player(color = '#ff7a59') {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.35, 0.8, 4, 12), flat(color));
    body.position.y = 0.75; body.name = 'body';
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), flat(0x222222));
    eye.position.set(-0.13, 0.5, 0.31);
    const eye2 = eye.clone(); eye2.position.x = 0.13;
    body.add(eye, eye2);
    g.add(body);
    return g;
  },
};

// ── World: floating island + clouds ──────────────────────────
const R = CONFIG.world.islandRadius;
const ground = new THREE.Mesh(new THREE.CylinderGeometry(R, R * 0.92, 2, 40), flat(CONFIG.world.grass));
ground.position.y = -1; ground.receiveShadow = true;
const dirt = new THREE.Mesh(new THREE.ConeGeometry(R * 0.92, R * 0.8, 14), flat(0x7a5c45));
dirt.rotation.x = Math.PI; dirt.position.y = -2 - R * 0.4;
scene.add(ground, dirt);

const clouds = [];
for (let i = 0; i < 14; i++) {
  const c = new THREE.Group();
  for (let j = 0; j < 4; j++) {
    const puff = new THREE.Mesh(new THREE.IcosahedronGeometry(rand(1.5, 3), 0), flat(0xffffff));
    puff.position.set(j * 2.2 - 3, rand(-0.5, 0.5), rand(-1, 1));
    c.add(puff);
  }
  const a = Math.random() * Math.PI * 2, d = rand(R + 12, R + 55);
  c.position.set(Math.cos(a) * d, rand(-25, 18), Math.sin(a) * d);
  c.userData.speed = rand(0.3, 1);
  clouds.push(c); scene.add(c);
}

// ── Scenery props (layout seeded by room name) ───────────────
const propsGroup = new THREE.Group();
scene.add(propsGroup);
let colliders = []; // {x, z, r}
const SPAWN_CLEAR = 6;
let propTemplates = []; // [{template, cfg}]

function randomSpot(r, minR = SPAWN_CLEAR, maxR = R - 2, gap = 1.5) {
  for (let i = 0; i < 60; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(rand(minR ** 2 / maxR ** 2, 1, r)) * maxR;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (colliders.every((c) => Math.hypot(c.x - x, c.z - z) > c.r + gap)) return [x, z];
  }
  return [rand(-maxR, maxR, r) * 0.7, rand(-maxR, maxR, r) * 0.7];
}

function placeProp(template, height, x, z, { solid = true, rotation = Math.random() * Math.PI * 2, scale = 1 } = {}) {
  const obj = template.clone(true);
  const wrap = new THREE.Group();
  wrap.add(obj);
  const r = fitToHeight(obj, height * scale);
  wrap.rotation.y = rotation;
  wrap.position.set(x, 0, z);
  wrap.userData.r = Math.max(0.5, r);
  propsGroup.add(shadows(wrap));
  if (solid) colliders.push({ x, z, r: Math.max(0.3, r * 0.6) });
  return wrap;
}

function buildWorld() {
  propsGroup.clear();
  colliders = [];
  rng = seeded(`world:${roomId}`);
  for (const { template, cfg } of propTemplates) {
    const spots = cfg.positions || Array.from({ length: cfg.count || 1 }, () => randomSpot(rng));
    spots.forEach(([x, z]) => placeProp(template, cfg.height || 1, x, z,
      { solid: cfg.solid !== false, rotation: rng() * Math.PI * 2, scale: rand(0.85, 1.15) }));
  }
  rng = Math.random;
  shownRound = -1;
  applyGems({ round: 0, taken: [] });
}

// ── Collectibles: shared between everybody in the room ───────
let collectTemplate;
const collectibles = [];
let shownRound = -1;
let gemState = { round: 0, taken: [] };
let nextRoundScheduled = -1;

function spawnRound(round) {
  collectibles.forEach((c) => scene.remove(c));
  collectibles.length = 0;
  const r = seeded(`gems:${roomId}:${round}`);
  for (let i = 0; i < CONFIG.collectible.count; i++) {
    const [x, z] = randomSpot(r, SPAWN_CLEAR, R - 2, 1.2);
    const obj = collectTemplate.clone(true);
    const wrap = new THREE.Group(); wrap.add(obj);
    fitToHeight(obj, CONFIG.collectible.height);
    wrap.position.set(x, 0.6, z);
    wrap.userData = { index: i, phase: i * 0.8 };
    collectibles.push(shadows(wrap)); scene.add(wrap);
  }
  shownRound = round;
}

function applyGems(state) {
  gemState = state;
  if (state.round !== shownRound) spawnRound(state.round);
  for (const c of collectibles) c.visible = !state.taken.includes(c.userData.index) && !c.userData.pending;
  updateScore();
  // Round finished → after a short pause, start the next one (whoever gets there first)
  if (state.taken.length >= CONFIG.collectible.count && nextRoundScheduled !== state.round) {
    nextRoundScheduled = state.round;
    toast('All crystals found! New round incoming...');
    const r = state.round;
    setTimeout(() => {
      if (net) net.gems.set((prev) => (prev.round === r ? { round: r + 1, taken: [] } : prev));
      else applyGems({ round: r + 1, taken: [] });
    }, 2500);
  }
}

function collect(c) {
  c.userData.pending = true; c.visible = false;
  me.score++;
  const { round } = gemState, i = c.userData.index;
  if (net) {
    net.setProfile({ score: me.score });
    net.gems.set((prev) => (prev.round === round && !prev.taken.includes(i) ? { ...prev, taken: [...prev.taken, i] } : prev));
  } else {
    applyGems({ round, taken: [...gemState.taken, i] });
  }
  renderPlayers();
}

function updateScore() {
  const left = CONFIG.collectible.count - gemState.taken.length;
  $('score').textContent = `✦ ${me.score}  ·  ${left} left`;
}

// ── Avatars (local + remote use the same code) ───────────────
let defaultPlayerGltf = null;
const AVATAR_ANIMS = ['idle', 'walk', 'run', 'jump'];

function makeNameTag(text, color) {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.font = 'bold 56px system-ui, sans-serif';
  const w = Math.min(500, g.measureText(text).width + 50);
  g.fillStyle = 'rgba(0,0,0,0.45)';
  g.beginPath(); g.roundRect((512 - w) / 2, 20, w, 88, 44); g.fill();
  g.fillStyle = color; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  s.scale.set(2, 0.5, 1);
  return s;
}

function makeSpeakerIcon() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.font = '48px serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('🔊', 32, 36);
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), transparent: true, opacity: 0, depthWrite: false }));
  s.scale.set(0.45, 0.45, 1);
  return s;
}

function makeAvatar(gltf, color, name) {
  const av = { root: new THREE.Group(), turn: new THREE.Group(), mixer: null, actions: {}, current: null, model: null, tag: null, speaker: makeSpeakerIcon() };
  av.turn.rotation.y = THREE.MathUtils.degToRad(CONFIG.player.rotationY);
  av.root.add(av.turn, av.speaker);
  av.speaker.position.y = CONFIG.player.height + 1.0;
  setAvatarModel(av, gltf, color);
  if (name) setNameTag(av, name, color);
  scene.add(av.root);
  return av;
}

function setNameTag(av, name, color) {
  if (av.tag) { av.root.remove(av.tag); av.tag.material.map.dispose(); av.tag.material.dispose(); }
  av.tag = makeNameTag(name, color);
  av.tag.position.y = CONFIG.player.height + 0.5;
  av.root.add(av.tag);
}

function setAvatarModel(av, gltf, color) {
  av.turn.clear();
  av.mixer?.stopAllAction();
  av.mixer = null; av.actions = {}; av.current = null;
  const model = gltf ? cloneSkinned(gltf.scene) : placeholders.player(color);
  av.turn.add(model);
  fitToHeight(model, CONFIG.player.height);
  shadows(model);
  av.model = model;
  av.body = gltf ? null : model.getObjectByName('body');

  const clips = gltf?.animations || [];
  if (clips.length) {
    av.mixer = new THREE.AnimationMixer(model);
    const find = (...names) => clips.find((c) => names.some((n) => n && c.name.toLowerCase().includes(n.toLowerCase())));
    for (const key of AVATAR_ANIMS) {
      const clip = find(CONFIG.player.animations[key], key);
      if (clip) av.actions[key] = av.mixer.clipAction(clip);
    }
    if (!av.actions.idle) av.actions.idle = av.mixer.clipAction(clips[0]);
    if (av.actions.jump) { av.actions.jump.setLoop(THREE.LoopOnce); av.actions.jump.clampWhenFinished = true; }
    playAnim(av, 'idle');
  }
  return clips.length;
}

function playAnim(av, name) {
  const a = av.actions[name] || (name === 'run' && av.actions.walk) || (name !== 'jump' && av.actions.idle);
  if (!a || a === av.current) return;
  a.reset().fadeIn(0.2).play();
  av.current?.fadeOut(0.2);
  av.current = a;
}

/** Shared per-frame animation. state: 'idle' | 'walk' | 'run' | 'jump' */
function animateAvatar(av, state, dt, t) {
  playAnim(av, state);
  av.mixer?.update(dt);
  if (av.body) {
    const moving = state === 'walk' || state === 'run';
    av.body.position.y = 0.75 + (moving ? Math.abs(Math.sin(t * (state === 'run' ? 16 : 10))) * 0.12 : Math.sin(t * 2) * 0.03);
  }
}

// Local player
const player = { av: null, vel: new THREE.Vector3(), onGround: true, facing: 0, radius: 0.4, state: 'idle' };
function respawn() { player.av.root.position.set(0, 0, 0); player.vel.set(0, 0, 0); }

// Remote players: userId → { av, profile, target, facing, state, gltf }
const remotes = new Map();
function getRemote(userId) {
  let r = remotes.get(userId);
  if (!r) {
    r = { profile: { name: '…', color: '#ffffff', score: 0 }, target: new THREE.Vector3(), facing: 0, state: 'idle', gltf: null };
    r.av = makeAvatar(defaultPlayerGltf, r.profile.color, r.profile.name);
    r.av.root.visible = false; // shown once we get their first position
    remotes.set(userId, r);
  }
  return r;
}
function removeRemote(userId) {
  const r = remotes.get(userId);
  if (!r) return;
  scene.remove(r.av.root);
  remotes.delete(userId);
  renderPlayers();
}

function renderPlayers() {
  const rows = [{ ...me, you: true }, ...[...remotes.entries()].map(([id, r]) => ({ ...r.profile, id }))];
  rows.sort((a, b) => b.score - a.score);
  $('players').innerHTML = rows.map((p) =>
    `<li style="color:${escapeHtml(p.color)}">${p.id && net?.voice.has(p.id) ? '🎙 ' : ''}${escapeHtml(p.name)}${p.you ? ' (you)' : ''} · ${p.score | 0}</li>`).join('');
}

// ── Chat ─────────────────────────────────────────────────────
function addChat(name, color, text) {
  const li = document.createElement('li');
  li.innerHTML = `<b style="color:${escapeHtml(color)}">${escapeHtml(name)}</b>: ${escapeHtml(text)}`;
  $('chat-log').append(li);
  while ($('chat-log').children.length > 6) $('chat-log').firstChild.remove();
  setTimeout(() => li.classList.add('fade'), 10000);
  setTimeout(() => li.remove(), 11000);
}
const chatOpen = () => !$('chat-form').classList.contains('hidden');
function openChat() { $('chat-form').classList.remove('hidden'); $('chat-input').focus(); }
function closeChat() { $('chat-input').value = ''; $('chat-input').blur(); $('chat-form').classList.add('hidden'); }
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-input').value.trim();
  if (text) { addChat(me.name, me.color, text); net?.sendChat(text); }
  closeChat();
});
$('chat-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') closeChat(); e.stopPropagation(); });
$('chat-btn').addEventListener('click', () => (chatOpen() ? closeChat() : openChat()));

// ── Networking ───────────────────────────────────────────────
let net = null;

function connect() {
  net = startNet({
    appId: CONFIG.net.appId,
    roomId,
    maxUsers: CONFIG.net.maxPlayers,
    profile: { name: me.name, color: me.color, score: me.score },
    on: {
      full() { toast(`Room is full (${CONFIG.net.maxPlayers} max). Try another room name.`); },
      join(userId) { console.info('[net] peer joined', userId); getRemote(userId); renderPlayers(); },
      leave(userId) {
        const r = remotes.get(userId);
        if (r) toast(`${r.profile.name} left`);
        removeRemote(userId);
      },
      profile(userId, p) {
        if (!p) return removeRemote(userId);
        const r = getRemote(userId);
        const isNew = r.profile.name === '…';
        const colorChanged = p.color !== r.profile.color;
        r.profile = { name: String(p.name || '?').slice(0, 16), color: String(p.color || '#fff').slice(0, 9), score: +p.score || 0 };
        setNameTag(r.av, r.profile.name, r.profile.color);
        if (colorChanged && !r.gltf && !defaultPlayerGltf) setAvatarModel(r.av, null, r.profile.color);
        if (isNew) toast(`${r.profile.name} joined`);
        renderPlayers();
      },
      pos(userId, d) {
        if (!Array.isArray(d) || d.length < 5) return;
        const r = getRemote(userId);
        r.target.set(+d[0] || 0, +d[1] || 0, +d[2] || 0);
        r.facing = +d[3] || 0;
        r.state = AVATAR_ANIMS[d[4]] || 'idle';
        if (!r.av.root.visible) { r.av.root.position.copy(r.target); r.av.root.visible = true; }
      },
      gems(state) { if (state && Array.isArray(state.taken)) applyGems(state); },
      chat(userId, text) {
        const r = getRemote(userId);
        addChat(r.profile.name, r.profile.color, text);
      },
      async avatarFile(userId, buf) {
        try {
          const gltf = await loader.parseAsync(buf, '');
          const r = getRemote(userId);
          r.gltf = gltf;
          setAvatarModel(r.av, gltf, r.profile.color);
          toast(`${r.profile.name} changed their avatar`);
        } catch (e) { console.warn('bad avatar from peer', e); }
      },
      async propFile(userId, buf, meta) {
        try {
          const gltf = await loader.parseAsync(buf, '');
          placeProp(gltf.scene, 2, +meta?.x || 0, +meta?.z || 0, { solid: false, rotation: +meta?.rot || 0 });
          toast(`${getRemote(userId).profile.name} placed ${String(meta?.name || 'a prop').slice(0, 40)}`);
        } catch (e) { console.warn('bad prop from peer', e); }
      },
    },
  });
  setInterval(renderPlayers, 1000); // refresh voice icons
}

// Voice button: first press asks for the mic, later presses mute/unmute
let muted = false;
async function toggleVoice() {
  if (!net) return;
  net.voice.resume();
  const btn = $('mic-btn'), label = btn.querySelector('span');
  if (!net.micOn) {
    try {
      label.textContent = 'Asking…';
      await net.enableMic();
      btn.classList.add('on'); label.textContent = 'Voice on';
      toast('Voice on. People near you can hear you. Press V to mute.');
    } catch (e) {
      console.warn(e);
      label.textContent = 'Join voice';
      toast('Microphone blocked. Allow mic access in your browser settings.');
    }
    return;
  }
  muted = !muted;
  net.setMuted(muted);
  btn.classList.toggle('muted', muted); btn.classList.toggle('on', !muted);
  label.textContent = muted ? 'Muted' : 'Voice on';
}
$('mic-btn').addEventListener('click', toggleVoice);

$('invite-btn').addEventListener('click', async () => {
  const url = `${location.origin}${location.pathname}#${roomId}`;
  try {
    if (navigator.share && isMobile) await navigator.share({ title: CONFIG.title, text: `Join me in ${CONFIG.title}!`, url });
    else { await navigator.clipboard.writeText(url); toast('Invite link copied!'); }
  } catch { toast(url); }
});

// ── Input ────────────────────────────────────────────────────
const keys = {};
const cam = { yaw: Math.PI * 0.15, pitch: 0.35, dist: 7 };
let showcase = false;
let playing = false;

function jump() {
  if (!playing || showcase || !player.onGround) return;
  player.vel.y = 7; player.onGround = false;
}
function toggleShowcase() {
  showcase = !showcase;
  document.body.classList.toggle('showcase', showcase);
  toast(showcase ? 'Showcase camera: tap 🎥 or press F to exit' : 'Back to play');
}
$('cam-btn').addEventListener('click', toggleShowcase);

addEventListener('keydown', (e) => {
  if (!playing || e.target.tagName === 'INPUT') return;
  if (e.code === 'Enter') { e.preventDefault(); openChat(); return; }
  keys[e.code] = true;
  if (e.code === 'Space') { e.preventDefault(); jump(); }
  if (e.code === 'KeyF') toggleShowcase();
  if (e.code === 'KeyV') toggleVoice();
});
addEventListener('keyup', (e) => { keys[e.code] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; });

const canvas = renderer.domElement;
let look = null;
canvas.addEventListener('pointerdown', (e) => { look = { id: e.pointerId, x: e.clientX, y: e.clientY }; canvas.setPointerCapture(e.pointerId); });
canvas.addEventListener('pointermove', (e) => {
  if (!look || look.id !== e.pointerId) return;
  cam.yaw -= (e.clientX - look.x) * 0.006;
  cam.pitch = THREE.MathUtils.clamp(cam.pitch + (e.clientY - look.y) * 0.004, 0.05, 1.3);
  look.x = e.clientX; look.y = e.clientY;
});
const endLook = (e) => { if (look?.id === e.pointerId) look = null; };
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('wheel', (e) => { cam.dist = THREE.MathUtils.clamp(cam.dist + e.deltaY * 0.01, 3, 16); }, { passive: true });

const stick = { x: 0, y: 0, id: null };
const joy = $('joystick'), knob = $('knob');
function moveStick(e) {
  const r = joy.getBoundingClientRect();
  let dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
  const len = Math.hypot(dx, dy), max = r.width / 2;
  if (len > max) { dx *= max / len; dy *= max / len; }
  stick.x = dx / max; stick.y = dy / max;
  knob.style.transform = `translate(${dx}px, ${dy}px)`;
}
joy.addEventListener('pointerdown', (e) => { stick.id = e.pointerId; joy.setPointerCapture(e.pointerId); moveStick(e); });
joy.addEventListener('pointermove', (e) => { if (e.pointerId === stick.id) moveStick(e); });
const endStick = (e) => { if (e.pointerId !== stick.id) return; stick.id = null; stick.x = stick.y = 0; knob.style.transform = ''; };
joy.addEventListener('pointerup', endStick);
joy.addEventListener('pointercancel', endStick);
$('jump-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); jump(); });

// ── Drag & drop a .glb → it's shared with everyone in the room ──
addEventListener('dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', async (e) => {
  e.preventDefault();
  document.body.classList.remove('dragging');
  const file = [...e.dataTransfer.files].find((f) => /\.glb$/i.test(f.name));
  if (!file) return toast('Drop a .glb file (glTF Binary from Blender)');
  const asProp = e.shiftKey;
  try {
    const buf = await file.arrayBuffer();
    const gltf = await loader.parseAsync(buf.slice(0), '');
    if (asProp) {
      const p = player.av.root.position, f = player.facing;
      const meta = { name: file.name, x: p.x + Math.sin(f) * 3, z: p.z + Math.cos(f) * 3, rot: f };
      placeProp(gltf.scene, 2, meta.x, meta.z, { solid: false, rotation: meta.rot });
      net?.sendProp(buf, meta);
      toast(`Placed ${file.name}${net ? ' for everyone' : ''}`);
    } else {
      const n = setAvatarModel(player.av, gltf, me.color);
      net?.sendAvatar(buf);
      toast(`Avatar: ${file.name}${n ? ` · ${n} animation(s)` : ''}${net ? ' · shared with the room' : ''}`);
    }
  } catch (err) {
    console.error(err);
    toast(`Couldn't read ${file.name}, see console`);
  }
});

// ── Game loop ────────────────────────────────────────────────
const clock = new THREE.Clock();
const fwd = new THREE.Vector3(), right = new THREE.Vector3(), move = new THREE.Vector3();
const camTarget = new THREE.Vector3(), camGoal = new THREE.Vector3();
const GRAVITY = 20;
let lastSend = 0, lastSent = '';

function updateLocal(dt, t) {
  const p = player.av.root.position;
  let ix = 0, iz = 0;
  if (playing && !showcase && !chatOpen()) {
    ix = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0) + stick.x;
    iz = (keys.KeyW || keys.ArrowUp ? 1 : 0) - (keys.KeyS || keys.ArrowDown ? 1 : 0) - stick.y;
  }
  fwd.set(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw));
  right.set(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
  move.copy(right).multiplyScalar(ix).addScaledVector(fwd, iz);
  const amount = Math.min(1, move.length());
  const moving = amount > 0.05;
  const running = keys.ShiftLeft || keys.ShiftRight || Math.hypot(stick.x, stick.y) > 0.9;
  const speed = running ? CONFIG.player.runSpeed : CONFIG.player.walkSpeed;

  if (moving) {
    move.normalize();
    p.addScaledVector(move, speed * amount * dt);
    let diff = Math.atan2(move.x, move.z) - player.facing;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    player.facing += diff * Math.min(1, dt * 12);
  }
  player.av.root.rotation.y = player.facing;

  for (const c of colliders) {
    const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), min = c.r + player.radius;
    if (d < min && d > 1e-4) { p.x = c.x + (dx / d) * min; p.z = c.z + (dz / d) * min; }
  }

  player.vel.y -= GRAVITY * dt;
  p.y += player.vel.y * dt;
  if (Math.hypot(p.x, p.z) < R && p.y <= 0 && p.y > -1) { p.y = 0; player.vel.y = 0; player.onGround = true; }
  else if (p.y < -0.05) player.onGround = false;
  if (p.y < -30) { respawn(); toast('Whoops! Back to the island.'); }

  player.state = !player.onGround ? 'jump' : moving ? (running ? 'run' : 'walk') : 'idle';
  animateAvatar(player.av, player.state, dt, t);

  // Collectibles
  for (const c of collectibles) {
    if (!c.visible) continue;
    c.rotation.y += dt * 1.5;
    c.position.y = 0.6 + Math.sin(t * 2 + c.userData.phase) * 0.15;
    if (playing && Math.hypot(c.position.x - p.x, c.position.z - p.z) < 1.1 && p.y < 1.5) collect(c);
  }

  // Broadcast position ~15×/s (only when something changed, plus a 1s heartbeat)
  if (net && t - lastSend > 1 / 15) {
    const msg = [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2), +player.facing.toFixed(2), AVATAR_ANIMS.indexOf(player.state)];
    const key = msg.join();
    if (key !== lastSent || t - lastSend > 1) { net.sendPos(msg); lastSent = key; lastSend = t; }
  }
}

function updateRemotes(dt, t) {
  const k = 1 - Math.exp(-12 * dt);
  for (const [id, r] of remotes) {
    const root = r.av.root;
    root.position.lerp(r.target, k);
    let diff = r.facing - root.rotation.y;
    diff = Math.atan2(Math.sin(diff), Math.cos(diff));
    root.rotation.y += diff * k;
    animateAvatar(r.av, r.state, dt, t);
    if (net) {
      net.voice.setPosition(id, root.position);
      r.av.speaker.material.opacity = net.voice.level(id);
    }
  }
}

function updateCamera(dt) {
  const p = player.av.root.position;
  if (showcase || !playing) cam.yaw += dt * 0.25;
  camTarget.set(p.x, p.y + CONFIG.player.height * 0.75, p.z);
  camGoal.set(Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), Math.cos(cam.yaw) * Math.cos(cam.pitch))
    .multiplyScalar(showcase ? cam.dist * 0.7 : cam.dist).add(camTarget);
  camera.position.lerp(camGoal, 1 - Math.pow(0.0005, dt));
  camera.lookAt(camTarget);
  camera.updateMatrixWorld();
  // Hide scenery that would block the view (camera inside a tree, etc.)
  for (const prop of propsGroup.children) {
    const d = Math.hypot(prop.position.x - camera.position.x, prop.position.z - camera.position.z);
    prop.visible = d > prop.userData.r + 0.8;
  }
  net?.voice.setListener(camera);
  sun.position.set(p.x + 18, 30, p.z + 12);
  sun.target.position.copy(p);
}

renderer.setAnimationLoop(() => {
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;
  if (player.av) {
    updateLocal(dt, t);
    updateRemotes(dt, t);
    updateCamera(dt);
  }
  clouds.forEach((c) => { c.position.x += c.userData.speed * dt; if (c.position.x > R + 60) c.position.x = -R - 60; });
  renderer.render(scene, camera);
});

// ── Boot ─────────────────────────────────────────────────────
(async () => {
  const [playerGltf, collectGltf, ...propGltfs] = await Promise.all([
    loadGLB(CONFIG.player.url),
    loadGLB(CONFIG.collectible.url),
    ...CONFIG.props.map((p) => loadGLB(p.url)),
  ]);
  defaultPlayerGltf = playerGltf;
  collectTemplate = collectGltf ? collectGltf.scene : placeholders.collectible();
  propTemplates = CONFIG.props.map((cfg, i) => ({
    cfg, template: propGltfs[i] ? propGltfs[i].scene : (placeholders[cfg.fallback] || placeholders.rock)(),
  }));
  player.av = makeAvatar(defaultPlayerGltf, me.color, null);
  buildWorld();
  respawn();

  const start = $('start');
  start.textContent = 'Play';
  start.disabled = false;
  start.onclick = () => {
    me.name = $('name-input').value.trim().slice(0, 16) || me.name;
    localStorage.setItem('pp-name', me.name);
    const newRoom = cleanRoom($('room-input').value) || roomId;
    if (newRoom !== roomId) { roomId = newRoom; buildWorld(); }
    history.replaceState(null, '', `#${roomId}`);
    setNameTag(player.av, me.name, me.color);
    player.av.tag.visible = false; // don't block your own view; others see it
    connect();
    net.voice.resume();
    playing = true;
    $('overlay').classList.add('hidden');
    $('hud').classList.remove('hidden');
    renderPlayers();
    toast(`Room "${roomId}". Tap 🔗 Invite to bring friends`);
  };
  if (new URLSearchParams(location.search).has('autoplay')) start.click(); // handy for kiosks/tests
})();
