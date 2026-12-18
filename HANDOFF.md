# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b12`)
- **Last Completed Task:** Post-MVP Controls Upgrade — Clean Xbox defaults (`RB`/`A` flap/hover, `RT`/`B` boost, `LT`/`Y` flare, `X` sweep, `LB` cam, `R3` mode, `L3` circuit, D-Pad kits/warp, decoupled LT/RT yaw) + in-app `K` Keyboard vs Gamepad/Joystick Controls Remapper UI (`src/controlsUi.ts`) with `localStorage` persistence
- **Last Passing Commit:** Post-MVP Controls Remapper & Xbox RB flap commit on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (strict build gate: `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse/L-Stick pitch/roll, `Q/E`/R-Stick X yaw, `Space`/`RB`/`A` flap/hover, `Shift`/`RT`/`B` boost, `F`/`X` sweep, `Ctrl/X`/`LT`/`Y` flare, `C`/`LB` cam, `M`/`R3` mode, `G`/`L3` circuit, `T`/`D-Down` warp, `1/2/3`/`D-Left/Up/Right` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `N` mute, `R`/`View` reset, `H`/`Menu` tuning, `K` remap modal
- **Tuning Notes:** `src/constants.ts` baseline verified: Kit `0` (`V_stall` 60→81.2 kts @ 0–500 kg), Kit `1` (TWR 0.65, `V_stall` 65→88.0 kts), Kit `2` (TWR 1.25, `V_stall` 70→94.8 kts); zero external assets/secrets.
