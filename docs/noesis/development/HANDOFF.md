# Noesis — project handoff

Status: Documentation migration complete; implementation not authorized · Updated: 2026-11-29

[Noesis overview](../../../NOESIS.md) · [Documentation index](../README.md) · [Agent rules](../../../AGENTS.md) · [Migration audit](MIGRATION.md)

## Executive summary

Noesis is the founder's standalone Microsoft Code - OSS fork, focused on human code comprehension rather than code generation: **AI writes code. Humans should still understand it.** The intended explanation agent guides a developer through real files and source ranges, explains relationships, supports questions and preserves the user's place. The editor is the presentation surface, rather than merely hosting a chat sidebar.

The foundation includes actual public-source research, 42 dated source-register entries, product requirements, audience comparison, UX flows, preliminary architecture/interfaces, security analysis, a gated ten-phase roadmap and a prioritized backlog. These are research and design artifacts, not implemented features. The current migration names the project Noesis and integrates that foundation with the existing fork; it does not approve the proposed MVP or authorize coding.

## Repository and current state

Local repository: `/home/qhukz/Projects/Noesis`. Verified origin fetch/push URL: `https://github.com/qhukz13/Noesis`. Observed HEAD: `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496`. The checkout was clean before migration. No remote or revision was changed. The founder created the fork; this task did not clone another one.

All 45 original foundation documents have migration destinations. Project categories now live under `docs/noesis/`; root NOESIS.md is the project overview. Root README.md and AGENTS.md retain their original upstream text beneath labeled Noesis entry points. CLAUDE.md reuses AGENTS.md. Root HANDOFF.md is a pointer to this canonical handoff, avoiding competing state documents. The original foundation remains unchanged at `/home/qhukz/Projects/code-comprehension-foundation` and is not required to navigate the migrated docs.

Existing upstream source is present. No Noesis feature code, model integration, dependency installation, build, commit, push or source modification was performed. Markdown interface examples are preliminary contracts only. Phase 0 documentation is complete; demand validation and the investment decision remain open. Phase 1 build and compatibility validation has not begun.

## Market research verdict

**Narrow and validate before committing to a broad editor business.** Code comprehension, onboarding and review are real engineering problems, but the evidence does not establish willingness to pay for Noesis or switch editors.

The 2025 Stack Overflow survey reports frustration with almost-right AI output; the 2026 survey shows strong interest in source attribution. Anthropic's small randomized study raises concerns about short-term skill acquisition when developers delegate work. A separate 2026 assertion-assessment preprint found that poor explanations could increase confidence while harming accuracy. These are reasons to measure understanding and false beliefs, not proof that Noesis solves the problem. Historical CodeTour research supports evaluating guided source navigation, but human-authored tours are not equivalent to generated tours. METR's later methodological update cautions against treating its early-2025 productivity slowdown as a universal current result.

See [market synthesis](../research/MARKET_RESEARCH.md) and [source register](../research/SOURCES.md), especially S01–S11 and S31. Survey attitudes, community anecdotes and vendor claims are distinguished from causal evidence and purchase behavior. No TAM/SAM/SOM, customer count or paid demand was invented.

## Key competitors and differentiation

| Alternative | Why it matters to Noesis |
|---|---|
| AI Code Walkthrough | Agent-authored JSON played through native source comments, navigation and optional diffs. Very close low-switching-cost alternative. |
| Adaptive | Stepwise highlighted explanations, adjustable depth, side tracks, history and diagrams using an existing agent CLI. |
| VibeTour | Agent-authored source-linked lessons, inline explanations, progress and validation inside VS Code. |
| Intraview | AI-authored team tours, feedback, visual editing and advertised drift detection. |
| MCP Walkthrough | Agent-controlled file opening, highlights, explanation bubbles and narrated navigation through a companion extension. |
| CodeTour / Tour de Code AI | Established tour playback and an AI-generation derivative; important baselines and format references. |
| Cursor Origin Code Tours / Sourcegraph Diff Tour | Incumbents already offer guided PR/diff explanations, undermining novelty and simple feature-based defensibility. |
| CodeRabbit, Copilot, DeepWiki and ordinary editor tools | Review automation, source-linked chat, repository documentation, search, tests and colleagues already address parts of the job. |

[COMPETITORS.md](../research/COMPETITORS.md) records source URLs, audience, functionality, UX, observed commercial terms, license uncertainty, adoption indicators and limitations. These tools were researched, not installed or benchmarked in this work.

Highlighting, branching, diagrams, agent control and stale-tour detection are not novel differentiators. Noesis's proposed advantage is a reliable and controllable source-based explanation workflow that demonstrably improves comprehension. This is an unvalidated hypothesis, not an established moat. It must outperform ordinary chat and be meaningfully preferable to the best suitable existing tour tool. A fork adds migration, extension and maintenance costs; there is no demonstrated switching case yet.

