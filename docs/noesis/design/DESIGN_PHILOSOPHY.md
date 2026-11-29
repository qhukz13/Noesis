# Noesis — Design philosophy

Status: Proposed · Updated: 2026-11-29

[UI contract](UI_SPEC.md) · [Components](COMPONENTS.md) · [User flows](../product/USER_FLOWS.md)

The source is the primary surface. Explanations should help the user see a relationship in the code, then get out of the way. A persistent chat sidebar is not the default journey. A compact outline and an accessible reading pane remain useful secondary surfaces.

User control outranks theatrical presentation. No automatic file jumping while the user types; no forced animation, hidden code or autoplay narration. Default to a short step, visible source and an explicit Next. Use progressive disclosure for mechanics and background concepts. Do not infer low expertise from slow navigation.

Show distinctions that matter: observed code, documented intent, inference, missing evidence and stale context. Avoid numerical confidence labels the model cannot justify. Expose error paths as well as the happy path. A successful experience leaves the user able to predict behavior, not merely impressed by a fluent summary.

Use existing theme tokens, fonts and spacing where possible; the project is named Noesis, but no visual branding or color palette is selected. Focus, contrast and text labels must work across themes. Dimming is optional and cannot make code inaccessible. A screen-reader reading view is a first-class alternative to visually anchored explanations.

Let the user recover their own context. Pause on manual navigation, save the parent step for side questions, and restore only session-owned changes. Completion is progress, not certification that the developer understands or approves code.
