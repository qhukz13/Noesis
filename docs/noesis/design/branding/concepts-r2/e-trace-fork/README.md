# E — Trace fork

**Idea.** One upright source line opens into a curved explanation branch while remaining attached to its origin.

**Why it is memorable.** A straight stem and one curved arm: two pen strokes, with unequal arms that are easy to recall.

**Construction.** 64 × 64 canvas on a 4-unit grid; vertical stem at x=20 from y=12 to 52, curved arm from (20,36) to (44,12), cubic controls (36,36) and (44,28). Uniform 12-unit stroke with round caps and joins. The stem is 3 px at 16 px and 6 px at 32 px; the top arm gap remains 3 px at 16 px. No nodes or extra detail. Preserve the same geometry at every size. Leave at least 8 canvas units of clear space outside the visible symbol in placement. The app tile adds an 8-unit inset and scales the symbol to 75%; its 14-unit corner radius is packaging, not part of the mark.

**Colour and files.** One ink: violet #5536A8 on light, pale violet #C4B5FD on dark. `symbol.svg` and `symbol-on-light.svg` are transparent light-surface masters; `symbol-on-dark.svg` is the transparent dark-surface master. `mono.svg` defaults to #202332 and can inherit an explicitly set inline `color`. The app icon is white on a flat violet tile, with no gradient. `lockup.svg` is a light-surface specimen using the host system sans-serif; the wordmark is outside the symbol, and its exact metrics vary by installed font. The preview also shows an inline white-wordmark adaptation for dark surfaces.

**Nearest known marks.** Git is the nearest developer-tool association because of the branching idea. Git’s mark contains circular nodes inside a rotated square; this has an exposed upright stem and curved arm, without a diamond or node dots. Neovim is a secondary association from the two rising strokes; this has no diagonal joining two full-height uprights and no letter N silhouette.

**Difference from the other proposals.** Round 1 used enclosures and linked windows; this has no enclosed space at all. It is the only branching silhouette in round 2, compared with D’s disc, F’s staircase and G’s arch.

**Risks.** Can read as a plant, tuning fork or generic source-control action. At 16 px, the silhouette can also read as the Greek letter mu (μ) or a “y” glyph, creating a letterform risk. The asymmetry and curve help, but the branching metaphor is widely used. It could also imply interactive branching, which is not yet a shipped walkthrough capability. At 16 px the app tile shrinks the mark further than the bare symbol; compare both in the preview. Memorability and distinctness here are design judgments, not tested recall or trademark clearance.

Original hand-authored vector geometry; no copied or traced artwork. See [comparison sources and recommendation](../RECOMMENDATION.md). Concept only; founder selection is pending.