## Recommended MVP scope

Initial audience hypothesis: professional developers who use coding agents and must maintain unfamiliar TypeScript/JavaScript features. Primary job: trace entry points, state, dependencies and failure paths well enough to explain behavior and identify the right maintenance location.

Include a bounded feature/function question, scope/depth selection, plan preview, real source highlights with anchored explanations, previous/next, pause/resume, follow-up branch/return, stale-reference handling, local session replay/deletion, explicit source-disclosure consent and keyboard/screen-reader access. The explanation agent remains read-only; normal user editing is allowed and invalidates affected explanation state.

Proposed initial envelope: Linux x64, local single-root TS/JS workspace. This reflects feasibility, not validated market preference. Defer full Git/PR review, diagrams, live external-agent integrations, voice, long-term learner profiles, cloud/team accounts and export/sharing. Do not broaden scope merely because those modes appear in the founder's concept.

[MVP.md](../planning/MVP.md) owns numerical acceptance gates. The proposed trial compares comprehension scores and critical false beliefs against chat and a strong tour baseline, rather than relying on satisfaction. EXP-001 tests recent concrete pain; EXP-002 uses blinded scoring and matched tasks; EXP-003 tests switching and voluntary return; EXP-004 tests real paid offers and costs; EXP-005 tests reliability and explanation harm. Thresholds are proposed decision criteria, not achieved results. No interviews, trial sessions or payments have occurred.

## Proposed technical architecture

Separate model planning from deterministic execution. The model proposes a plan; validated engine state controls navigation and presentation. A fluent model response cannot execute arbitrary editor commands.

- **Native workbench contribution:** source highlights, anchored explanations, accessible reading view, keyboard controls, navigation ownership and safe restoration. Keep upstream changes isolated.
- **Independent walkthrough engine:** plan/step/source-anchor validation, session transitions, branching, freshness checks, local persistence and recovery. Build deterministic fixture playback before model integration.
- **Workspace adapter and retrieval worker:** bounded read/search/symbol/definition access with snapshot provenance and incremental invalidation. Begin with lexical and available language-service retrieval; do not assume a universal runtime dependency graph.
- **Agent coordinator and provider adapters:** scoped context, tool allowlist, budgets, validation/repair, streaming, cancellation and error recovery. No provider or orchestration framework selected; BYOK/local endpoints remain evaluated options.
- **Security boundary:** enforce permissions outside the model; source and docs are untrusted data. No shell, source writes, staging or arbitrary network tools. Remote source transmission requires explicit endpoint/scope consent. Store credentials separately and sanitize rendered content.

Anchors bind to file/root identity, source hash, range and optional symbol context. Source changes invalidate claims; ambiguous relocation must not silently select a new location. Request epochs reject late responses after pause/stop. Preserve dirty tabs and user navigation during restoration. A valid reference is not proof that the explanation's claim is true.

The architecture now follows upstream cancellation guidance: use CancellationToken/CancellationTokenSource internally, adapting AbortSignal at native/third-party boundaries. No production schema or implementation is present. See [overview](../architecture/OVERVIEW.md), [agent system](../architecture/AGENT_SYSTEM.md), [engine](../architecture/WALKTHROUGH_ENGINE.md), [fork constraints](../architecture/VSCODE_FORK.md) and [security](../architecture/SECURITY.md).

## Major risks and unresolved questions

1. **Demand and switching:** users may prefer their existing editor plus an extension. Paid repeat use is unknown.
2. **Explanation harm:** confident but incorrect claims can create false understanding; evaluate accuracy and calibration, not just resolved references.
3. **Freshness and coverage:** dynamic behavior, dirty buffers, cross-file dependencies and missing language providers make complete explanations difficult.
4. **Privacy and injection:** read-only tools can still leak code/secrets; malicious comments, imported plans and provider responses require enforced boundaries.
5. **Fork economics:** updates, native builds, security fixes, signing, accessibility and support are ongoing costs. Microsoft Marketplace and extension licensing cannot be assumed available to forks.
6. **Competition:** direct tools and incumbents already cover much of the concept; stronger models may further reduce differentiation.
7. **Research limits:** public-source review is not a hands-on benchmark. Some pricing pages were dynamic or anomalous; CodeSee retrieval failed, one upstream file read was rate-limited, and a large API reference timed out. No build or comprehensive source audit was performed. Migration does not refresh dated market observations.

