# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b16`)
- **Last Completed Task:** Body-Up Wing Lift, Rudder, High-G Turn & Canyon/Skins — Wing flaps apply force 100% perpendicular to pitch axis (`this.up`), responsive rudder yaw across 0–280 kts with weathercock override, energy-conserving 90-deg roll high-G turn carving (`src/physics.ts`), procedural cyber-skyscraper/helipad/canyon PBR skins (`src/textures.ts`), 270m expanded rock canyon & clear 10-ring circuit (`src/world.ts`), zero warnings, auto-level OFF by default
- **Last Passing Commit:** Polish pass v26.12.17b16 on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (`vite` compiles TS live with HMR; `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse/L-Stick pitch/roll, `Q/E`/R-Stick X yaw rudder, `Space`/`RB`/`A` flap/hover (`this.up`), `Shift`/`RT`/`B` boost, `F`/`X` sweep, `Ctrl/X`/`LT`/`Y` flare, `C`/`LB` cam, `M`/`R3` mode, `G`/`L3` circuit, `T`/`D-Down` warp, `1/2/3`/`D-Left/Up/Right` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `N` mute, `R`/`View` reset, `H`/`Menu` tuning & auto-level, `K` remap modal
- **Tuning Notes:** `src/constants.ts`: `WING_AREA_M2=16.5`, `CL_ZERO_AOA=0.54`, `CL_PEAK_MAX=2.10`, `MAX_YAW_RATE_RAD=95°/s`, Kit `0–2`, `FLAP_LIFT_PULSE_N=22000`; zero external assets/secrets.
