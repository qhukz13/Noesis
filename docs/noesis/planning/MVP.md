# Noesis — practical personal MVP

Status: Engineering plan under accepted personal-project direction · Updated: 2026-11-29

[Requirements](../product/PRODUCT_SPEC.md) · [Roadmap](ROADMAP.md)

The founder opens a real project, asks about a function or feature, and follows an interactive explanation through source without losing their place. The editor remains usable for ordinary editing. No customer cohort, market-validation score, paid pilot or investment approval is required.

## Practical acceptance

| ID | Requirement | Evidence |
|---|---|---|
| ENG-001 | Existing host builds and opens on the founder's machine using the checked-out toolchain. | Recorded commands, versions, launch evidence and limitations. |
| ENG-002 | A local fixture walkthrough reveals real files/ranges, shows explanation, and supports previous/next, pause/resume and stop. | Focused engine/host checks and manual playback. |
| ENG-003 | Follow-up questions preserve a return point; stopping clears owned UI and safely restores context. | Cross-file branch/return and dirty-buffer checks. |
| ENG-004 | Missing, stale or ambiguous references fail visibly rather than highlighting incorrect code. | Rename/edit/delete/ambiguous-reference fixtures. |
| ENG-005 | Source stays local unless deliberately configured for a provider; explanation tools cannot edit files, stage Git changes or execute arbitrary commands. | Capability, disclosure, injection and secret-handling checks. |
| ENG-006 | Sessions can be saved locally, reopened and deleted; errors and cancellation do not take control from the user. | Restart/recovery/cancel checks; no late navigation. |
| ENG-007 | Useful source-linked diagrams are added on the same validated reference/navigation model. | Small graph, node-to-source navigation and text alternative; safe rendering. |
| ENG-008 | The founder can use core flows on actual repositories without disruptive lag or focus stealing. | Daily-use notes and targeted repair of observed friction; measure performance when needed. |

Build incrementally: deterministic playback first, bounded model integration and retrieval next, then daily-use refinement and diagrams. A first usable walkthrough milestone does not wait for diagrams, but diagrams are a priority next capability, not contingent on a commercial test. Live coding-agent change explanations follow stable snapshots and change observation.

The architecture is language-agnostic. Test plain-text/file-range navigation and more than one source language when available; semantic features depend on language providers and must expose fallback limits. Start on the founder's current Linux x64 machine; additional platforms follow practical need. There is no arbitrary repository-size or hardware gate; enforce bounded reads and report limits honestly.

Keep scope modest: no autonomous source-editing agent, cloud/team administration, billing or full-repository exhaustive analysis. Provider/framework choices are routine engineering decisions within future authorized integration work, subject to privacy and local capability limits. Do not claim correctness from fluent explanations or successful navigation.
