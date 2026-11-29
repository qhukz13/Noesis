# Noesis — Editor-native UI specification

Status: Proposed · Updated: 2026-11-29

[Flows](../product/USER_FLOWS.md) · [Engine authority](../architecture/WALKTHROUGH_ENGINE.md)

## Surface layout

```text
┌ Files / optional outline ┬ src/orders/submit.ts ──────────────────────┐
│ Explain checkout         │  18  async function submitOrder(...)      │
│ 1. Entry                 │  19  [focused source range]               │
│ 2. Validation    ←       │  20  ...                                  │
│ 3. Persistence           ├───────────────────────────────────────────┤
│ 4. Failure path          │ Validation happens before persistence.    │
│ 5. Caller consequence    │ Source located · working snapshot         │
│                          │ [Evidence] [More detail] [Ask here]       │
│                          │ [Previous] [2 of 5] [Next] [Pause] [Stop] │
├──────────────────────────┴───────────────────────────────────────────┤
│ Scope: checkout feature · coverage gaps: external payment behavior  │
└──────────────────────────────────────────────────────────────────────┘
```

The annotation occupies an anchored expandable zone near the relevant code; narrow windows switch to a docked explanation pane without replacing the editor. Keep source selection usable. A plan outline can collapse. Do not require a chat history to navigate steps.

## Interaction contracts

| Action/state | Behavior |
|---|---|
| Start from selection | Context menu/command opens small question + depth input; selected text is scope seed, not automatic upload consent. |
| Plan preview | Show goal, relevant files, estimated step count, gaps, provider/scope grant and start/cancel. Never imply completeness. |
| Next / Previous | Immediate local transition through validated steps; reveal current range and announce title, position and evidence state. No model request. |
| Pause | Stop navigation lease and streaming UI updates; keep current explanation readable. |
| Manual file/selection change | Pause and show Resume; do not fight user navigation. |
| Ask here | Focus compact input associated with step, preserve parent view, show scope of follow-up. Answer or branch can be closed with Return. |
| Depth | Change future explanation detail on request; show if generation/cost is needed. Do not regenerate entire plan silently. |
| Stop | Cancel requests, remove owned decorations, save progress, restore safe prior state per engine rules. |
| Source changed | Show Stale, affected refs and choices: inspect historical, skip, or regenerate. Do not animate to guessed line. |
| Unsupported language | Explain lexical fallback and unavailable semantic relationships. |
| Provider failure | Keep current validated steps, offer retry/settings/cancel; no provider switch without consent. |
| Resume after restart | Show saved scope/version, validate freshness, return to saved step; no model call for replay. |

No autoplay in MVP. Highlight includes a gutter marker and text label; optional dimming preserves readable contrast and never folds or edits source. Evidence popover shows path, source revision/buffer state, relation and basis. Explanation length default: one behavior plus why it matters and one relevant caveat; long content expands rather than covering many source lines.

## Keyboard and accessibility

Expose all actions through command palette and named focusable buttons. Provisional keybindings are context-scoped and user-remappable; do not take global navigation keys or intercept typing. When annotation has focus, Alt+Right/Left may move steps after conflict audit; Escape returns focus to code, while explicit Stop ends the session. Tab order: source entry point, explanation, evidence, detail, question, step controls. Announce step changes once, not every streaming token.

Use upstream accessible-view conventions where feasible. Provide linear text including source location, explanation, related edges and next/previous controls. Test screen reader, high contrast, 200% zoom, reduced motion and keyboard-only recovery. Source references are links with descriptive names. Do not use color, hover or spatial placement as the only means to understand state.

## Future review and diagrams

Review opens pinned before/after code with explicit base/head, per-file coverage and documented/inferred intent labels. A tour ending is never an “Approve PR” action. Architecture diagrams use a bounded panel with source-linked nodes and a text relationship list; clicking returns through normal navigation history. Live mode, if approved, queues explanations after stable change events rather than stealing focus during typing.
