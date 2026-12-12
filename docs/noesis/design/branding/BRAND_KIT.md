# Noesis brand kit · 02-C Accent

The founder approved Astra’s **02-C Accent** as the final Noesis identity on **2026-12-12**. The kit is the source of truth. The approved master is `logos/accent.svg`.

The earlier [concepts](concepts/) and [Round 2 concepts](concepts-r2/) are superseded and kept for history only.

## Inventory

Asset paths are relative to `resources/noesis/brand/`. The `approved/` paths are relative to this document. The uses below come from the kit handoff and usage guide. [Kit handoff](../../../../resources/noesis/brand/KIT-HANDOFF.md) · [Usage guide](../../../../resources/noesis/brand/USAGE.md)

| File | Purpose and intended use |
| --- | --- |
| `logos/accent.svg` | Approved two-color master for dark toolbars and walkthroughs at 16–24 px. |
| `logos/white.svg` | White single-ink mark for inherited monochrome states on dark surfaces. |
| `logos/black.svg` | Black single-ink mark for inherited monochrome states on white or off-white surfaces. |
| `logos/silver.svg` | Silver single-ink mark for secondary placements. |
| `logos/blue-gray.svg` | Blue-gray single-ink mark for quieter placements. |
| `icons/near-black/noesis.svg` | Default desktop launcher tile. Use as the scalable Linux application icon. |
| `icons/near-black/noesis-small.svg` | Small tile with reduced inset for browser tabs. |
| `icons/near-black/noesis-16.png` | 16 px launcher tile for matching raster slots, including Linux hicolor. Uses the small-size artwork. Also the browser tab fallback. |
| `icons/near-black/noesis-24.png` | 24 px launcher tile for matching raster slots, including Linux hicolor. Uses the small-size artwork. |
| `icons/near-black/noesis-32.png` | 32 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-48.png` | 48 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-64.png` | 64 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-128.png` | 128 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-256.png` | 256 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-512.png` | 512 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/near-black/noesis-1024.png` | 1024 px launcher tile for matching raster slots, including Linux hicolor. |
| `icons/graphite/noesis.svg` | Alternative launcher tile for dark environments that need more separation. |
| `icons/graphite/noesis-small.svg` | Reduced-inset graphite alternative for small slots in dark environments. |
| `icons/standalone/noesis.svg` | Untiled accent mark for known dark surfaces. |
| `wordmarks/horizontal-dark.svg` | Outlined horizontal signature for Welcome or About on dark backgrounds. |
| `wordmarks/compact-dark.svg` | Outlined compact signature for tight Welcome or About layouts on dark backgrounds. |
| `wordmarks/wordmark-dark.svg` | Outlined name-only artwork for dark backgrounds. |
| `github/header-dark.svg` | GitHub README header for dark appearance with outlined text and its own background. |
| `wordmarks/horizontal-light.svg` | Outlined horizontal signature for Welcome or About on light backgrounds. |
| `wordmarks/compact-light.svg` | Outlined compact signature for tight Welcome or About layouts on light backgrounds. |
| `wordmarks/wordmark-light.svg` | Outlined name-only artwork for light backgrounds. |
| `github/header-light.svg` | GitHub README header for light appearance with outlined text and its own background. |
| `palette/tokens.json` | Canonical sRGB tokens for future interface styling by role. |
| `palette/contrast.csv` | Contrast reference for selecting solid text and background pairs. |
| `theme/noesis-dark.draft-color-theme.json` | Draft workbench colors and TextMate scopes for an isolated theme preview. |
| `USAGE.md` | Kit placement, sizing and interface rules for future brand integration. |
| `KIT-HANDOFF.md` | Kit asset map and integration guidance for launchers, workbench, README and theme preview. |
| `approved/editor.png` | Static editor study for design review. |
| `approved/applications.png` | Static application mockups for design review. |
| `approved/identity.png` | Identity reference sheet for mark and wordmark placement. |
| `approved/icons.png` | Icon proofs for reviewing tile variants and size legibility. |

For Linux packaging, match PNG sizes to the hicolor directories, place the launcher SVG in `scalable/apps` and keep the desktop entry icon basename in sync. The copied kit documents retain their original kit-relative links.

## Palette

The flat sRGB hex tokens are copied from [tokens.json](../../../../resources/noesis/brand/palette/tokens.json).

