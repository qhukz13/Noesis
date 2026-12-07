# Source span

A single open, faceted frame contains a short source span. Its missing upper-left edge suggests entering the surrounding context, while the central block keeps attention on the range being understood. The connected lower contour and angled sides create an asymmetric silhouette without paired square brackets. The mark combines the precision of source selection with an invitation to explore.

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

The main drawing is used at 16, 24 and 32 px; no alternate geometry is needed. The horizontal frame sections and centre span are 8 units thick, becoming 2, 3 and 4 px respectively. The centre span is 3 × 2 px at 16 px; the open upper-left side remains a substantial break in the contour. Angled edges antialias. In the app tile the symbol uses 75% of the canvas, giving the horizontal sections 1.5 px thickness at 16 px.

All SVGs have a viewBox and transparent surroundings. The app tile includes transparent corner padding and scales to 512 px without raster content. `symbol-on-dark.svg` and `symbol-on-light.svg` contain foreground artwork only; the preview supplies the named background. `mono.svg` uses currentColor: inline it to inherit a host color (an SVG loaded through img does not inherit page color). The preview inlines monochrome specimens.

The lockup uses the generic `system-ui, sans-serif` stack, with no embedded or downloaded fonts. Its 272 × 64 canvas gives the wordmark 194 units of horizontal room from x=78, including generous fallback-font clearance. The standalone wordmark defaults to #22282D for a light background; the preview explicitly overrides currentColor to white on dark surfaces and switches the symbol to its pale palette counterpart. Wordmark metrics still vary by platform; no fixed font is required to use this concept.

## Provenance and status

This revision replaces the earlier paired-bracket drawing after review identified a resemblance to Adobe Brackets / Phoenix Code. The current artwork uses one connected, open polygonal contour with angled sides and an internal span; it does not retain the paired-bracket silhouette. All six SVGs and the preview use this revision.

Original geometric SVG artwork drawn for Noesis BR-02; no third-party marks, icon sets, fonts or raster assets are incorporated. These original assets are provided under the repository's MIT license. Concept only, pending founder selection; no product resources are replaced. No trademark clearance or exhaustive similarity search is claimed.
