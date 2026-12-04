# Noesis — open engineering questions

Updated: 2026-12-04

[Current authorization](../development/CURRENT_TASK.md) · [Backlog](../planning/BACKLOG.md) · [Handoff](../development/HANDOFF.md)

The founder instructed on 2026-12-04: complete v0.1, then begin v0.2 **AI-powered Walkthrough**.

| Question | Current facts / required decision |
|---|---|
| Real provider, endpoint and key | Pending founder decision for v0.2. No local model runtime or API credentials exist on this machine; development subscriptions are not API access. Use a provider-independent interface with one adapter, bounded workspace context and explicit remote disclosure consent. |
| Copyright header authorship | Noesis-authored files currently carry the upstream Microsoft copyright header. Founder decision pending on authorship headers; keep upstream legal notices. |

Walkthrough-opened tabs staying open after Stop is a settled founder decision. v0.1 verification is limited to Void Linux X11, with no screen-reader test yet; see [testing](../development/TESTING.md) for all known limitations.
