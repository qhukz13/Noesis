# Noesis — Market research and recommendation

> Historical/reference material: preserved from the original commercial framing. ADR-005 supersedes its development/investment gates. Interviews, monetization experiments and market validation are optional and do not block Noesis development. The primary criterion is usefulness as the founder’s daily editor.

Status: Draft research synthesis · Research cutoff/access date: 2026-11-29

[Documentation index](../README.md) · [Source register](SOURCES.md) · [Competitors](COMPETITORS.md)

## Verdict

**Proceed only with a narrow validation program; do not commit to a broad AI editor business yet.** Code comprehension, onboarding and review are established problems. The founder’s interaction idea is also already represented by several small extensions and major vendors. No evidence collected establishes demand for another standalone editor, paid retention, or superiority over an existing agent plus a tour player.

Recommend professional developers who use coding agents but must maintain unfamiliar TypeScript/JavaScript application code. Start with a bounded feature walkthrough before a maintenance task. This is a recruitment and feasibility recommendation, not a demonstrated segment win. Review of generated changes is the strongest adjacent recurring workflow, but has heavier provenance requirements and direct incumbent competition.

## Research method and workspace findings

The research plan was: inspect local projects; test the problem with surveys and experiments; search exact interaction competitors; inspect pricing and distribution; examine Code - OSS boundaries; derive a small MVP and falsifiable experiments. Searches included “AI code walkthrough VS Code extension highlight”, “agent walkthrough editor explanation”, code-tour GitHub projects, Reddit review discussions, HN CodeTour, and primary VS Code documentation. Followed repository and vendor links; negative findings are retained.

At the original foundation inspection, the workspace contained unrelated projects. QZeditor is a C terminal editor; qzeditor-tutorial is its tutorial generator. At that inspection, no Code - OSS checkout was identified in the inspected root or the bounded product.json search (which excluded dependencies and generated tutorial steps). Created a separate descriptive namespace; did not exhaustively inspect every sibling’s source or claim none could contain copied VS Code code.

Migration update: the founder later created Noesis. The local repository and matching origin were verified for documentation migration; this does not change the dated market findings or establish a working product.

Evidence classes: **F** = observed fact from a source, **V** = vendor/self-report, **H** = hypothesis, **R** = recommendation. Product claims were not independently exercised. Source dates, failures and limits live in SOURCES.md.

## Problem evidence and counterevidence

| Finding | Evidence and limits | Product implication |
|---|---|---|
| Comprehension predates AI | F: Xia et al.’s professional field study examines substantial comprehension work; it is not a 2026 market-size estimate [S01]. | Solve locating behavior and relationships, not an “AI-only” problem. |
| AI output remains hard to trust | F: 2025 Stack Overflow survey reports 66% frustrated by almost-right solutions and 45% by time-consuming debugging [S02]. Self-selected survey; neither number measures editor-switch demand. | Show exact evidence and unknowns. |
| Attribution matters | F: 2026 survey’s attribution item has 13,945 responses; 52.1% very important and 26.5% important [S03]. Attitudes are not paid behavior. | Clickable source references are necessary, not a moat. |
| Delegation can impair learning | F: 52 mostly junior Python developers learned Trio in an Anthropic randomized study; AI group mastery was lower, with usage-pattern differences [S04]. Short-term tasks do not establish long-term skill loss. | Offer active questions and teach-back; do not claim to prevent deskilling. |
| Explanations can be harmful | F: 2026 preprint with 86 Python programmers found no overall benefit from assertion explanations; poor explanations could worsen assessment while increasing confidence [S05]. Narrow assertion task, not a tour trial. | Accuracy and calibrated uncertainty must outrank satisfaction. |
| Tours have prior empirical work | F: Taylor and Clarke studied CodeTour for unfamiliar-code bug tasks [S06]. Human-authored tours and selected tasks differ from generated tours. | Reproduce benefit with current tools instead of assuming it. |
| Productivity claims age quickly | F: METR’s early-2025 study found slower completion in its setting; its 2026 update says selection and timing issues make current estimates unreliable [S07–S08]. | Do not market the old slowdown as today’s universal fact. |
| Review burden is a live concern | V: JetBrains research describes a framework informed by 17 practitioners and a 43-person follow-up [S09]; Reddit contains firsthand review complaints [S10]. | Interview reviewers about actual incidents and workflow costs. |
| Stale tours are not a new problem | F: CodeTour’s HN discussion raised upkeep and revision binding in 2020 [S11]. | Persistence without freshness validation creates another documentation burden. |

