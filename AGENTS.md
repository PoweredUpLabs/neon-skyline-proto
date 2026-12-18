# Project Agent Instructions — Neon Skyline Prototype

## Stack & Repo Config
- **Default Branch:** `main`
- **Stack:** TypeScript + Three.js (WebGL2) + Vite + 2D Canvas HUD + Web Audio API
- **Build / Verify Gate:** `npm run build` (strict TypeScript, zero errors)
- **Versioning:** SemVer (`v0.1.0`) + Date-Batch build stamps (`vYY.MM.DDbX`)

## Context Budget (Low-Prefill Rule)
- Read ONLY `AGENTS.md`, `HANDOFF.md`, `TASKS.md`, the single active `docs/tasks/X.Y.md` brief, and its `Allowed Files`.
- Do NOT read `SPEC.md` or completed task briefs unless a brief flags a missing formula.

## Execution Loop
1. Run `git status` first; finish or cleanly reset any interrupted dirty diff before starting new work.
2. Execute **at most ONE** unchecked `[ ]` sub-task from `TASKS.md` per run within its `Allowed Files`.
3. Verify its Exit Check via `npm run build` with zero errors.
4. Commit & push to `main`, mark `[x]` in `TASKS.md`, update `HANDOFF.md` (`<= 15` lines), and STOP.

## Project-Specific Invariants (Non-Negotiable)
- **100% Organic Dragon:** Fantasy dragon with zero bionic/biomechanical body parts; armor, harness, and twin saddle booster pods are external attachments (hidden on Kit `1` / Tier 0 Pure Organic).
- **Booster Kit Tiers & Payload:** Single dragon baseline with `1` Pure Organic (`TWR 0.0`), `2` Stock Boosters (`TWR ~0.65`), `3` Overclocked (`TWR ~1.25`), plus Payload Mass slider (`0–500 kg`) scaling `V_stall`.
- **Nose-Vector Lift Rule:** Boosters push strictly along the forward nose vector (`+/- 15°` gimbal trim); no vertical jet lift unless pitched nose-up with `TWR > 1.0`.
- **Physics & World:** Fixed `60 Hz` (`dt = 1/60`) quaternion solver (no Euler gimbal lock) across 4 connected biomes (Neon Megalopolis → Countryside → Rock Canyon & Caves → Mountain Peak).
- **Zero External Assets / Secrets:** Procedural 3D geometry & Web Audio only; never commit secrets or keys.
