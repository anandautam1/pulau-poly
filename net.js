// ─────────────────────────────────────────────────────────────
//  Peer-to-peer multiplayer + proximity voice. No server, no accounts.
//  Trystero uses free public Nostr relays ONLY to introduce players to each
//  other; after that all game data and voice go directly browser ↔ browser
//  over WebRTC. That's why this can live on GitHub Pages.
// ─────────────────────────────────────────────────────────────
import { joinRoom } from 'trystero';

export function startNet({ appId, roomId, maxUsers, profile, on }) {
  // identity:'none' → every tab is its own player (handy for testing on one device)
  const room = joinRoom({ appId, identity: 'none', maxUsers }, roomId);
  room.onError?.((err) => { if (err?.code === 'room-full') on.full?.(); });

  // Per-player slot (name, color, score). Synced to late joiners automatically.
  const profiles = room.makeUserState('profile', profile);
  profiles.set(profile);
  profiles.onChange((value, { userId, self, removed }) => {
    if (!self) on.profile(userId, removed ? null : value);
  }, { replay: true });

  // Shared room state: which crystals are taken this round.
  const gems = room.makeState('gems', { round: 0, taken: [] });
  gems.onChange((value) => on.gems(value), { replay: true });

  // Fast, fire-and-forget messages
  const pos = room.makeAction('pos');
  pos.onMessage((data, { userId }) => on.pos(userId, data));
  const chat = room.makeAction('chat');
  chat.onMessage((text, { userId }) => on.chat(userId, String(text).slice(0, 200)));

  // .glb files sent straight between browsers (drag-drop a model → everyone sees it)
  const MAX_FILE = 25 * 1024 * 1024;
  const avatarFile = room.makeAction('avatar');
  avatarFile.onReceive(({ byteLength }) => byteLength <= MAX_FILE);
  avatarFile.onMessage((bytes, { userId }) => on.avatarFile(userId, toArrayBuffer(bytes)));
  const propFile = room.makeAction('prop');
  propFile.onReceive(({ byteLength }) => byteLength <= MAX_FILE);
  propFile.onMessage((bytes, { userId, metadata }) => on.propFile(userId, toArrayBuffer(bytes), metadata));

  let myAvatar = null; // ArrayBuffer of my dropped .glb, re-sent to late joiners
  let mic = null;

  room.onUserJoin(({ userId }) => {
    on.join(userId);
    if (myAvatar) avatarFile.send(new Uint8Array(myAvatar), { target: userId }).catch(() => {});
    if (mic) room.addStream(mic, { target: userId });
  });
  room.onUserLeave(({ userId }) => {
    voice.remove(userId);
    on.leave(userId);
  });
  room.onPeerStream((stream, { userId }) => voice.add(userId, stream));

  const voice = createVoice();

  return {
    voice,
    sendPos: (data) => pos.send(data).catch(() => {}),
    sendChat: (text) => chat.send(text).catch(() => {}),
    setProfile: (patch) => profiles.set((prev) => ({ ...prev, ...patch })),
    gems,
    sendAvatar(buf) {
      myAvatar = buf;
      avatarFile.send(new Uint8Array(buf)).catch((e) => console.warn('avatar send failed', e));
    },
    sendProp(buf, meta) {
      propFile.send(new Uint8Array(buf), { metadata: meta }).catch((e) => console.warn('prop send failed', e));
    },
    async enableMic() {
      if (mic) return true;
      mic = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        video: false,
      });
      // don't block the UI on renegotiation with every peer
      Promise.resolve(room.addStream(mic)).catch((e) => console.warn('addStream failed', e));
      return true;
    },
    setMuted(muted) { mic?.getAudioTracks().forEach((t) => { t.enabled = !muted; }); },
    get micOn() { return !!mic; },
  };
}

const toArrayBuffer = (b) => (b instanceof ArrayBuffer ? b : b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));

// ── Proximity voice: each player's voice comes from their avatar in 3D ──
function createVoice() {
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const peers = new Map(); // userId → { el, panner, analyser, buf }

  return {
    ctx,
    resume: () => ctx.resume(),
    add(userId, stream) {
      this.remove(userId);
      // Chrome only feeds remote WebRTC audio into Web Audio if it's also attached to a media element
      const el = new Audio();
      el.srcObject = stream; el.muted = true; el.play().catch(() => {});
      const src = ctx.createMediaStreamSource(stream);
      const panner = new PannerNode(ctx, {
        panningModel: 'HRTF', distanceModel: 'inverse', refDistance: 3, rolloffFactor: 1.4, maxDistance: 60,
      });
      const analyser = new AnalyserNode(ctx, { fftSize: 256 });
      src.connect(analyser);
      src.connect(panner).connect(ctx.destination);
      peers.set(userId, { el, src, panner, analyser, buf: new Uint8Array(analyser.fftSize) });
    },
    remove(userId) {
      const p = peers.get(userId);
      if (!p) return;
      p.src.disconnect(); p.panner.disconnect(); p.el.srcObject = null;
      peers.delete(userId);
    },
    has: (userId) => peers.has(userId),
    setPosition(userId, v) {
      const p = peers.get(userId);
      if (!p) return;
      const t = ctx.currentTime;
      p.panner.positionX.setTargetAtTime(v.x, t, 0.05);
      p.panner.positionY.setTargetAtTime(v.y + 1.5, t, 0.05);
      p.panner.positionZ.setTargetAtTime(v.z, t, 0.05);
    },
    setListener(camera) {
      const l = ctx.listener, e = camera.matrixWorld.elements;
      const f = { x: -e[8], y: -e[9], z: -e[10] }, u = { x: e[4], y: e[5], z: e[6] };
      if (l.positionX) {
        l.positionX.value = camera.position.x; l.positionY.value = camera.position.y; l.positionZ.value = camera.position.z;
        l.forwardX.value = f.x; l.forwardY.value = f.y; l.forwardZ.value = f.z;
        l.upX.value = u.x; l.upY.value = u.y; l.upZ.value = u.z;
      } else { // older Safari
        l.setPosition(camera.position.x, camera.position.y, camera.position.z);
        l.setOrientation(f.x, f.y, f.z, u.x, u.y, u.z);
      }
    },
    /** 0..1 loudness, for the speaking indicator */
    level(userId) {
      const p = peers.get(userId);
      if (!p) return 0;
      p.analyser.getByteTimeDomainData(p.buf);
      let sum = 0;
      for (const v of p.buf) sum += (v - 128) ** 2;
      return Math.min(1, Math.sqrt(sum / p.buf.length) / 20);
    },
  };
}
