# Noesis — Component contracts

Status: Proposed · Updated: 2026-11-29

[UI specification](UI_SPEC.md) · [Requirements](../product/PRODUCT_SPEC.md)

| Component | Inputs | Outputs / behavior | Error and accessibility contract |
|---|---|---|---|
| Explain launcher | Selection/symbol/question, workspace identity | Scope/depth request; no source transmission itself | Missing selection still permits a question; labeled input. |
| Scope/consent preview | Evidence candidates, endpoint, exclusions | Grant or cancel, bounded scope | Missing consent disables generation; source list keyboard accessible. |
| Plan outline | Validated steps/gaps, current/completed IDs | Select/start/revisit | State text, not color alone; invalid steps cannot play. |
| Focus decoration | Validated live range, session owner | Gutter/background and optional dimming | Clear on dispose/stop; do not obscure diagnostics or selection. |
| Anchored explanation | Claim text/basis and SourceRefs | Expand, evidence, ask, return | Sanitized text; overflow uses scroll/reading pane, not source occlusion. |
| Step control bar | Session state and position | Previous/next/pause/stop | Disabled reasons and descriptive labels; keyboard equivalents. |
| Evidence inspector | Snapshot refs and validation status | Reveal exact source or historical view | “Source located” distinct from “claim checked”; stale label. |
| Follow-up composer | Parent step and question scope | Answer/branch request | No prompt-history dump; failure preserves parent and typed question. |
| Session library | Local metadata and freshness | Reopen/delete; future explicit export | No automatic upload; deletion confirmation only when needed for user data. |
| Accessible reading view | Ordered source/explanation content | Same actions as visual view | Preserves focus and live-region discipline. |
| Diagram panel (later) | Validated typed graph and evidence | Navigate source node, text list | Reject unsupported directives; graph-size limit and no external fetches. |

Native components own UI only. Agent coordinator cannot call component constructors or inject markup. The engine owns navigation/session state; components derive their display from it. Lifecycle cleanup must remove listeners, decorations and navigation leases. Automated checks should verify behavior and cleanup, not screenshot every cosmetic variant.
