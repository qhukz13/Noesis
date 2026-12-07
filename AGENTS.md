# Noesis agent entry point

Noesis is a personal engineering project intended as the founder's daily code editor. Read [Noesis rules](docs/noesis/AGENTS.md), [current task](docs/noesis/development/CURRENT_TASK.md) and [handoff](docs/noesis/development/HANDOFF.md). The current authorization and its scope are defined only in [CURRENT_TASK](docs/noesis/development/CURRENT_TASK.md); do not implement features beyond it or rebrand the product. Market validation is not a prerequisite.

The original upstream instructions follow unchanged and apply to the authorized engineering work.

---

# VS Code Agents Instructions

This file provides instructions for AI coding agents working with the VS Code codebase.

For detailed project overview, architecture, coding guidelines, and validation steps, see the [Copilot Instructions](.github/copilot-instructions.md).

Prefer `CancellationToken`/`CancellationTokenSource` internally and adapt `AbortSignal` only at native or third-party API boundaries; see the [cancellation guidance](.github/copilot-instructions.md#cancellation).