The canonical [open-question queue](../notes/OPEN_QUESTIONS.md) includes alternatives, recommendations, owners and blocking scope. Existing Microsoft license/copyright and third-party notices are preserved; that is not a completed legal clearance for a new distribution.

## Decisions requiring founder approval

Accepted: standalone Code - OSS fork (ADR-001), project name Noesis and this documentation migration (ADR-004).

Still Proposed: component boundaries (ADR-002); narrow audience/MVP (ADR-003); validation gates and budget; Linux/TS/JS pilot limits; provider/endpoint, source-retention terms and spend cap; commercial model and product license; visual/release branding and supported distribution platforms. The chosen name does not authorize changing product.json, logos or executable identifiers. Any change to the fork direction requires founder reconsideration, not an agent's unilateral pivot.

## Documentation navigation guide

| Need | Canonical entry |
|---|---|
| New coding agent | [Root AGENTS.md](../../../AGENTS.md), [Noesis rules](../AGENTS.md), [upstream Copilot guidance](../../../.github/copilot-instructions.md) |
| Overall product | [NOESIS.md](../../../NOESIS.md), [vision](../product/VISION.md), [requirements](../product/PRODUCT_SPEC.md) |
| Evidence and competition | [Market research](../research/MARKET_RESEARCH.md), [competitors](../research/COMPETITORS.md), [sources](../research/SOURCES.md) |
| Scope and experiments | [MVP](../planning/MVP.md), [validation](../research/VALIDATION.md) |
| Architecture and UX | [Architecture](../architecture/OVERVIEW.md), [UI specification](../design/UI_SPEC.md), [user flows](../product/USER_FLOWS.md) |
| Sequence and work selection | [Roadmap](../planning/ROADMAP.md), [ten phases](../planning/phases/README.md), [backlog](../planning/BACKLOG.md) |
| Authority and uncertainty | [Decisions](../decisions/README.md), [open questions](../notes/OPEN_QUESTIONS.md) |
| Current state and verification | [STATUS](STATUS.md), [CURRENT_TASK](CURRENT_TASK.md), [TESTING](TESTING.md), [migration audit](MIGRATION.md) |

The [full index](../README.md) assigns single-source-of-truth ownership. The original [foundation brief](../research/FOUNDATION_BRIEF.md) is preserved verbatim; its unnamed-product constraint is historical and superseded by the explicit Noesis naming request. Do not rely on conversation context or the external original directory to determine current scope.

## Recommended next development phase

First resolve the Phase 0 investment gate: review research and authorize incident interviews and hands-on competitor comparison. Then, if the founder accepts or explicitly revises the proposed gate and authorizes implementation, proceed to **Phase 1: validate the existing Noesis fork's development baseline and essential-extension compatibility**. Do not jump directly to model integration.

Subsequent proposed order: Phase 2 deterministic playback; Phase 3 bounded provider integration with minimal retrieval; Phase 4 deeper retrieval/freshness; Phase 5 complete accessible pilot and comparative validation. Review, diagrams and live integrations are optional later investments, not mandatory initial launch requirements. Phase 9 governs broader public-release readiness.

## Exact next task for the implementation agent

**P1-001: Verify and pin the existing Noesis checkout as a reproducible Linux x64 Code - OSS development baseline, then build and launch the unmodified host. Not authorized by this migration task.**

After a new implementation instruction and the applicable founder decisions: read root/scoped instructions; inspect Git status and preserve these uncommitted docs; reverify origin; evaluate the recorded HEAD as the baseline candidate without silently changing revision; read toolchain/lockfile/build prerequisites at that revision; install only required dependencies under that authorization; build and smoke-test the host without Noesis feature patches. Record exact revision, commands, OS/hardware, duration, failures and launch evidence. Do not create another fork or modify branding. No commits/pushes unless separately authorized.

Acceptance: reproducible baseline build/launch with pinned toolchain/revision and meaningful smoke evidence; upstream source/legal notices and existing user work preserved; no walkthrough/model implementation. Record compatibility/licensing questions for P1-002, and update affected docs and handoff. Full task criteria are in [CURRENT_TASK.md](CURRENT_TASK.md) and [Phase 1](../planning/phases/01-FORK-BASELINE.md).

## Documentation publication authorization

After migration verification, the founder explicitly authorized saving and pushing these documents as a separate commit (FND-012). This authorizes publication of the documentation only, not implementation. The migration audit records the pre-commit verification state; use Git history for the resulting commit identity.

## Migration audit and stop condition

The detailed [migration audit](MIGRATION.md) records file mapping, preservation, link/reference checks, state/authority consistency and remaining research limitations. The original documentation is retained. No application tests or builds are appropriate to this documentation-only change, and none were run. This task ends after migration and audit; no further development action is authorized.
