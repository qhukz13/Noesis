# Noesis — engineering handoff

Updated: 2026-12-04 · **v0.1 complete on `066441e` (orch/integration)**

The founder authorized completion of v0.1 followed by v0.2 **AI-powered Walkthrough** on 2026-12-04. [CURRENT_TASK](CURRENT_TASK.md) is the scope authority. Next: P3-001/P3-002, bounded model-generated plans, a provider-independent interface with one adapter, strict validation and trusted reference resolution, explicit remote disclosure consent and a read-only explanation agent; retain deterministic fixture playback. Real provider/endpoint/key choice is pending: this machine has no local model runtime or API credentials, and development subscriptions are not API access.

## Verified result

Verified on integrated revision `066441e` (2026-12-05): NW-01 + NW-04c fixtures + NW-02b engine head `995f09e` + NW-03 UI head `6058ee3` + NW-05/05b/05c harness. Full client typecheck, contribution oxlint and fast transpile pass; Node tests 100 passing, renderer tests 31 passing, 0 failing, fixture oracle 22 passing, real-app e2e 10/10 scenarios pass. [TESTING](TESTING.md) records coverage and exact commands; [BUILD](BUILD.md#walkthrough-prototype) records launch commands.

Full compile: `gulp compile` finished with 0 errors (2.17 min). The Copilot extension compile (`pnpm -C extensions/copilot run compile`) passed. `pnpm run compile` itself is not usable here because a nested pnpm v11.8.0 is on PATH; the gulp entry point was run directly under Node 24.22.3.

Real-app testing found and fixed preview-tab replacement (now pinned opening), decorations left on previous models when an editor group switches tabs (now bound to the owning model), async races (generation/epoch for load, verify, open, restore), UTF-8 byte-accurate size limits, and user navigation cancellation of pending movement while paused. NW-02b final head `995f09e` ensures user keyboard/mouse selection pauses playback even when no editor was open at Start.

## Demo

Command Palette -> "Noesis: Open Walkthrough" -> order-flow.walkthrough.json -> Start -> Next/Previous with the buttons under the highlighted code -> Pause/Resume -> click elsewhere in the code (pauses) -> Stop (restores the editor that was active at Start).

Stale demo: open stale.walkthrough.json and go to step 2; or edit a cited file while playing, undo, press "Re-check Source". Invalid demo: open any invalid-*.walkthrough.json -> notification with the issue code.

## Known limitations

- No branches/follow-ups, persistence, diagrams or model generation in v0.1.
- Walkthrough-opened tabs stay open after Stop (founder decision).
- Highlight removal can lag ~0.65 s in unfocused/automated windows (paint latency; e2e waits up to 2 s).
- Emoji glyph missing in the system font, rendering as a box.
- Verified on Void Linux X11 only; no screen-reader test yet.
- Plans are untrusted JSON validated strictly.
- Noesis-authored files currently carry the upstream Microsoft copyright header; authorship is an open question for the founder. Keep upstream legal notices.

See [open questions](../notes/OPEN_QUESTIONS.md) for provider choice and copyright authorship.

## Worker/task log

NW-00b docs sync: codex-ui. NW-01 contract: claude-core. NW-04/04c fixtures: codex-ui (Antigravity was out of quota). NW-02 engine: claude-core; NW-02b completion: codex-ui after claude-core hit its usage limit. NW-03 UI: codex-ui. NW-05 harness: claude-core; NW-05b fixes: antigravity-infra via Claude Sonnet 5.5 High; NW-05c: codex-ui. Reviews: codex-ui, claude-core, antigravity-infra.
