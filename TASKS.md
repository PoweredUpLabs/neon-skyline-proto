# Atomic Task Queue — Neon Skyline Prototype

| Done | ID | Scope | Allowed Files | Target Model | Exit Check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| [x] | 1.1 | Init Vite + TS + Three.js, `index.html`, minimal `src/main.ts` WebGL boot | `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & empty WebGL canvas boots |
| [x] | 1.2 | Create `src/types.ts`, `src/constants.ts`, `src/input.ts` (KB/mouse/gamepad + hotkeys) + rooftop placeholder pad | `src/types.ts`, `src/constants.ts`, `src/input.ts`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & hotkeys/rooftop pad initialize cleanly |
| [x] | 2.1 | Core 60 Hz fixed-timestep quaternion rigid-body solver, CL/CD & AoA curves, 6-state machine | `src/physics.ts`, `src/constants.ts` | Orchestrator / Neon | `npm run build` passes & 60 Hz quaternion solver + 6 states compile |
| [x] | 2.2 | Organic wing-flap + nose-vector saddle booster TWR rules (Kits `1`/`2`/`3`), `Ek`, Stamina/Heat, stall/hover recovery, Payload `V_stall` scaling | `src/physics.ts`, `src/main.ts` | Orchestrator / Neon | `npm run build` passes & Kits 1/2/3 TWR lift, stall/hover, Payload scaling wired |
| [x] | 3.1 | Articulated organic fantasy dragon + attachable harness/armor/pods (hidden Kit 0) & Chase/`C` Visor cameras | `src/dragonMesh.ts`, `src/camera.ts`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & dragon mesh, Kit 0 pod toggle, `C` camera work |
| [x] | 3.2 | 2D Canvas Scale-Bus Telemetry HUD (3D-projected FPV, pitch ladder, IAS/Alt tapes, dynamic `V_stall`, AoA, stall alerts, `H` panel + Payload slider) | `src/hud.ts`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & HUD tapes, FPV, alerts, and `H` slider render |
| [x] | 4.1 | Procedural Zones 1 & 2 (Neon Megalopolis + rooftop landing pads, Countryside + wind-shear) & collision/touchdown | `src/world.ts`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & Zones 1–2 geometry + rooftop landing checks work |
| [x] | 4.2 | Zones 3 & 4 (Rock Canyon + lit Cave Tunnels, Mountain Peak + thermal updrafts), `G` Canyon Run circuit & `T` Zone Warp | `src/world.ts`, `src/main.ts` | Gemini 4 Neon | `npm run build` passes & Zones 3–4, `G` circuit (heat vent), `T` warp work |
| [x] | 5.1 | Procedural Web Audio API synth (wind rush, wingbeats, booster roar, gate chime, stall alarms + mute toggle) | `src/audio.ts`, `src/main.ts` | Hydrogen | `npm run build` passes & Web Audio cues + mute toggle work |
| [ ] | 5.2 | Full MVP acceptance checklist verification, edge-case fixes, and final local run/tuning notes | `src/constants.ts`, `HANDOFF.md`, `TASKS.md` | Hydrogen / Neon | Full MVP checklist verified & `npm run build` clean |
