# Noesis — current task

Updated: 2026-12-04 · **v0.1 complete on INTEGRATED_REVISION_TBD**

## Authorization

The founder instructed on 2026-12-04: complete v0.1, then begin v0.2 **AI-powered Walkthrough**. The verified v0.1 results are in [TESTING](TESTING.md) and [V01_PLAN](V01_PLAN.md); the integrated revision is pending.

Full compile: INTEGRATED_FULL_COMPILE_TBD

The next authorized milestone is v0.2, mapped to P3-001/P3-002 in the [backlog](../planning/BACKLOG.md). This NW-06 task changes documentation only; the orchestrator handles commits. No push, merge to `main` or product rebranding is authorized.

## v0.2 scope

- Model-generated walkthrough plans from bounded workspace context.
- Provider-independent interface and one provider adapter.
- Strict validation and trusted reference resolution; plans remain untrusted JSON.
- Explicit consent for remote source disclosure.
- Read-only explanation agent.
- Keep deterministic fixture playback.

## Out of scope

Vector indexing, embeddings, diagrams, live agent explanations, cloud accounts, collaboration and autonomous editing.

## Pending founder decision

Choose the real provider, endpoint and key. No local model runtime or API credentials exist on this machine; development subscriptions are not API access. Record the choice and explicit remote disclosure consent before sending workspace context. See [open questions](../notes/OPEN_QUESTIONS.md).
