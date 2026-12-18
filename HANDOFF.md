# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b15`)
- **Last Completed Task:** Warnings, Sub-Bass Jet Audio & On-Axis Flap Polish — Removed pre-stall/stall and GPWS `PULL UP` HUD & audio warnings (`src/hud.ts`, `src/audio.ts`), deepened fighter-jet audio with low-octave sub-bass brown-noise rumble & `+5 dB` lowshelf roar, locked on-axis vertical wing flaps + nose-down forward flap thrust (`src/physics.ts`), fixed-wing rest/glide/boost aerodynamics, auto-leveling OFF by default (+ `H` toggle), cleared `+Z` launch corridor, and widened 4-footed dragon stance
- **Last Passing Commit:** Polish pass v26.12.17b15 on `main` (`npm run build` clean)
- **Next Task:** `None (MVP complete)`
- **Active Model:** Gemini 4 Neon
- **Local Run:** `npm install && npm run dev` (`vite` compiles TS live with HMR; `npm run build` -> `tsc --noEmit && vite build`)
- **Active Controls:** `W/S`+`A/D`+Mouse/L-Stick pitch/roll (`W`/Fwd+Flap = surge & climb), `Q/E`/R-Stick X yaw, `Space`/`RB`/`A` flap/hover, `Shift`/`RT`/`B` boost, `F`/`X` sweep, `Ctrl/X`/`LT`/`Y` flare, `C`/`LB` cam, `M`/`R3` mode, `G`/`L3` circuit, `T`/`D-Down` warp, `1/2/3`/`D-Left/Up/Right` kit, `[`/`]` & `H` slider payload (`0–500 kg`), `N` mute, `R`/`View` reset, `H`/`Menu` tuning & auto-level, `K` remap modal
- **Tuning Notes:** `src/constants.ts`: `WING_AREA_M2=16.5`, `CL_ZERO_AOA=0.54`, `CD_ZERO_AOA=0.0095`, Kit `0` (`V_stall` 60→81.2 kts @ 0–500 kg), Kit `1` (TWR 0.92, `V_stall` 65→88.0 kts), Kit `2` (TWR 1.75, `V_stall` 70→94.8 kts), `FLAP_LIFT_PULSE_N=22000`; zero external assets/secrets.
