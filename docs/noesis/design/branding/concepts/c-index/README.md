# Index

Three rising uprights share a single grounded baseline. They represent building understanding step by step, with a solid silhouette that can be recognized without color. Unequal heights give the mark a reading direction while the open spaces suggest indexed sections of source. This is the most architectural and least literal editor symbol of the three.

## Palette and contrast

| Role | Hex | Contrast |
| --- | --- | --- |
| Primary / light-surface symbol | `#98601C` | 5.22:1 against white |
| Dark-surface symbol | `#EFBE78` | 9.77:1 against #1E1E1E |
| App tile | `#22282D` | 8.73:1 against its symbol |
| Tile edge | `#71808C` | 4.10:1 against #1E1E1E; 4.06:1 against white |
| Light / dark surfaces | `#FFFFFF` / `#1E1E1E` | Theme contexts |

Ratios use the WCAG relative-luminance formula. Both theme-specific symbol pairings exceed 3:1 for meaningful non-text graphics and 4.5:1 for normal text; logos themselves are exempt from the text contrast requirement. Use the designated dark variant on dark surfaces, rather than the primary ink. The tile edge keeps the dark tile discernible on a dark desktop. These are contrast calculations, not a claim of full accessibility conformance.

## Scaling and assets

The main drawing is used at 16, 24 and 32 px. All uprights, slots and the baseline are 8 units wide, becoming 2, 3 and 4 px. The large uninterrupted silhouette is the strongest of the three in monochrome. The app tile reduces these features to 1.5 px at 16 px; the two slots remain open.

All SVGs have a viewBox and transparent surroundings. The app tile includes transparent corner padding and scales to 512 px without raster content. `symbol-on-dark.svg` and `symbol-on-light.svg` contain foreground artwork only; the preview supplies the named background. `mono.svg` uses currentColor: inline it to inherit a host color (an SVG loaded through img does not inherit page color). The preview inlines monochrome specimens.

The lockup deliberately uses the generic `system-ui, sans-serif` stack, with no embedded or downloaded fonts. Its wordmark metrics vary by platform; it is a concept, not a final outlined production wordmark. The symbol retains its primary color; the wordmark inherits currentColor when inline. On dark surfaces the preview switches the symbol to its dark palette counterpart.

## Provenance and status

Original geometric SVG artwork drawn for Noesis BR-02; no third-party marks, icon sets, fonts or raster assets are incorporated. These original assets are provided under the repository's MIT license. Concept only, pending founder selection; no product resources are replaced. No trademark clearance or exhaustive similarity search is claimed.
