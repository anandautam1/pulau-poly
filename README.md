# Pulau Poly 🏝️

A tiny **multiplayer** 3D island you can play in the browser and fill with your own **Blender** models.
It's plain HTML and JavaScript using [three.js](https://threejs.org) and [Trystero](https://github.com/dmotz/trystero), with no build step, so it runs on **GitHub Pages** as is.

## Multiplayer: no server, no accounts, free
- The room name is in the link (`…/#kopi-123`). Share the link and you're in the same world.
- Players connect **peer-to-peer over WebRTC**. Free public Nostr relays are used only for the initial handshake, then movement, chat, voice and files go straight between browsers.
- **Proximity voice chat:** tap 🎤. People sound louder and come from the left or right depending on where their avatar stands.
- **Text chat** (Enter / 💬), shared crystals and a scoreboard.
- **Drop a `.glb`** onto the game and *everyone in the room* sees your new avatar. This is great for showing off fresh models live.
- Good for about 2–8 players per room (every player connects to every other player).
- Caveats: a few strict networks (some corporate or school Wi-Fi, some mobile carriers) block direct P2P. Those players need a TURN relay, which can be added later in `net.js` (`turnConfig`). Mic access needs HTTPS, which GitHub Pages provides.
- Testing alone? Open the link in two tabs or on your phone and your laptop.

## 🛵 Kampung Raid (prototype) at `/kampung/`
A Javanese kampung generated from the room code: river, two kampung, bridges/ford, masjid, lapangan, pos ronda, warung, gapura, gang, houses, tiang listrik + kabel, jemuran, motor, pohon pisang, gerobak bakso, polisi tidur (they launch you), 17-an bunting, spanduk sunatan.
- **The seed is the room code.** Every phone generates the exact same desa, so only rider positions go over the network.
- `kampung/gen.js`: the generator (pure data, about 50 ms). `kampung/build.js`: instanced meshes (~30 draw calls for the whole village). `kampung/game.js`: motor physics, camera, minimap, callouts, P2P.
- Controls: WASD/arrows to steer and gas · Space to brake · M for the map · R to get back on the road · V for voice. On phones: the joystick (up = gas).
- 🎲 *Desa baru* rolls a new village. Share the link to ride the same one together.
- When the Blender kit is ready: swap the unit shapes in `build.js` (e.g. the hip roof → `limasan_roof.glb`) for instanced kit pieces.

## Play locally
```bash
python3 -m http.server 8000
# open http://localhost:8000
```
(You can't open `index.html` by double-clicking it. Browsers block model loading from `file://`.)

**Controls:** WASD/arrows to move · Shift to run · Space to jump · drag to look · scroll to zoom · Enter to chat · V for voice · **F** for showcase (turntable) mode. On phones you get an on-screen joystick, a jump button and tap buttons for voice, invite, chat and camera.

## Drop in your own models (from Blender)
1. Blender → **File → Export → glTF 2.0**
   - Format: **glTF Binary (.glb)**
   - Include: Selected Objects (optional) · Transform: **+Y Up**
   - Mesh: **Apply Modifiers** · Animation: on if the character is rigged
   - Make the character face **-Y** (Blender's front view) so it walks forward.
2. Put the file in `assets/models/` with one of these names:
   | File | What it is |
   |---|---|
   | `player.glb` | Your character. Name your actions `Idle`, `Walk`, `Run`, `Jump` (optional). |
   | `tree.glb`, `rock.glb` | Scenery that gets scattered around the island |
   | `collectible.glb` | The thing you pick up |
3. Refresh. Any file that's missing gets a placeholder, so you can add them one at a time.

Models are **auto-scaled** (set the heights in `config.js`), so the Blender units don't matter.
To add more scenery, title, credits and colors, edit **`config.js`**. That's the only file you need to touch.

**Quick preview:** drag a `.glb` straight onto the running game to swap the player. Hold **Shift** while dropping to place it as a prop instead.

Tips: keep each model under about 5 MB and textures at 1024–2048 px. Baked/flat colors look great here.

## Publish on GitHub Pages
1. Push this folder to a GitHub repo.
2. Repo → **Settings → Pages** → Source: *Deploy from a branch* → `main` / `(root)`.
3. Your game is live at `https://<username>.github.io/<repo>/`.
