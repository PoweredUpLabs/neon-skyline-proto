# Handoff State — Neon Skyline Prototype
- **Release / Build Stamp:** `v0.1.0` (`v26.12.17b4`)
- **Last Completed Task:** `2.1` — 60 Hz fixed-timestep quaternion flight solver, CL/CD & AoA curves, barometric ceiling drop-off, SIM/ARCADE modes, and 6-state machine in `src/physics.ts` & `src/constants.ts`
- **Last Passing Commit:** Task 2.1 commit on `main` (`npm run build` clean)
- **Next Task:** `2.2` (`docs/tasks/2.2.md`) — Organic wing-flap + nose-vector saddle booster TWR rules (Kits `1`/`2`/`3`), `Ek`, Stamina/Heat, stall/hover recovery, Payload `V_stall` scaling, and `src/main.ts` wiring
- **Active Model:** Gemini 4 Neon / Orchestrator
- **Active Controls:** `W/S`+`A/D`+Mouse pitch/roll, `Q/E` yaw, `Space` flap/hover, `Shift` boost, `F` sweep, `Ctrl/X` flare, `C` cam, `M` mode, `G` circuit, `T` warp, `1/2/3` kit, `R` reset, `H` tuning, Gamepad/HOTAS
- **Known Tuning Notes / Blockers:** None. `FlightPhysics` (`step(dt, input, env)` & `getTelemetry()`) uses local `+Z` forward, `+Y` up, `-X` right (`forward x up`) with zero Euler gimbal lock; ready to wire into `src/main.ts` in Task 2.2.
