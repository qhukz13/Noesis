# Source span

Two upright source delimiters hold one selected span. The central block represents the piece of code currently being understood, rather than a stream of generated output. The open top and bottom keep the mark light and avoid a badge or shield silhouette. Its square construction belongs naturally beside editor controls.

## Palette and contrast

| Role | Hex | Contrast |
| --- | --- | --- |
| Primary / light-surface symbol | `#147D78` | 4.96:1 against white |
| Dark-surface symbol | `#70D9CC` | 9.91:1 against #1E1E1E |
| App tile | `#22282D` | 8.86:1 against its symbol |
| Tile edge | `#71808C` | 4.10:1 against #1E1E1E; 4.06:1 against white |
| Light / dark surfaces | `#FFFFFF` / `#1E1E1E` | Theme contexts |

Ratios use the WCAG relative-luminance formula. Both theme-specific symbol pairings exceed 3:1 for meaningful non-text graphics and 4.5:1 for normal text; logos themselves are exempt from the text contrast requirement. Use the designated dark variant on dark surfaces, rather than the primary ink. The tile edge keeps the dark tile discernible on a dark desktop. These are contrast calculations, not a claim of full accessibility conformance.

## Scaling and assets

The main drawing is used at 16, 24 and 32 px; no alternate geometry is needed. The 8-unit strokes become 2, 3 and 4 px respectively. At 16 px the central span is 3 × 2 px; bracket tips remain visible. In the app tile the symbol is reduced to 75% of the canvas, so the narrowest strokes become 1.5 px at 16 px.

All SVGs have a viewBox and transparent surroundings. The app tile includes transparent corner padding and scales to 512 px without raster content. `symbol-on-dark.svg` and `symbol-on-light.svg` contain foreground artwork only; the preview supplies the named background. `mono.svg` uses currentColor: inline it to inherit a host color (an SVG loaded through img does not inherit page color). The preview inlines monochrome specimens.

The lockup deliberately uses the generic `system-ui, sans-serif` stack, with no embedded or downloaded fonts. Its wordmark metrics vary by platform; it is a concept, not a final outlined production wordmark. The symbol retains its primary color; the wordmark inherits currentColor when inline. On dark surfaces the preview switches the symbol to its dark palette counterpart.

## Provenance and status

The paired square brackets inside a rounded app tile resemble the Adobe Brackets / Phoenix Code editor logo. The centre span changes the internal meaning, but is not enough to distinguish the overall silhouette reliably at 16 px. Before adopting this direction, replace the paired square-bracket enclosure with a distinctive source-span outline and compare the revised mark with those editor logos at actual title-bar and dock sizes. This concept is recommended for refinement only, not for unchanged production use; the founder should weigh this similarity alongside its direct connection to source ranges.

Original geometric SVG artwork drawn for Noesis BR-02; no third-party marks, icon sets, fonts or raster assets are incorporated. These original assets are provided under the repository's MIT license. Concept only, pending founder selection; no product resources are replaced. No trademark clearance or exhaustive similarity search is claimed.
