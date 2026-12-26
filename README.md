# Prism Shift Starter

A clean, self-contained **Three.js 3D spatial puzzle game starter template** built for OpenWeb Arcade and Breeze. Guide luminous crystal prisms across floating obsidian-and-ivory temple sanctuaries onto recessed laser-ring plates, mastering frosted ice lanes and switch-powered energy bridges.

## Quick Commands

```bash
npm ci               # Install pinned dependencies
npm run dev          # Start local Vite dev server
npm run typecheck    # Strict TypeScript check across src/ and test/
npm test             # Run deterministic puzzle unit tests & BFS solvability proofs
npm run build        # Build self-contained relative-path bundle into dist/
npm start            # Serve dist/ via zero-dependency serve.mjs (HOST/PORT env)
npm run settings     # Inspect/validate game.json (or pass -- --set key=value)
```

## Controls

- **Move / Push**: `WASD` or `Arrow Keys` (or swipe / on-screen D-pad on touch devices)
- **Undo**: `Z` or `Backspace`
- **Reset Level**: `R`
- **Next Level (when cleared)**: `N`, `Enter`, or `Space`
- **Level Select**: `[` / `]` or top-left arrows
- **Pause**: `P` or `Escape`
- **Mute Audio**: `M` (also respects `?mute=1` and `localStorage['rainline.audio']`)

## Architecture Map

| File | Responsibility |
| --- | --- |
| `game.json` | Game title, tagline, accent color, visual theme, and tween duration |
| `settings.mjs` | Zero-dependency CLI to inspect, validate, and edit `game.json` |
| `serve.mjs` | Zero-dependency static HTTP server for `dist/` respecting `HOST` and `PORT` |
| `src/config.ts` | Typed config loader and 3 built-in sanctuary color palettes |
| `src/levels.ts` | 6 handcrafted ASCII-grid puzzle levels and grid parser |
| `src/sim.ts` | Pure deterministic rules engine (pushing, ice glide, switches/bridges, undo, scoring, BFS solver) |
| `src/textures.ts` | Procedural Canvas PBR textures (engraved stone, obsidian masonry, frost ice, light motes) |
| `src/scene.ts` | Three.js diorama renderer, dusk sky dome, shadows, animated prisms, beams, particles, camera framing |
| `src/audio.ts` | Procedural Web Audio zen chimes and tactile sound effects |
| `src/hud.ts` | Corner HUD, title/pause/clear/victory overlays, and responsive touch D-pad + swipe handler |
| `src/main.ts` | Bootstrap loop, keyboard wiring, `window.OWA.score` reporting, and `window.__GAME_DEBUG__` snapshot |
| `test/sim.test.ts` | Fast Node unit tests proving all 6 levels are solvable via BFS plus core rule assertions |
| `test/browser-smoke.mjs` | Muted Chrome CDP playability, WebGL GPU, OWA score, and 1280x720 screenshot smoke check |

## Extension Recipes for Agents

### 1. Authoring a New ASCII Puzzle Level
Open `src/levels.ts` and append an entry to `LEVEL_DEFINITIONS`. Use `.` for open chasm void, `#` for walls, `_` for stone floor, `P` for player start, `B` for crystal prism, `G` for goal plate, `I` for frosted ice, `S` for switch, and `D` for bridge:
```ts
{
  id: 'obsidian-courtyard',
  name: 'Obsidian Courtyard',
  hint: 'Slide the crystal across the ice channel.',
  par: 14,
  grid: [
    '.#######.',
    '.#P_BI_#.',
    '.#____G#.',
    '.#######.',
  ],
}
```
Run `npm test` to verify your level automatically through the BFS solver and inspect its exact optimal move count.

### 2. Adding a New Tile Mechanic (for example, Teleporters)
1. Add `'portal'` to `TileKind` in `src/levels.ts` and map a character (such as `'T'`) inside `parseLevel()`.
2. Handle the portal jump cleanly inside `stepMove()` in `src/sim.ts`, appending the destination tile to `playerPath` or `prismPath` so Three.js animates it automatically.
3. Add a mesh builder helper in `src/scene.ts` (following `createGoalPlate` / `createSwitchPad`) and add a unit test in `test/sim.test.ts`.

### 3. Restyling the Visual Theme
Switch themes immediately without touching TypeScript:
```bash
npm run settings -- --set theme=dawn-alabaster --set accentColor=#2ee89e
```
Available built-in themes in `src/config.ts`: `dusk-temple`, `dawn-alabaster`, and `midnight-jade`. Add new entries to `THEMES` in `src/config.ts` and register their names in `VALID_THEMES` inside `settings.mjs`.
