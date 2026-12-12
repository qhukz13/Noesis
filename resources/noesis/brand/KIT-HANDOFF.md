# Noesis · 02-C Accent

The approved master is [logos/accent.svg](logos/accent.svg). Its two paths and fills come directly from Round 02. Use the SVGs as editable sources. Keep both paths together and retain their viewBox. [Identity guidance](guidelines/USAGE.md) covers placement.

## Asset map

| Context | Source | Integration |
|---|---|---|
| Desktop launcher | icons/near-black/noesis.svg | Recommended default. Choose a matching PNG for each raster slot. For 16 and 24 use the supplied small exports. |
| Linux desktop | icons/near-black/ | Supply square PNGs to matching hicolor size directories and SVG to scalable/apps. Keep the desktop entry icon basename in sync. |
| Browser tab | icons/near-black/noesis-small.svg | Use the 16 px PNG for fallback. The tile protects the platinum half on a white tab. |
| Dark toolbar or walkthrough | logos/accent.svg | Use at 16–24 px. For inherited monochrome states use white on dark or black on light. Give actionable icons accessible labels. |
| Welcome or About | wordmarks/horizontal-dark.svg | The suffix names the background. Use compact-dark for tight areas and the light counterpart for light backgrounds. |
| README | github/header-dark.svg and header-light.svg | Use the picture snippet below. Both headers contain outlined text and their own background. |
| Design review | mockups/applications.png and theme/editor.png | Static branding mockups. All code, test output and walkthrough content are illustrative. |
| Palette | palette/tokens.json | Flat sRGB hex tokens. Apply roles by name and consult contrast.csv for text pairs. |
| Type | typography/ | Install the included fonts locally to edit live mockup text. Wordmarks and GitHub assets require no font loading. |

## README example

Adjust the paths to the future asset location. Keep the alternative text when the tagline appears only inside the image.

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="github/header-dark.svg">
  <img src="github/header-light.svg" alt="Noesis — AI writes code. Humans should still understand it." width="840">
</picture>
```

## Theme preview

[The draft](theme/noesis-dark.draft-color-theme.json) contains workbench colors and TextMate scopes. In an isolated test extension, register it through contributes.themes with uiTheme set to vs-dark and path pointing to the draft file. Follow the [theme guide](https://code.visualstudio.com/api/extension-guides/color-theme) and [color reference](https://code.visualstudio.com/api/references/theme-color). Test semantic highlighting, selections, focus rings, terminal colors, high contrast and platform font fallback on the intended Code - OSS revision. The walkthrough, source decoration and model selector are illustrative UI. They require separate product support. A color theme alone cannot create them.

The package is separate from the product. No application changes, platform installers or operating-system icon bundles are included. Before shipping, review the desktop container and UI direction, then test packaged icons on real launchers at normal and fractional scaling.
