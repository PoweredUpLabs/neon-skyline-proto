# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b14`)
- **Last Completed Task:** Audio, Fixed-Wing & Silhouette Polish — True fixed-wing glider/boosted rest aerodynamics (`src/physics.ts`, `src/dragonMesh.ts`) with camber reflex, zero banked spiral-dive & weathercock tail stability, 4-layer broadband jet-engine roar (`src/audio.ts`), helicopter hold-flap vertical climb, stall warnings removed, auto-leveling OFF by default (+ `H` toggle), cleared `+Z` launch corridor, and widened 4-footed dragon stance
- **Last Passing Commit:** Polish pass v26.12.17b14 on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (`vite` compiles TS live with HMR; `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse/L-Stick pitch/roll (`W`/Fwd+Flap = surge & climb), `Q/E`/R-Stick X yaw, `Space`/`RB`/`A` flap/hover, `Shift`/`RT`/`B` boost, `F`/`X` sweep, `Ctrl/X`/`LT`/`Y` flare, `C`/`LB` cam, `M`/`R3` mode, `G`/`L3` circuit, `T`/`D-Down` warp, `1/2/3`/`D-Left/Up/Right` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `N` mute, `R`/`View` reset, `H`/`Menu` tuning & auto-level, `K` remap modal
- **Tuning Notes:** `src/constants.ts`: `WING_AREA_M2=16.5`, `CL_ZERO_AOA=0.54`, `CD_ZERO_AOA=0.0095`, Kit `0` (`V_stall` 60→81.2 kts @ 0–500 kg), Kit `1` (TWR 0.92, `V_stall` 65→88.0 kts), Kit `2` (TWR 1.75, `V_stall` 70→94.8 kts), `FLAP_LIFT_PULSE_N=22000`; zero external assets/secrets.
