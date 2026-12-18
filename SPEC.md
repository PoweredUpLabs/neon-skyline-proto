# Neon Skyline — 3D Web Flight Simulator Prototype (MVP Spec)
- **Goal:** Build a playable, self-contained 3D web flight simulator prototype (*Star Wars: Starfighter* / *Ace Combat* feel) piloting a 100% organic D&D-style fantasy dragon fitted with external cybertech armor, harness, and upgradeable saddle booster kits across a neon skyscraper megalopolis and surrounding biomes.
- **Target Platforms:** Web browser (Desktop WebGL2; Keyboard + Mouse, Keyboard-only, and Gamepad/HOTAS).
- **Stack & Build Gate:** TypeScript + Three.js (WebGL2) + Vite + 2D HTML5 Canvas HUD + procedural Web Audio API (`npm run build`).

## MVP Features
1. **Seamless 4-Biome 3D World (`4 km x 4 km`, `0–3,000 ft`):** Neon Megalopolis with rooftop landing pads → Countryside/Outskirts with wind-shear → Natural Rock Canyon & lit Cave Tunnels → Towering Mountain Peak (`2,200–2,600 ft`) with thermal updrafts, continuous Canyon Run checkpoint circuit (`G`), and Zone Warp (`T`).
2. **Dual 3D Cameras:** Speed-reactive Third-Person Chase Camera (default, `68°–88°` FOV, bank lag) with `C` toggle to First-Person Saddle/Visor Cockpit View.
3. **Quaternion 3D Flight Physics & Hybrid Propulsion:** Fixed `60 Hz` solver, 6-state machine (`Grounded`, `FlappingAscent`, `ExtendedWingGlide`, `AfterburnerBoost`, `Stalled`, `PostStallHover`), organic wing flapping + nose-oriented saddle boosters, dive-to-climb Kinetic Energy (`Ek`), Stamina/Heat economy, multi-stage stall warnings, and Flap-to-Hover / Falling Leaf recovery.
4. **Saddle Booster Tiers, Payload & Flight Modes:** Quick-switch `1/2/3` Booster Kits (Pure Organic TWR `0.0`, Stock TWR `~0.65`, Overclocked TWR `~1.25`), live Payload Mass slider (`0–500 kg`) scaling `V_stall`, and `M` toggle between Flight Simulator (default) and Arcade-Assist modes.
5. **Diegetic Scale-Bus Telemetry HUD & Procedural Audio:** 3D-projected pitch ladder & Flight Path Vector, AoA indexer, scrolling IAS/Altimeter/VSI tapes, GPWS/stall warnings, resource bars, tuning panel (`H`), and Web Audio wind/wingbeat/jet/alarm synth.

## Data & Connectors
- Storage: Client-side only (zero backend required; optional `localStorage` for best Canyon Run lap times / preferences).
- Integrations: None (zero external asset packs or backend APIs; procedural 3D geometry and Web Audio API).

## Non-Negotiable Invariants
- 100% organic fantasy dragon (zero bionic/biomechanical body parts); external attachable armor/harness/booster pods hidden on Kit 1 (Tier 0 Pure Organic).
- Fixed `dt = 1 / 60` s quaternion rigid-body physics (zero Euler gimbal lock), decoupled from `requestAnimationFrame` rendering.
- Boosters push strictly along the dragon's forward nose vector (`+/- 15°` gimbal trim); no vertical jet lift unless pitched nose-up with `TWR > 1.0`.
- `V_stall` scales dynamically with gross mass (`BaseMass + PayloadMass`).
- Zero external high-poly asset downloads; compiles and runs cleanly out of the box at 60 FPS.

## Non-Goals (v1)
- Multiplayer networking, weapons/combat/breath attacks, AI enemies, progression/hangars, and external high-poly 3D asset packs.