```json
{
  "applicationBackground": "#0C0D10",
  "editorBackground": "#111215",
  "sidebarBackground": "#151619",
  "elevatedSurface": "#191B20",
  "border": "#303238",
  "primaryText": "#E5E8ED",
  "secondaryText": "#ABB0BB",
  "mutedText": "#9197A2",
  "accent": "#7399C6",
  "hover": "#25272C",
  "selection": "#293B50",
  "focus": "#A6C6EB",
  "success": "#9FC5AD",
  "warning": "#DCBD88",
  "error": "#E39B99",
  "silver": "#CAD0D9",
  "blueGray": "#A5B9CF"
}
```

## Usage

- Keep both master paths together, preserve the viewBox and leave the central channel transparent. Use the symbol at **16 px or larger**, the horizontal signature at **112 px wide or larger**, and the compact signature at **96 px wide or larger**. Use the symbol alone below the signature minimums.
- Reserve **¼ of the square symbol box** on each side of a freestanding mark or signature. Supplied tiles and compact toolbars use their own internal spacing. Keep the tile mask as supplied.
- Use the supplied variants. Do not recolour, reverse the fills, stroke, stretch, rotate, fill the channel, change corner radii or add glows or shadows. Never place platinum on white. Keep the wordmark artwork intact.
- Use neutral surfaces for large areas and steel blue for active indicators and primary actions. Use dark text on filled steel-blue buttons, primary text on selections and the lighter focus color for links and keyboard focus. Pair status colors with text or an icon. Aim for at least 4.5:1 for normal text and give actionable icons accessible labels.

## Typography and licence

Inter and IBM Plex Mono use the SIL Open Font License 1.1. Font files are not bundled. The app will use system fonts. The wordmarks and GitHub headers use outlined text and require no font loading.

## Implemented surfaces

- The Welcome header uses the product name in system type, the standalone accent mark in dark themes, and the localized Noesis tagline.
- Browser and desktop About dialogs display the localized tagline alongside the version details and Code - OSS attribution. About’s Copy action preserves the existing diagnostic text. The custom About dialog uses the near-black icon tile across themes.
- BRAND-03a integrated the platform icons and the in-app mark.

## Not implemented by design

- The “Ask about these lines…” input, “Model / Auto” selector and “Current path” panel are illustrative mockup features. They are not current functionality.
- Mockup code, test output and walkthrough content are illustrative.
- Platform packaging, README headers and theme registration are tracked in their respective integration tasks.

## SHA-256

Output from `sha256sum`, with paths relative to the repository root.

