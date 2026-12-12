# Round 2 recommendation

**Recommend E — Trace fork for founder consideration**, followed by D — Cut disc, F — Tread, then G — Threshold. E combines a two-stroke memory cue with a source-to-explanation relationship. This is a design judgment, not a selection or a claim of tested brand recognition. The founder decides.

## What changed after round 1

The founder rejected all three round-1 concepts and asked for “something simple but memorable, and distinct from other ones”. No more specific rejection reason was supplied. Round 1 already discussed mechanical-frame, progress-indicator and linked-window readings; those are clues, not proven reasons for the rejection. This round therefore tests four simpler gestures rather than refining those drawings. A–C remain unchanged.

Each candidate uses a single ink and has a different silhouette: a solid cut disc, an exposed branch, an orthogonal staircase and an unequal arch. A shared violet palette prevents colour from doing the work of differentiation. The symbols contain no letters, embedded text, gradients, folded ribbons, sparkles or AI mascots. The arch can still be read as a lowercase letter; that risk is not hidden.

## Ranking and trade-offs

| Rank | Concept | Why it earns this position | Main cost |
| --- | --- | --- | --- |
| 1 | [E — Trace fork](e-trace-fork/README.md) | Two strokes; an asymmetric branching silhouette; a clear relationship between source and explanation. The three-pixel stem stays substantial at 16 px. | Git/branch-action or plant association. At 16 px, the silhouette can also read as the Greek letter mu (μ) or a “y” glyph, creating a letterform risk. Do not describe the metaphor as a shipped branching-walkthrough feature. |
| 2 | [D — Cut disc](d-cut-disc/README.md) | The boldest mass and simplest interruption. A four-pixel slot at 16 px is easy to locate without colour. | Pac-Man/C association and less specific product meaning. Shares circular vocabulary with B, although its filled centre changes the silhouette. |
| 3 | [F — Tread](f-tread/README.md) | Best literal connection to a guided sequence; orthogonal edges suit tiny raster sizes. One continuous drawing gesture. | Stair/growth-chart readings and weaker ownership of basic geometry. More utilitarian than expressive. |
| 4 | [G — Threshold](g-threshold/README.md) | Calm, open and easy to draw; the unequal leg lengths supply a memorable imbalance. | Headphone/lowercase-n associations; the least distance from round-1 B’s curved vocabulary. |

## Construction and presentation

All symbols use a 64-unit canvas. E/F/G have 12-unit strokes, equivalent to 3 px at 16 px and 6 px at 32 px. D uses one filled contour with a 16-unit slot. Curves antialias; no candidate relies on hairlines, tiny dots, colour separation or a small counter to identify it. App tiles scale symbols to 75%, so the tile at 16 px is a tougher test than the bare 16 px symbol. Inspect that row before deciding.

The palette is violet #5536A8, pale violet #C4B5FD, paper #FFFFFF, dark surface #191B24, text #202332 and muted text #606575. The first two are alternative inks for different surfaces, not simultaneous symbol colours. Flat app tiles use white on violet. System sans-serif lockups are provisional typography specimens, not a custom wordmark; rendering varies across installed fonts.

[preview.html](preview.html) is a self-contained review sheet with all four symbols and app icons at 16/32/64/256 CSS pixels on light and dark surfaces, plus 32 px monochrome checks and 48 px-high lockups. An inline side-by-side row includes the exact round-1 symbol geometry and colours. At narrow widths the comparison row scrolls and specimen rows wrap; specimens are never silently scaled down.

## Similarity review

The README comparisons identify the closest plausible associations, not an exhaustive search. Reference pages consulted for visual vocabulary include [Cursor’s official brand guide](https://cursor.com/en-US/brand), [Zed’s official brand page](https://zed.dev/brand), [Sublime Text](https://www.sublimetext.com/), [Neovim](https://neovim.io/), and [Apple](https://www.apple.com/). Git’s branching mark, Google’s G, Copilot’s goggle/head mark and Beats’ disc-and-letter mark are additional familiar comparisons from visual recall; their current asset variants were not verified in this pass. No reference artwork is embedded in the deliverables, traced or used to derive path coordinates. The round-1 comparison contains only the existing Noesis proposals.

This is a limited design comparison, not trademark clearance or a measured memorability study. In particular, D and G deliberately retain familiar primitives; their risks remain even when geometry differs. The strongest next decision is whether the founder remembers E’s fork or D’s slot after closing the preview. Neither selection authorizes replacement of product icons by this task.

## Scope and handoff

Validation: all 24 SVGs passed xmllint and an XML safety/size check; the largest is 433 bytes. A file-set check confirmed exactly four concept directories with the seven required files each. HTML parsing confirmed 87 inline SVG specimens, all four requested sizes, and no scripts or remote asset references. New text files passed trailing-whitespace checks; git diff --check passed. A Firefox headless render at 1600 px wide was visually inspected across all four concepts, including small symbols, tiled icons, both surfaces and lockups. Firefox rendered successfully but stalled during shutdown and was stopped after capture; screenshots and its isolated profile were removed. No recall study or cross-browser test was performed.

This folder implements the 2026-12-08 founder decision relayed in BR-04. The checkout’s CURRENT_TASK and HANDOFF predate that decision; they were read and left unchanged because this worker may only modify concepts-r2. PRODUCT_IDENTITY separates visual concept work from compatibility-sensitive product identifiers; no identifier or shipped asset was touched. No build, dependency install, commit or product rebrand is part of this delivery.
