# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b11`)
- **Last Completed Task:** `5.2` — Full MVP acceptance checklist verified across all 6 items (multi-biome flight & Chase/`C` Visor cams, rooftop takeoff/landing, dive-to-climb `Ek` + cooling, Stage 1/2 stall + `Space` Flap-to-Hover, Kit `0/1/2` TWR/nose-vector/hidden Kit `0` pods + `0–500 kg` `V_stall` scaling, `G` 10-gate 4-zone circuit + `M`/`T` hotkeys)
- **Last Passing Commit:** Task 5.2 final MVP commit on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Hydrogen / Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (strict build gate: `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse pitch/roll, `Q/E` yaw, `Space` flap/hover, `Shift` boost, `F` sweep, `Ctrl/X` flare, `C` Chase/Visor cam, `M` mode, `G` Canyon Run circuit, `T` Zone Warp, `N` audio mute, `1/2/3` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `R` reset, Gamepad/HOTAS
- **Tuning Notes:** `src/constants.ts` baseline verified: Kit `0` (`V_stall` 60→81.2 kts @ 0–500 kg), Kit `1` (TWR 0.65, `V_stall` 65→88.0 kts), Kit `2` (TWR 1.25, `V_stall` 70→94.8 kts); zero external assets/secrets.