```text
359e1b7062b70f79c65c02aca20a402183fa31c4ddbecc0070ea8228f038345b  docs/noesis/design/branding/approved/applications.png
1a5f4a3ad69eddf3fc4d52b1d6f1fa3fbd8106819b70b1ca2788f9d87cf9f0dc  docs/noesis/design/branding/approved/editor.png
c1f1ca0403bb6b9e9ee0d1a4698fbf80b7b58e43fb1fd6a998db57829a383ec9  docs/noesis/design/branding/approved/icons.png
4169e495df9814fc8ca7d2c4ecd566e515a4297cd904f36c3342fb5ccd722a86  docs/noesis/design/branding/approved/identity.png
50626b6486c6470063748d9690d828fb80fe7c8679c1176fa780bc44dd45db1c  resources/noesis/brand/KIT-HANDOFF.md
0a00490e5b28f8227aaf20a8108461a61e26f2eab8a7047d9143f71bec9ca2e9  resources/noesis/brand/USAGE.md
9f809f1ee18add6f5dcd8c81c6d25d8a2129cba2e85e20902d4bfc0b3f8a8ef9  resources/noesis/brand/github/header-dark.svg
976e4fc0344fbd096e3c69c6c92581092681b01ed7016e698e5a06407ccfc488  resources/noesis/brand/github/header-light.svg
eed60c44572b98d006ac50697888682ccec68079f650382e8506c69024e22556  resources/noesis/brand/icons/graphite/noesis-small.svg
0c3d5cdf71660dacfb7472b377e88813c7760019e4ee96de33764272c51f95e2  resources/noesis/brand/icons/graphite/noesis.svg
581d1d2c3bb6d0247c1970e0fe6fbc2ce309716cb6c3ad10299b472c5010d414  resources/noesis/brand/icons/near-black/noesis-1024.png
4934d2c79166f56941a73691fdf63b92f894c3ebed689acbdcdd56c2cd50499d  resources/noesis/brand/icons/near-black/noesis-128.png
f58f5221fc0e599f46437e5c3314ea7ef0f0cd2f6a0bd62bfbe013225f36a9a9  resources/noesis/brand/icons/near-black/noesis-16.png
95260ae50696e81bceb0956a8790b94286eaac61308a52116e8002a45ea53805  resources/noesis/brand/icons/near-black/noesis-24.png
5fb0a3556dd01f5b34712b8a91613633637785fa287cd9eb26caaf30caa41dd7  resources/noesis/brand/icons/near-black/noesis-256.png
bbcf5c006f7b2db971deeccb365680089ad0f5ab157e4a31380b97e72b319fb0  resources/noesis/brand/icons/near-black/noesis-32.png
2e0d2ed2e52ccadf2397bf57d6533a252fbe137f6d72bde8ed08d589362af13a  resources/noesis/brand/icons/near-black/noesis-48.png
eb2de25c78423a0b184f267a6fd88e3a2d79373190c12540f026cdbc4f05c8d6  resources/noesis/brand/icons/near-black/noesis-512.png
3c24b136f97828c67ec75c421f619f715a066ecccf2a8de844e3140da64a2c66  resources/noesis/brand/icons/near-black/noesis-64.png
a07fc9a1b5d532905783fc7847b68bff945b5282e4a4bc28aa76ba1688a4ffd9  resources/noesis/brand/icons/near-black/noesis-small.svg
2658c8aac5e137fcf10a2dbc80a452638e7f642994a35bd8c0bfd8c5297f3c13  resources/noesis/brand/icons/near-black/noesis.svg
b6d5f505405076d85298bbf6a3c4853379fc32a35f8ac2e678de09e2cb6991e3  resources/noesis/brand/icons/standalone/noesis.svg
b6d5f505405076d85298bbf6a3c4853379fc32a35f8ac2e678de09e2cb6991e3  resources/noesis/brand/logos/accent.svg
e33fa57e3378accfca7fc99d74cc03a69c184e047d9e3da3954b416395746261  resources/noesis/brand/logos/black.svg
1faed19d44c02c4560d6f06c4d5bcbf9e2adb124d354deab196e8287f3b33e7a  resources/noesis/brand/logos/blue-gray.svg
8cb1f5889e038783a1376802c3af0393a24b8607bba412737f6fd7321d3c092f  resources/noesis/brand/logos/silver.svg
2e3054d8b817aa87db87912d59268b971fb15315434b1c159165670bcc257c27  resources/noesis/brand/logos/white.svg
1c90af84802d44b0ca16ae6212eeced8e662fdf80019e749e7e8db92cef961c9  resources/noesis/brand/palette/contrast.csv
aa9193a85b0ed2f70dc7a27a0e3fb03268d1df4305adaa97b6bd42380208c48d  resources/noesis/brand/palette/tokens.json
ce6c0bb5fb27865811b359080686826355567cc1fab6e62d061fb016c202a3c3  resources/noesis/brand/theme/noesis-dark.draft-color-theme.json
958dd0eef651de39845c5ddf870ad35c971da6383e3337190dfe12ff733acb70  resources/noesis/brand/wordmarks/compact-dark.svg
494fbb603bc025ae677b71a63aee2e7554f4ff64062c3da1ce34f021944cb37b  resources/noesis/brand/wordmarks/compact-light.svg
0cb617dc72c5aee35ad333aac5b76bc544aa84219912dd02b8a3209a9eeb3b81  resources/noesis/brand/wordmarks/horizontal-dark.svg
f546dc4dd39a22139f8806c964aeb92a1202d2488d4a14ad3c8dd2f200561769  resources/noesis/brand/wordmarks/horizontal-light.svg
1f5dd8536b3f72fda130076c0ebf2673471654e5094e67052f6ebb1d8d9880da  resources/noesis/brand/wordmarks/wordmark-dark.svg
64b810e234126884cff4110ae7a7583e1ea06f94c44ff897ef22e1ec902790f0  resources/noesis/brand/wordmarks/wordmark-light.svg
```
