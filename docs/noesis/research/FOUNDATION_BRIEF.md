# Project Foundation — Market Research, Product Definition & Documentation

## Role and objective
Act as a senior product researcher, product strategist, software architect and technical documentation lead. Establish an evidence-based, implementation-ready foundation for a new product. Do not start implementation. Be critical, independent and pragmatic; do not blindly validate the founder's assumptions.

## Product concept
Build a standalone AI-powered code editor based on a fork of https://github.com/microsoft/vscode. Modern coding agents generate code quickly, but understanding, reviewing and maintaining it remains challenging. Our primary goal is code comprehension rather than code generation.

The explanation agent acts like an experienced developer guiding a user through a codebase. It navigates files, highlights relevant ranges, dims unrelated code, explains functions and architecture, follows symbols and dependencies, renders contextual diagrams, answers follow-up questions, adapts explanation depth, and allows users to pause, resume, revisit or branch into explanations. The editor itself is the presentation surface, not merely a chat sidebar.

**AI writes code. Humans should still understand it.**

Investigate these initial modes as hypotheses, not mandatory MVP features:
- Walkthrough: guided explanations of files, functions, features, modules or repositories.
- Review: explain Git diffs, commits, PRs and AI-generated changes; distinguish documented intent from inferred intent.
- Live: explain changes during development, including external agents such as Claude Code and Codex; do not assume access to private reasoning.
- Architecture: interactive diagrams linked to actual source code.
- Learning: adapt explanations of concepts, algorithms and patterns to the user's knowledge.

## 1. Market research
Conduct actual current research using credible sources, research papers, surveys, engineering blogs, GitHub, Reddit, Hacker News and developer communities. Record URLs and dates. Distinguish evidence from assumptions.

Validate the problem: AI-generated code comprehension, overreliance on agents, code review, technical debt, skill retention, unfamiliar codebases, developer onboarding, open-source onboarding and knowledge transfer. Do not confuse general AI interest with demand for this product.

Investigate direct and indirect competitors: AI editors, assistants, code explanation tools, interactive walkthroughs, visualization tools, repository understanding, onboarding, educational environments, review tools, VS Code extensions, open-source projects and research prototypes. Actively seek existing agent-controlled editor-native walkthroughs, including obscure projects. For each meaningful competitor record URL, audience, value proposition, functionality, UX, pricing, business model, licensing, available adoption indicators, strengths, weaknesses, overlap and differentiation. Never invent metrics.

Compare AI-first developers, juniors, seniors, open-source contributors, students, engineering teams, reviewers and companies with complex codebases. Assess pain, frequency, alternatives, switching costs and willingness-to-pay evidence. Recommend one initial audience and primary use case.

Investigate monetization, open-source versus commercial approaches, individual/team subscriptions, BYOM, distribution, acquisition, defensibility, durable advantages and the risk of incumbents copying the feature. Evaluate standalone business versus open-source tool. Do not invent TAM/SAM/SOM.

Conclude whether the problem is real and painful, who experiences it, what alternatives exist, why users would switch editors, strongest initial use case, unvalidated assumptions, failure risks, and whether to proceed, narrow, pivot or stop. Propose practical demand-validation experiments.

## 2. Product definition
Define vision, mission, philosophy, value proposition, audience, jobs to be done, user problems, journeys, functional/non-functional requirements, principles, non-goals, success metrics, MVP and future opportunities. Separate founder requirements, research findings, recommendations and unresolved decisions. Avoid feature creep.

## 3. Technical research and architecture
The VS Code fork is the founder's chosen direction. Respect it, but independently evaluate costs and limitations. Research Code - OSS versus Microsoft's distribution, workbench, Monaco, native contributions, extension host, IPC, decorations, selections, overlays, panels, LSP, AST, symbol analysis, indexing, Git, dependencies, builds, packaging, cross-platform support, upstream synchronization, marketplace restrictions, licensing, branding, telemetry and redistribution. Determine what belongs in native workbench contributions, internal services, bundled extensions or independent modules. Prefer isolated changes to upstream code.

Design a preliminary explanation agent architecture: model-provider abstraction, tool calling, context retrieval, workspace understanding, indexing, navigation, explanation planning and execution, sessions, user interaction, diagrams, follow-up questions, validation, cancellation, persistence and recovery. Consider local models, external agents and BYOK. Do not prematurely select a provider or framework.

Design a structured walkthrough engine: plans, steps, source references, file/symbol anchors, ranges, diagrams, dependencies, branches, navigation, questions, handling source changes, stale references, saving, sharing and replaying. Provide preliminary interfaces or schemas where useful, but no production implementation.

Research security and privacy: source exposure, secrets/redaction, workspace trust, prompt injection in source/docs, permissions, safe diagram rendering, storage, credentials, telemetry and consent. Explanation agent is read-only by default.

Deliver high-level architecture, component responsibilities, data flows, agent interaction diagrams, preliminary interfaces, alternatives, trade-offs, risks, open questions and implementation sequence. Use Mermaid where appropriate. Separate confirmed facts from proposals.

## 4. Design and UX
Define editor-native interaction rather than a generic chat sidebar. Explore highlighting, dimming, inline explanations, overlays, panels, step navigation, interactive diagrams, cross-file navigation, progress, follow-up questions, adjustable depth, restoration of previous editor state, accessibility, keyboard workflows and minimal disruption.

