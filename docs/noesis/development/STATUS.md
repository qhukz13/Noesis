# Noesis — current state

Updated: 2026-12-05 · **v0.2 checkpoint `noesis-v0.2` at `ad941fc45ec` (`ad941fc`, orch/integration)**

v0.1 Interactive Walkthrough Prototype is checkpointed as `noesis-v0.1`; v0.2 Explain with Noesis is checkpointed as `noesis-v0.2`. Both are integration checkpoints, not stable releases.

The orchestrator verified exact revision `ad941fc45ec` on 2026-12-05: `gulp compile` 0 errors; typecheck, oxlint and transpile passed; 239 Node and 109 Electron unit tests passed; Explain real-app e2e 5/5 and walkthrough real-app e2e 10/10 passed. Explain covered selection → question/depth → preview → three highlighted steps across two files, malformed/all-invalid response errors, a byte-identical workspace and no consent prompt for the local fixture.

Only the deterministic fixture provider has been exercised. **Real-model integration is unverified; no real AI-generated explanation has been produced.** The OpenAI-compatible adapter is untested against a real endpoint.

**v0.2.1 Native AI & Extension Integration is in progress:** native language model bridge (NA-01), Agent Host investigation (NA-04), model picker UI and extension smoke tests. [CURRENT_TASK](CURRENT_TASK.md) defines authorization and security constraints.

Manual VSIX installation exists; no gallery is configured, Open VSX is unconfigured/untested, and extension smoke tests are pending. Verification is limited to Void Linux X11; no screen-reader test yet.

See [TESTING](TESTING.md), [HANDOFF](HANDOFF.md) and [release workflow](RELEASING.md).
