# Open lens

An incomplete circular lens is paired with a separate square fragment. The circle suggests an expanding view of a system; the square stays concrete, like a source range brought into focus. The deliberately open quadrant makes this an act of discovery rather than a closed seal of certainty. Curved and rectilinear geometry give it a softer character than the other proposals.

## Palette and contrast

| Role | Hex | Contrast |
| --- | --- | --- |
| Primary / light-surface symbol | `#6651B8` | 6.12:1 against white |
| Dark-surface symbol | `#C3B4FF` | 8.97:1 against #1E1E1E |
| App tile | `#22282D` | 8.01:1 against its symbol |
| Tile edge | `#71808C` | 4.10:1 against #1E1E1E; 4.06:1 against white |
| Light / dark surfaces | `#FFFFFF` / `#1E1E1E` | Theme contexts |

Ratios use the WCAG relative-luminance formula. Both theme-specific symbol pairings exceed 3:1 for meaningful non-text graphics and 4.5:1 for normal text; logos themselves are exempt from the text contrast requirement. Use the designated dark variant on dark surfaces, rather than the primary ink. The tile edge keeps the dark tile discernible on a dark desktop. These are contrast calculations, not a claim of full accessibility conformance.

## Scaling and assets

The main drawing is used at 16, 24 and 32 px. The ring is 2, 3 and 4 px thick respectively; the detached square is 3, 4.5 and 6 px. Curved edges naturally antialias, while the quadrant stays open. At 16 px the app tile has a 1.5 px ring, making it softer than Source span.

All SVGs have a viewBox and transparent surroundings. The app tile includes transparent corner padding and scales to 512 px without raster content. `symbol-on-dark.svg` and `symbol-on-light.svg` contain foreground artwork only; the preview supplies the named background. `mono.svg` uses currentColor: inline it to inherit a host color (an SVG loaded through img does not inherit page color). The preview inlines monochrome specimens.

The lockup uses the generic `system-ui, sans-serif` stack, with no embedded or downloaded fonts. Its 272 × 64 canvas gives the wordmark 194 units of horizontal room from x=78, including generous fallback-font clearance. The standalone wordmark defaults to #22282D for a light background; the preview explicitly overrides currentColor to white on dark surfaces and switches the symbol to its pale palette counterpart. Wordmark metrics still vary by platform; no fixed font is required to use this concept.

## Provenance and status

Original geometric SVG artwork drawn for Noesis BR-02; no third-party marks, icon sets, fonts or raster assets are incorporated. These original assets are provided under the repository's MIT license. Concept only, pending founder selection; no product resources are replaced. No trademark clearance or exhaustive similarity search is claimed.
