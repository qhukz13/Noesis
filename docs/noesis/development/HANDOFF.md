# Noesis — engineering handoff

Updated: 2026-11-29 · Current task: **P1-001 complete; stopped before feature implementation**

## Executive summary and direction

Noesis is the founder's personal engineering project: a standalone Code - OSS fork intended to become their useful daily editor. It is not currently a commercial startup. Success means useful interactive walkthroughs, accurate source-linked explanations and diagrams integrated into ordinary editing, eventually including live explanations of coding-agent changes. No customer interviews, monetization experiments, business investment decisions or commercial validation are prerequisites. [ADR-005](../decisions/ADR-005-PERSONAL-PROJECT.md) records the explicit founder direction and supersedes commercial gates in ADR-003.

## Research verdict and competitors

The preserved research found established comprehension/review problems and substantial existing tour functionality; it did not establish demand for a new paid editor or superiority over existing tools. Its original commercial verdict was to validate narrowly before investing in an editor business. That verdict remains historical evidence, not a constraint on this personal project. Research includes source-linked findings, counterevidence, vendor claims and methodological limits; no hands-on competitor comparison or customer demand should be inferred.

Closest references include AI Code Walkthrough, Adaptive, VibeTour, Intraview, MCP Walkthrough and CodeTour; Cursor/Origin and incumbent editor agents overlap review/explanation workflows. The intended distinction is a coherent founder-focused workflow: deterministic playback, branching/return, source freshness, safe navigation, diagrams and eventual live change explanations. These are design goals, not established unique capabilities or a commercial moat. Consult the unchanged research bodies in [market synthesis](../research/MARKET_RESEARCH.md), [competitors](../research/COMPETITORS.md), [sources](../research/SOURCES.md) and [optional validation](../research/VALIDATION.md). Their banners explain supersession; historical language/segment recommendations do not restrict architecture.

## MVP and implementation sequence

Build and launch the existing host first. Then implement a fixture-driven walkthrough with validated file/range anchors, previous/next, pause/resume/stop, safe restoration and branch return. Reject stale, missing and ambiguous references visibly. Add bounded model generation and evidence retrieval after deterministic playback; keep sessions local and recoverable. Prioritize source-linked diagrams on that same navigation model after playback, alongside daily-use refinement. Live agent-change explanations follow reliable snapshots and change observation. Phase numbers are stable identifiers, not a requirement to defer diagrams behind all review work.

[Practical MVP acceptance](../planning/MVP.md) covers a working host, playback, restoration, reference freshness, enforced privacy/read-only capabilities, recovery, diagrams and non-disruptive daily use. There are no customer-cohort, willingness-to-pay, arbitrary repository-size or commercial approval thresholds. No autonomous source-editing agent, cloud/team administration, billing or exhaustive whole-repository analysis is needed.

## Proposed architecture and security

Retain the standalone Code - OSS fork. Use a small native workbench presentation contribution, deterministic walkthrough service/engine and validated serializable plans. Keep workspace/symbol adapters, retrieval worker, agent coordinator, provider adapters and local session store separate. Prefer existing editor/extension services and small upstream patches. Core source anchors, sessions and interfaces are language-agnostic; optional semantic adapters enrich particular languages. TypeScript may be used to fit the host without restricting supported source languages.

The model proposes explanations; deterministic policy/validation controls references and navigation. Explanation tools cannot modify source, stage Git changes or run arbitrary commands. Treat repository contents as untrusted input; bounded reads, exclusions, secret handling, deliberate provider/source disclosure, cancellation and snapshot freshness remain necessary. Never equate a valid source location with a correct explanation. Diagram rendering uses restricted graph data and a text alternative. Future live mode observes documented changes/events, not private agent reasoning. See [architecture](../architecture/OVERVIEW.md), [engine](../architecture/WALKTHROUGH_ENGINE.md) and [security](../architecture/SECURITY.md).

## Actual Phase 1 results

