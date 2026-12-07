# Noesis — Code - OSS fork research

Status: Draft facts + Proposed operating plan · Updated: 2026-11-29

[Architecture](OVERVIEW.md) · [Founder fork decision](../decisions/ADR-001-VSCODE-FORK.md) · [Sources](../research/SOURCES.md)

## Inspected evidence

At the original research inspection, no local Code - OSS checkout was identified. The later migration verified the founder-created Noesis checkout and origin; see the local repository record below. Read the public repository, architecture/build guides, license, contribution directory and IPC service through read-only tools. Main commit metadata observed `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496` dated 2026-11-29; file reads on main were not an atomic snapshot. It is **not** an approved baseline. A source-file fetch was rate-limited and the large extension API reference timed out. This is architecture research, not a compiled-source audit.

Code - OSS source has an MIT license requiring retention of copyright/license notices [S38]. Microsoft’s branded VS Code distribution is distinct. Marketplace terms restrict alternative-product access; Microsoft-published Marketplace extensions cannot simply be assumed licensed for a fork [S27]. Open VSX is an alternative registry, not a promise of availability or license compatibility [S41]. VSCodium is a useful independent-build precedent [S40]. Confirm every bundled binary, extension, font, logo and dependency’s terms before distribution; this is not a completed legal clearance.

## Code organization and integration map

| Area | Research fact / proposed use |
|---|---|
| `src/vs/base`, `platform` | Upstream utilities and services; avoid placing product-specific explanation policy here. |
| `src/vs/editor` | Monaco editor core; decorations, selections and view state are relevant. Prefer public/internal service use over invasive editor changes. |
| `src/vs/workbench` | Application integration and contributions; isolated `contrib` folder is the proposed native presentation home. |
| `extensions/` and extension host | Bundled integrations and language providers; separate process does not imply hostile-code isolation. |
| IPC/services | Existing typed channel/service patterns can carry explicit validated messages, not arbitrary command names [S39]. |
| Git integration | Read repository status, diff and historical blobs; do not modify index/worktree. Third-party extension APIs are not automatically stable internal contracts. |

Monaco alone is not the complete desktop editor, extension host, filesystem integration or distribution system. LSP symbol/reference/definition features depend on installed language providers; no universal compiler-grade cross-language graph is available by assumption. AST parsers can supplement syntax and imports but not resolve all runtime behavior. Initial support should use language-neutral ranges/search and available language providers; parsers/index engines remain undecided.

Decorations and reveal/selection APIs may support most walkthrough affordances in an extension. Arbitrary anchored overlays and lifecycle coordination may justify a native contribution. Native panels/overlays must reuse accessibility, focus and theming conventions. Validate API signatures against the pinned source, especially as AI extension APIs evolve [S28, S35, S42].

## Build, packaging and platform costs

The current upstream guide describes Node/toolchain and native prerequisites [S34]. Phase 1 must read `.nvmrc`, package manager metadata and lockfiles at the chosen revision; do not install remembered versions from old tutorials. Native dependencies, Electron/Chromium packaging, platform compilers, download feeds and build memory are baseline costs before product work.

Proposed pilot: Linux x64 local workspaces, because the working environment is Linux; this follows the available founder environment, not a market selection. Capture hardware, OS, commands, elapsed build time and failures. Windows needs its native compiler/signing/testing pipeline; macOS needs signing/notarization and architecture validation. Do not advertise either until tested. SSH/containers/WSL require both technical and licensing investigation and are not automatic inherited support promises.

For distribution, inventory product.json endpoints, app identifiers, update channels, crash reporting, telemetry, authentication defaults and extension gallery. Replace Microsoft branding and avoid Microsoft update/service endpoints unless separately authorized. Pilot artifacts need checksums and provenance; public releases need signing, vulnerability response, update/rollback and an SBOM/license inventory. Telemetry must be audited empirically with a clean-profile network trace, not assumed absent because a setting is off.

## Upstream synchronization proposal

For future integration, establish an upstream remote when authorized and an identifiable tested upstream revision; keep product changes small and grouped by contribution/service. Preserve upstream docs and keep product docs under `docs/noesis/` in Noesis. Preserve the original upstream AGENTS.md content; the migration adds a labeled Noesis entry point above it.

Evaluate upstream security updates promptly, refresh routinely, and record patch count, conflict locations and time spent per update. Before every candidate release: rebase/merge in an isolated branch, rebuild, run affected upstream tests plus walkthrough regressions, inspect licenses/endpoints and smoke-test clean install. Keep maintenance proportionate to actual personal use. A missed critical patch is a release blocker; exact response SLA depends on operating capacity.

Do not preinstall unreviewed extensions to create apparent parity. Check compatibility for tools the founder actually needs, across their languages. If a required tool cannot legally or technically run, document a suitable alternative; do not silently bypass licensing.

## Local Noesis repository record (migration)

Verified local directory: `/home/qhukz/Projects/Noesis`. Origin fetch/push URL: `https://github.com/qhukz13/Noesis`. HEAD: `f37e18ef4e3ac13a1500ee8c7ef7c580aa032496`. The initial working tree was clean. Only origin was configured; no remote was changed. Existing license, third-party notices and upstream instructions are preserved. The revision matches the earlier observed public main SHA, but no build or compatibility validation has been run and no automatic baseline approval is implied.

The above repository observations are historical. Current Phase 1 authorization and actual toolchain/install/build evidence are in [BUILD.md](../development/BUILD.md).
