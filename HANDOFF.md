# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b13`)
- **Last Completed Task:** Post-MVP Flight & Quadruped Upgrade — High-elevation single/sustained flap lift (`+71.7 ft` / `4.7 s` glide), directional joystick-forward flap thrust, Kit 1/2 `0.92`/`1.75` TWR booster throttle, sculpted 4-footed quadruped dragon mesh, plus `K` Keyboard/Gamepad remapper (`RB` flap)
- **Last Passing Commit:** Flight elevation, directional flap vectoring, booster throttle & 4-footed dragon commit on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (strict build gate: `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse/L-Stick pitch/roll (`W`/Fwd+Flap = climb & surge), `Q/E`/R-Stick X yaw, `Space`/`RB`/`A` flap/hover, `Shift`/`RT`/`B` boost, `F`/`X` sweep, `Ctrl/X`/`LT`/`Y` flare, `C`/`LB` cam, `M`/`R3` mode, `G`/`L3` circuit, `T`/`D-Down` warp, `1/2/3`/`D-Left/Up/Right` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `N` mute, `R`/`View` reset, `H`/`Menu` tuning, `K` remap modal
- **Tuning Notes:** `src/constants.ts`: Kit `0` (`V_stall` 60→81.2 kts @ 0–500 kg), Kit `1` (TWR 0.92, `V_stall` 65→88.0 kts), Kit `2` (TWR 1.75, `V_stall` 70→94.8 kts), soaring polar (`WING_AREA_M2=12.5`, `FLAP_LIFT_PULSE_N=18500`); zero external assets/secrets.
