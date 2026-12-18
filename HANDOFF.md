# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b3`)
- **Last Completed Task:** `1.2` — `src/types.ts`, `src/constants.ts`, `src/input.ts` (KB/Mouse/Gamepad + hotkeys), and illuminated starting skyscraper rooftop pad in `src/main.ts`
- **Last Passing Commit:** Task 1.2 commit on `main` (`npm run build` clean)
- **Next Task:** `2.1` (`docs/tasks/2.1.md`) — Core 60 Hz fixed-timestep quaternion rigid-body solver, CL/CD & AoA curves, 6-state machine
- **Active Model:** Gemini 4 Neon
- **Active Controls:** `W/S`+`A/D`+Mouse pitch/roll, `Q/E` yaw, `Space` flap/hover, `Shift` boost, `F` sweep, `Ctrl/X` flare, `C` cam, `M` mode, `G` circuit, `T` warp, `1/2/3` kit, `R` reset, `H` tuning, Gamepad/HOTAS
- **Known Tuning Notes / Blockers:** None. `FIXED_DT`, `MAX_FRAME_TIME`, `BOOSTER_KITS`, and `STARTING_PAD` now live in `src/constants.ts`.