Local checkout `/home/qhukz/Projects/Noesis` has origin `https://github.com/qhukz13/Noesis`. Baseline is c8678e0d2a3 (documentation over upstream f37e18ef4e3). Host is Void Linux x86_64 with X11, 7.7 GiB RAM and 8 GiB swap. Installed isolated Node 24.22.3, verified its official SHA256, and used pinned pnpm 12.16.0 through Corepack. Electron native target is 43.8.13. System Node 26.8.2 is unsuitable for this revision.

The first install failed on missing GSSAPI headers, and the founder initially encountered Void dbus/zstd package conflicts. Those host prerequisites are now resolved: pkg-config reports libsecret-1 0.21.7, xkbfile 1.2.0 and krb5 1.21.3. The frozen pnpm retry completed with exit 0. Sequential client, extensions/media and Copilot builds all exited 0; the client lane used `build-fast --client-only` to reduce simultaneous memory demand.

Launched the real Code - OSS X11 window with isolated user-data/extensions directories. Playwright attached to a temporary localhost debugging endpoint, skipped sign-in, edited a disposable text fixture through the editor UI and saved it. Disk contents and a visually inspected screenshot confirmed success. Closing the window produced launch and extension-host exit 0. **ENG-001 and P1-001 are complete.** The application is closed after the smoke check.

[BUILD.md](BUILD.md) contains exact commands, versions, checksum, local log/screenshot locations and limitations. Fast builds are not full client typechecks. Font/graphics warnings were non-blocking; remote tunneling is unavailable in this upstream product configuration and optional agent/MCP integrations emitted policy-context warnings. No account or provider was configured. Upstream also created shared Code - OSS storage outside the selected profile. No exhaustive network audit, extension inventory or cross-platform verification was performed. Task-generated package-manager lockfile metadata was restored; source, product branding and legal files remain unchanged.

## Risks, open questions and founder decisions

No founder intervention is currently needed for the baseline; the native-package blocker is resolved. Phase 1 is finished, and this task stops before feature implementation.

Engineering risks: limited available RAM during native builds; future upstream merges; explanation accuracy/stale references; privacy/provider costs; UI focus ownership; extension/distribution licensing if distribution is later desired. Provider protocol, credentials, package placement and language adapters are implementation choices to resolve when needed, not a mandatory approval queue. Ask the founder only for inaccessible credentials, deliberate source-disclosure preferences, destructive actions or material scope changes. The fork and personal direction are already decided. Current permission ends after Phase 1 completion/blocker; later feature work is not authorized by this handoff alone.

## Exact next task and navigation

The recommended next development phase is **Phase 2**, now that the host works. Exact next feature task **P2-001**: implement a minimal deterministic fixture-driven walkthrough schema/session engine, source-anchor validation and source-linked playback through existing editor services; include stale/missing-reference and cancellation/restoration checks. No model integration or repository writes in that first feature slice. Do not start it during this completed Phase 1 task; continue when the founder issues the next development instruction, without commercial validation prerequisites.

Read root [AGENTS.md](../../../AGENTS.md) and [CLAUDE.md](../../../CLAUDE.md), then [current task](CURRENT_TASK.md), [build record](BUILD.md), [state](STATUS.md), [MVP](../planning/MVP.md), [roadmap](../planning/ROADMAP.md), [backlog](../planning/BACKLOG.md), [architecture](../architecture/OVERVIEW.md), relevant [phase](../planning/phases/README.md) and [ADRs](../decisions/README.md). [Documentation index](../README.md) covers product/design/research. Upstream instructions remain in the root agent file and .github guidance. Original foundation docs remain outside this checkout; migration history is in [MIGRATION.md](MIGRATION.md).

## Consistency audit

Current direction, agent entry points, practical MVP, roadmap, backlog, ADRs and development state agree. Market research bodies are preserved with historical banners; ADR-003 and the original foundation/migration records retain historical wording and are not current gates. All 264 relative document paths checked locally resolve; git diff --check passes. The four research bodies match their previous versions after removing only the new historical banners; original upstream README/AGENTS content is intact. Upstream source, lockfile and legal notices remain unchanged. No remaining baseline blocker. Optional service warnings and untested compatibility/privacy areas are recorded in BUILD.md; they do not imply a fully validated daily-use product. No new commit or push was performed.
