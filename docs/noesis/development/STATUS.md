# Noesis — current state

Updated: 2026-12-04

- **v0.1 complete on `066441e` (orch/integration)**. P2-001/P2-002 complete for the Interactive Walkthrough Prototype.
- Verified on integrated revision `066441e` (2026-12-05): NW-01 + NW-04c fixtures + NW-02b engine head `995f09e` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness.
- Full client typecheck, contribution oxlint and fast transpile pass. Node unit tests: 100 passing; Electron renderer tests: 31 passing, 0 failing; fixture oracle: 22 passing; real-app e2e: 10/10 scenarios pass. See [testing](TESTING.md) for coverage and limits.
- Full compile: `gulp compile` finished with 0 errors (2.17 min). The Copilot extension compile (`pnpm -C extensions/copilot run compile`) passed. `pnpm run compile` itself is not usable here because a nested pnpm v11.8.0 is on PATH; the gulp entry point was run directly under Node 24.22.3.
- Founder instruction 2026-12-04: complete v0.1, then begin v0.2 **AI-powered Walkthrough**. [CURRENT_TASK](CURRENT_TASK.md) defines authorization, exclusions and the pending real provider/endpoint/key decision.
- Verified on Void Linux X11 only; no screen-reader test yet. [Handoff](HANDOFF.md) records known limitations and the demo.