These support the existence of friction, not the causal claim that AI has created all technical debt, nor that an explanation product reduces defects. Long-term maintenance, skill retention, reduced onboarding time and organization-wide knowledge transfer remain unvalidated outcomes. Open-source newcomers may benefit but often cannot pay; an organization’s onboarding need does not automatically become an individual purchase.

## Alternatives and switching

Developers already use symbol search, debugger stepping, tests, Git blame/diffs, README/design docs, colleagues, AI chat with file links, CodeTour, and agent-authored tours. AI Code Walkthrough, Adaptive, VibeTour, Intraview and MCP Walkthrough are close interaction alternatives. Cursor Origin Code Tours and Sourcegraph Diff Tour make the incumbent-copy risk concrete [S12–S20].

A fork would require migration of settings, extensions, authentication, updates, debugging and remote workflows. Microsoft Marketplace access is restricted for alternative products [S27]. Familiar keybindings reduce learning cost but do not eliminate ecosystem loss. There is currently **no validated reason to switch**. A possible reason is measurably more reliable, controllable comprehension sessions on local working code; this must beat the best extension alternative as well as chat.

## Business and distribution

| Approach | Why try it | Failure mode / evidence needed |
|---|---|---|
| Free open-source engine/player with BYOK/BYOM | Inspectability, community adoption, portable tours; existing MIT players establish a free alternative. | Downloads do not finance editor upkeep; measure contributions and repeat use. |
| Individual subscription | Simple purchase and fast feedback from professionals. | Competes with bundled assistants; obtain actual paid pilot commitments, not hypothetical willingness. |
| Team subscription | Shared curated tours, freshness checks, access controls and onboarding ownership could support recurring value. | Procurement, security and integration costs; require buyer interviews and paid pilots. |
| Managed inference add-on | Removes key setup and can bundle a usage budget. | Model costs, abuse, margin variance and privacy obligations; measure cost per useful session first. |
| Self-hosted enterprise | May fit source restrictions. | Installation/support burden and long sales cycle; defer. |

R: validate a free local pilot with user-controlled model access first, then test paid individual and team offers. BYOK means bringing credentials; BYOM means choosing a model, including a compatible local server. Neither makes remote inference private or free. No subscription price is approved. Experiment amounts in VALIDATION.md are test offers, not estimated willingness to pay. Do not offer “unlimited” inference before usage distributions are known.

Acquisition hypotheses: consent-based trials with maintainers and TypeScript teams, reproducible public-repo demos, an open walkthrough format and useful benchmark results. No outreach or publication was performed. Track qualified installs, completed real tasks, return use and paid commitments, not social impressions. Avoid paid acquisition until activation and retention are demonstrated.

Potential durable advantages are an independently scored comprehension benchmark, trustworthy reference maintenance, excellent accessibility and workflow reliability, and team-maintained knowledge with permissions. None exists today; none is impossible for incumbents to copy. Prompts, diagrams, BYOK, editor highlighting and “AI explains code” are weak standalone defenses. Avoid treating private code accumulation as a moat.

## Decision logic

Narrow if repeat pain and comparative comprehension gains appear. Pivot toward an open engine or extension only if users value tours but reject switching; that requires the founder to reconsider the accepted fork direction. Stop commercial expansion if existing tools perform as well, recurrence is low, or buyers will not fund the real operating cost. Proceed with the fork prototype only after the proposed validation gates are accepted and the user separately authorizes implementation.

See [segment comparison](../product/USER_PERSONAS.md), [experiments](VALIDATION.md), [MVP](../planning/MVP.md) and [open questions](../notes/OPEN_QUESTIONS.md).