Design detailed user flows for understanding an unfamiliar repository, reviewing AI-generated code, and understanding a complex function or feature. Provide text wireframes, interaction specs and Mermaid diagrams. Define design philosophy without locking branding or colors.

## 5. Documentation system
Inspect the workspace first. Preserve existing files and upstream documentation. If VS Code is already present, use a project-specific documentation namespace and avoid overwriting upstream instructions. Create a maintainable structure based on the following; improve it if justified:

```
README.md
AGENTS.md
CLAUDE.md
docs/
  README.md
  product/
    VISION.md
    PRODUCT_SPEC.md
    USER_PERSONAS.md
    USER_FLOWS.md
  research/
    MARKET_RESEARCH.md
    COMPETITORS.md
    VALIDATION.md
    SOURCES.md
  architecture/
    OVERVIEW.md
    VSCODE_FORK.md
    AGENT_SYSTEM.md
    WALKTHROUGH_ENGINE.md
    SECURITY.md
  design/
    DESIGN_PHILOSOPHY.md
    UI_SPEC.md
    COMPONENTS.md
  planning/
    ROADMAP.md
    MVP.md
    BACKLOG.md
    phases/README.md
  development/
    STATUS.md
    CURRENT_TASK.md
    HANDOFF.md
    TESTING.md
  decisions/
    README.md
    ADR_TEMPLATE.md
  notes/
    IDEAS.md
    OPEN_QUESTIONS.md
```

Each document must have a clear responsibility and a single source of truth. Use relative links, navigation indexes, modular documents, consistent terminology, stable requirement/task/decision IDs where useful, dated research, and Draft/Proposed/Accepted/Deprecated statuses. Separate permanent specifications, temporary state, validated facts and hypotheses. Avoid duplicate content, enormous monolithic files and empty placeholders. Write clear technical English.

## 6. Agent instructions
AGENTS.md must be concise and model-independent: project purpose, authoritative docs, reading order, current phase, task selection and execution, architecture proposals, documentation updates, decision recording, validation, uncertainty, handoff, upstream isolation and security boundaries.

CLAUDE.md must reference/reuse AGENTS.md rather than duplicate rules. Add Claude-specific guidance only where necessary. Support Codex, Claude Code, Antigravity and other agents.

A fresh agent with no conversation context must quickly understand the project, goals, decisions, implemented work, current task, constraints, validation and handoff requirements.

## 7. Development planning
Refine this preliminary roadmap based on research and dependencies:
- Phase 0: research and product foundation.
- Phase 1: VS Code fork and development environment.
- Phase 2: editor interaction and walkthrough proof of concept.
- Phase 3: agent/model integration.
- Phase 4: codebase understanding and context retrieval.
- Phase 5: complete interactive walkthrough experience.
- Phase 6: Git diff and AI-generated code review.
- Phase 7: interactive diagrams and architecture exploration.
- Phase 8: live explanations and external agent integrations.
- Phase 9: stabilization and public release.

For every phase document objective, user value, scope, dependencies, tasks, deliverables, acceptance criteria, testing, risks, non-goals and Definition of Done. Detail immediate phases; keep distant phases appropriately high-level.

Define the smallest standalone MVP that proves editor-native interactive walkthroughs provide meaningful value over ordinary AI chat explanations. Include measurable acceptance criteria and practical validation experiments.

Create a prioritized backlog with stable IDs separating MVP requirements, post-MVP features, technical debt, research, experiments and blocked tasks. Keep roadmap separate from current backlog.

## 8. Development state and decisions
STATUS.md: current state, completed phases, blockers and milestones. CURRENT_TASK.md: approved task, scope, constraints and acceptance criteria. HANDOFF.md: latest context, validation results, unresolved issues and next action. TESTING.md: strategy and validation requirements. Do not make these endless append-only logs; use Git history and ADRs. Update only affected docs after each future task.

Create an ADR system recording context, status, alternatives, decision, rationale, consequences, risks and reconsideration conditions. Record the VS Code fork as a founder decision with researched trade-offs. Do not silently approve your own recommendations. Maintain centralized open questions, distinguishing blocking, non-blocking, research and future considerations; include alternatives, trade-offs and recommendations.

## 9. Execution constraints
Perform actual internet research and repository inspection where available. Cite real URLs and dates; prefer primary sources. Never fabricate evidence or competitive advantages. Do not begin implementation, modify VS Code source, install unnecessary dependencies, make irreversible changes, commit or push without authorization, invent a final name, prematurely lock technology choices, maximize document count or hide negative findings. If capabilities are unavailable, document limitations and mark affected conclusions unverified. Work autonomously and collect unresolved questions for the final report rather than interrupting for minor decisions.

## 10. Final validation
Audit source support, competitor accuracy and dates, alignment between research/product/MVP/architecture, phase dependencies, contradictory decisions, relative links, agent onboarding, AGENTS.md/CLAUDE.md consistency, unresolved questions, proposed versus approved decisions, absence of implementation work, and documentation extensibility. Fix identified documentation problems.

## 11. Final report
Provide executive summary, market verdict, closest competitors, differentiation, recommended audience and MVP, proposed architecture, major risks and uncertainties, files created/modified, decisions requiring founder approval, recommended next phase, exact first implementation task for the next agent, research limitations and validation results.

The next developer or agent must be able to continue using repository documentation alone. Begin by inspecting the workspace, establishing a research plan and conducting market research. Use findings to inform all subsequent documents.
