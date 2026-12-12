# Noesis Dark

Noesis Dark is a declarative built-in theme based on the approved 02-C Accent palette and editor mockup. Its manifest contributes `Noesis Dark` as `vs-dark`. The desktop and web packagers discover local manifests through `extensions/*/package.json`, including theme-only extensions. [Brand kit](BRAND_KIT.md) · [Approved editor mockup](approved/editor.png) · [Extension packager](../../../../build/lib/extensions.ts)

## Palette roles

| Token role | Workbench use |
| --- | --- |
| `applicationBackground` | Title bar, activity bar and regular or no-folder status bar. Also the dark label on primary buttons and the debugging status bar. |
| `editorBackground` | Editor, active tab, breadcrumbs, panel, terminal, minimap and peek content. |
| `sidebarBackground` | Explorer and sidebar, sidebar headers and inactive tabs. |
| `elevatedSurface` | Quick input, menus, notifications, inputs, dropdowns, editor widgets and inline chat. |
| `border`, `hover` | Neutral separators and hover surfaces. The secondary button uses the hover surface for its resting fill. |
| `primaryText`, `secondaryText`, `mutedText` | Main labels and selected rows, supporting labels and placeholders, then line numbers and comments. |
| `accent`, `focus`, `selection` | Steel-blue primary buttons and active indicators, lighter links and keyboard focus rings, dark blue-gray selections. |
| `error`, `warning`, `focus`, `success` | Distinct diagnostic and status roles. Red marks errors and removals, amber marks warnings and debugging, light blue marks information, and green marks success and additions. |
| Git decorations | Added `success`, modified `blueGray`, deleted `error`, untracked `focus`, conflicting `warning`, ignored `mutedText`. |
| `silver`, `blueGray` | Strings, numbers and types use silver. Keywords and operators use blue gray. Functions and variables stay close to editor text. TextMate and semantic rules share these roles. |
| Translucent overlays | Diff uses green and red tints. Search uses amber and reference matches use steel blue. The walkthrough uses the existing `editor.findRangeHighlightBackground` and `editor.findRangeHighlightBorder`, plus `editorInfo.foreground` for the gutter. |
| Chat | Neutral backgrounds and borders for requests, status elements and inline inputs. Steel-blue overlays for request bubbles, light-blue slash commands and semantic colors for changes and session status. |

Two draft editor selection overlays used RGB bases outside the token set. The active selection uses steel blue at 22% opacity. It composites to approximately `#27303D` on the editor, giving it more separation from the line highlight while keeping muted comments above 4.5:1 on the editor background. The inactive selection uses `mutedText` at the draft opacity. [Approved tokens](../../../../resources/noesis/brand/palette/tokens.json) · [Theme draft](../../../../resources/noesis/brand/theme/noesis-dark.draft-color-theme.json)

## Terminal ANSI

| Slot | Regular | Bright |
| --- | --- | --- |
| Black | `border` | `mutedText` |
| Red | `error` | `error` |
| Green | `success` | `success` |
| Yellow | `warning` | `warning` |
| Blue | `focus` | `focus` |
| Magenta | `silver` | `silver` |
| Cyan | `blueGray` | `blueGray` |
| White | `secondaryText` | `primaryText` |

The orchestrator decision on 2026-12-12 keeps the draft's regular values and gives each bright chromatic slot its regular value because the approved palette has one solid value per hue. Silver fills the magenta slot because the palette has no magenta. All ANSI slots are opaque.

## Computed contrast

Run `node --test test/noesis/scripts/theme-noesis.test.mjs` to recompute the ratios and verify them against the table. The test uses sRGB relative luminance, composites translucent backgrounds over the listed surface before measuring, and checks the unrounded ratios against 4.5:1. [Brand contrast reference](../../../../resources/noesis/brand/palette/contrast.csv)

| Text and surface | Ratio |
| --- | ---: |
| Editor text | 15.25:1 |
| Editor line numbers | 6.38:1 |
| Explorer text | 8.32:1 |
| Inactive tab | 8.32:1 |
| Breadcrumb | 8.62:1 |
| Title bar | 15.82:1 |
| Panel title | 8.62:1 |
| Status bar | 8.94:1 |
| Status bar while debugging | 10.81:1 |
| Status bar without a folder | 15.82:1 |
| Primary button | 6.57:1 |
| Primary button hover | 11.01:1 |
| Secondary button | 12.17:1 |
| Secondary button hover | 9.31:1 |
| Explorer selection | 9.31:1 |
| Unfocused explorer selection | 12.17:1 |
| Quick input selection | 9.31:1 |
| Menu selection | 9.31:1 |
| Input placeholder | 7.92:1 |
| Notification | 14.03:1 |
| Terminal text | 15.25:1 |
| Terminal selection | 7.60:1 |
| Inline chat text | 14.03:1 |
| Chat slash command | 6.48:1 |
| Walkthrough comment | 5.01:1 |
| Selected editor comment | 4.53:1 |

## Default theme

Noesis Dark is the default dark theme. A user without an explicit `workbench.colorTheme` gets it, and any theme the user has set is kept. Light, high contrast and OS-preference behaviour stay as upstream. The web default is still Light 2026, as upstream.

- `ThemeSettingDefaults.COLOR_THEME_DARK` is now `'Noesis Dark'`, the id contributed by `vscode.theme-noesis`. The new `COLOR_THEME_DARK_FALLBACK` is the upstream `'Dark 2026'`. See `src/vs/workbench/services/themes/common/workbenchThemeService.ts`. The defaults of `workbench.colorTheme` (desktop) and `workbench.preferredDarkColorTheme` follow this constant in `common/themeConfiguration.ts`, which needed no edit.
- The legacy ids `Experimental Dark` and `VS Code Dark` still migrate to `'Dark 2026'`, as upstream. A migration never writes `'Noesis Dark'` and never rewrites an explicit current id.
- Fallback lives in the new `src/vs/workbench/services/themes/common/noesisDefaultTheme.ts`. `findDefaultColorTheme` returns Noesis Dark, or Dark 2026 if Noesis Dark is disabled or removed. Startup and theme-removal handling in `browser/workbenchThemeService.ts` use it. If the default theme itself goes away while the setting is still default, Noesis shows the fallback without writing settings and switches back once the theme returns.
- The pre-load colours come from `NOESIS_DARK_INITIAL_COLORS` in `noesisDefaultTheme.ts`, copied from the theme JSON and kept in sync by a unit test.
- The main-process window background is `DEFAULT_BG_DARK = '#111215'`, the Noesis Dark `editor.background`. It is used before the renderer stores its own splash. See `src/vs/platform/theme/electron-main/themeMainServiceImpl.ts`.
- Tests: `src/vs/workbench/services/themes/test/common/workbenchThemeService.test.ts` covers the default, explicit settings, fallback and migration. `test/node/noesisDefaultTheme.test.ts` checks the manifest id and the colour sync.
- Not changed, because these files are outside the task scope: `product.json` `onboardingThemes` still lists Dark 2026. The web `workbench.html` dark-scheme background is still `#1f1f1f`. The generic `vs-dark` shell colours in the sessions and workbench bootstrap are still `#1E1E1E`.

## Known gaps

- ANSI black is a dark background swatch and has low raw contrast as text. Arbitrary ANSI foreground and background combinations depend on terminal output and its minimum contrast setting.
- Language providers and extension-contributed surfaces can supply further token rules, decorations and fallbacks. The checks cover the theme's declared values and representative text pairs.
- The real-app visual review remains with the orchestrator, including terminal rendering, stacked editor overlays and walkthrough playback. Default-theme activation is tracked in BRAND-04b.
