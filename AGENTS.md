# Noesis agent entry point

Noesis is a Code - OSS fork focused on code comprehension. Read [Noesis project rules](docs/noesis/AGENTS.md), [the handoff](docs/noesis/development/HANDOFF.md), and [current task](docs/noesis/development/CURRENT_TASK.md) before choosing work. No source changes or implementation are authorized by the foundation or migration tasks. Commit/push actions require explicit user authorization; the user has now authorized a separate documentation commit and push. Proposed plans do not authorize implementation.

The original upstream instructions follow unchanged. Retain their coding, cancellation, validation and security guidance for future authorized code work. Noesis product scope and current-task limits supplement those instructions.

---

# VS Code Agents Instructions

This file provides instructions for AI coding agents working with the VS Code codebase.

For detailed project overview, architecture, coding guidelines, and validation steps, see the [Copilot Instructions](.github/copilot-instructions.md).

Prefer `CancellationToken`/`CancellationTokenSource` internally and adapt `AbortSignal` only at native or third-party API boundaries; see the [cancellation guidance](.github/copilot-instructions.md#cancellation).
