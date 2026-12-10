// ─────────────────────────────────────────────────────────────
//  PULAU POLY — the only file you need to edit to drop in assets.
//  Export from Blender: File → Export → glTF 2.0 (.glb)
//    ✔ Format: glTF Binary (.glb)   ✔ +Y Up   ✔ Apply Modifiers
//    ✔ Animation (if rigged)        Character should face -Y in Blender
//  Put the .glb in assets/models/ and point a url below at it.
//  If a file is missing, the game uses a placeholder, so nothing breaks.
// ─────────────────────────────────────────────────────────────
export const CONFIG = {
  title: 'Pulau Poly',
  tagline: 'A tiny floating island. Built in Blender, playable in your browser.',
  artist: 'Your Name Here',
  artistLink: '', // e.g. 'https://www.artstation.com/yourname'

  // Multiplayer. appId keeps your rooms separate from other Trystero apps:
  // change it to your own '<github-username>/<repo>'.
  net: { appId: 'anandautam1/pulau-poly', maxPlayers: 8 },

  world: {
    sky: 0x9fd6ff,
    grass: 0x7cc96b,
    islandRadius: 22,
  },

  player: {
    url: 'assets/models/player.glb',
    height: 1.8,       // model is auto-scaled to this height (meters)
    rotationY: 0,      // extra turn in degrees if your model faces the wrong way
    walkSpeed: 4,
    runSpeed: 8,
    // Animation names from Blender's Action editor (case-insensitive, partial match ok)
    animations: { idle: 'Idle', walk: 'Walk', run: 'Run', jump: 'Jump' },
  },

  // Scenery. Each entry is scattered around the island.
  // Use `positions: [[x, z], ...]` for exact spots, or `count` for random ones.
  props: [
    { url: 'assets/models/tree.glb', fallback: 'tree', height: 4.5, count: 14, solid: true },
    { url: 'assets/models/rock.glb', fallback: 'rock', height: 1.2, count: 10, solid: true },
  ],

  // The things you collect. Swap in your own collectible.glb.
  collectible: { url: 'assets/models/collectible.glb', height: 0.8, count: 8 },
};
