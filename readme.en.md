# plist-split-image 2.0.0

**Author:** Boyce Lig  
**Version:** 2.0.0  
**Editor requirement:** Cocos Creator >= 3.8.3  
**Verified environment:** Windows / Cocos Creator 3.8.8

A Cocos Creator editor extension for slicing PNG / JPG sprite sheets, aligning animation frames, and exporting PNG / PLIST atlases.

[简体中文](README-zh-CN.md) · [Issues / commercial licensing](https://github.com/BoyceLig/plist-split-image/issues) · [License](LICENSE)

![Source grid, overlap preview, and animation playback](docs/screenshots/01-overview.png)

## Features

- Split a sprite sheet by rows and columns, with crop margins and transparent outer padding.
- Drag red dividers to adjust individual column widths and row heights; fine-tune with arrow keys or restore equal spacing.
- Pick a matching alignment point in each frame. Trim transparent margins and align visible content without forcing the point to the center.
- Set edge padding and optionally use power-of-two frame sizes. Keep the final atlas tightly packed to its actual rows and columns.
- Zoom with the mouse wheel and pan by holding the middle mouse button in the fixed-size upper preview.
- Compare overlapping frames and play the animation side by side, with adjustable opacity, frame rate, and playback order.
- Export individual PNG frames or an `_aligned.png` texture with a matching `.plist`. Preserve the source image, save beside it, and refresh Cocos assets.

## Installation

Use Node.js 18 or later to install dependencies and build the extension. From your Cocos project root:

```bash
git clone https://github.com/BoyceLig/plist-split-image.git extensions/plist-split-image
cd extensions/plist-split-image
npm ci
```

Refresh and enable the extension in Cocos Creator's Extension Manager, then open **Extension -> plist-split-image**.

Alternatively, use **Code -> Download ZIP**, extract the repository into your project's `extensions/plist-split-image` directory, and run `npm ci` there. Avoid an extra nested folder: `package.json` must sit directly inside the extension directory.

Compiled `dist` files are included. Building is necessary after editing TypeScript source.

## Quick start

1. Open **Extension -> plist-split-image** in Cocos Creator.
2. Drag in a PNG / JPG from Cocos assets or your file manager. Texture2D and SpriteFrame sub-assets are also supported.
3. Set rows and columns, then drag the red dividers if equal-sized cells crop the artwork.
4. Choose alignment points and edge padding when needed. Use the mouse wheel to inspect details.
5. Check the overlap and animation previews, then export frames or an atlas.

The original image remains unchanged. Atlas export creates only `<name>_aligned.png` and `<name>.plist`; the PLIST references the aligned texture.

See [the detailed Chinese guide](README-zh-CN.md) for controls and output behavior.

## Panel language

The **Language** dropdown at the top defaults to **Follow Cocos**: Simplified and Traditional Chinese editor languages both use Simplified Chinese; all other editor languages use English. Select **简体中文** or **English** to override the panel language. The choice is remembered when you reopen the panel and does not change Cocos Creator's language.

Buttons, tooltips, preview information, validation errors and export messages use the existing `i18n/zh.js` and `i18n/en.js` dictionaries. Switching languages preserves the loaded image, grid, alignment points, undo history, zoom, pan and playback state.

## Remember panel options

Rows, columns, all four crop margins, edge padding, power-of-two frame sizes, playback order, FPS and per-frame opacity are saved automatically in the panel browser's `localStorage`. Reopening starts with the last valid values, even before an image is loaded; the restored FPS is also applied to the player. Blank or invalid intermediate edits do not overwrite the last valid value.

These options are stored as a small JSON record for each Cocos project, under a key beginning with `plist-split-image.options.v1:`. The language selector keeps its existing `plist-split-image.language` preference. The extension does not write these preferences into project files or Cocos Profile settings, and does not clear them on exit. They remain until this browser storage is cleared. In the panel's developer tools, see **Application → Local Storage** to inspect them.

Image files, image paths, pixel data, picked alignment points, custom dividers and preview view state are not stored. Reopen the panel and drop an image to continue with the retained options.

## Screenshots and controls

Screenshots show the actual panel code running in a standalone preview host. Cocos window borders and native button styling may differ. The artwork is for demonstration and is not licensed as a reusable art asset.

### Adjustable dividers

![Drag dividers to change individual cell sizes](docs/screenshots/02-custom-grid.png)

Vertical dividers change column widths; horizontal dividers change row heights. Dividers cannot cross, and each cell retains at least 1 px. Changing row / column counts or crop margins resets the grid and reference points. Moving a divider preserves source-image point positions where possible and clears only points that leave their cells.

### Per-frame reference points

![Align six reference points and set transparent padding](docs/screenshots/02-alignment.png)

Choose **Pick Alignment Points**, then click the same feature in every frame, in any order. The first pass ends automatically when all frames have points. Choose **Adjust Alignment Points** to keep adjusting points until you click **Finish Picking**. Export is enabled once every frame has a point. Right-click a cell to clear its point. With the upper preview focused, Ctrl+Z undoes point placement, relocation, arrow-key nudges, right-click removal, and restoring default alignment. Loading another image or changing rows, columns, crop margins, or dividers clears point history; zooming and panning preserve it. Reference points coincide without being forced into the center of the output frame, reducing unnecessary transparency.

### Fixed-canvas zoom

![Zoom the source image without resizing the preview canvas](docs/screenshots/03-zoom.png)

Wheel up to zoom in and down to zoom out, from **10% to 3200%**, anchored near the cursor. Content outside the viewport is clipped. Hold the middle mouse button and drag to pan. Press Esc during a pan to cancel it, or click **Fit Canvas** to reset zoom and position. The lower previews and exported pixels are independent of the upper zoom level.

### Export and playback

![Completed atlas export and animation inspection](docs/screenshots/04-export.png)

Playback supports **1–120 FPS**, defaults to 12 FPS, and offers row-first and column-first orders. Playback settings and overlap opacity affect previews only; they do not reorder or modify exported assets.

## Output files

For an input named `flower.png`, atlas export produces this file relationship:

```text
flower.png             original input; unchanged
flower_aligned.png     newly generated aligned texture
flower.plist           metadata referencing flower_aligned.png
```

**Use the PLIST together with the aligned PNG.** No extra original-backup image is created. Repeated exports start from the loaded source, without accumulating padding, and overwrite previous outputs with the same names.

Individual slicing creates `flower_0_0.png`, `flower_0_1.png`, and so on. Row and column indices start at zero. All files are saved beside the input. For inputs outside the current project's `assets` directory, inspect results in your system file manager.

## Padding and power-of-two sizing

Custom alignment computes the common visible-pixel bounding rectangle after all reference points coincide, then adds padding:

- **Power-of-two disabled:** padding is exact. Content measuring 23 × 35 px plus 3 px on each side produces a 29 × 41 px frame.
- **Power-of-two enabled:** choose the closest feasible power-of-two frame size that preserves all visible content. Transparent padding may increase or decrease; opposite sides differ by at most 1 px.
- **The full atlas stays tightly packed:** six 512 × 512 frames in one row produce a 3072 × 512 atlas, without trailing expansion to 4096 pixels.

Padding and power-of-two options apply to custom reference-point alignment; ordinary slicing keeps each cell's actual size. The panel reports actual frame dimensions and padding before export.

## Keyboard shortcuts

| Context | Action |
| --- | --- |
| Selected point / divider | Arrow keys: 1 px; Shift + Arrow keys: 10 px |
| Upper preview focused | Ctrl+Z: undo the last point edit |
| Cell with a reference point | Right-click: clear that cell's point |
| Dragging a divider | Esc: cancel the current drag |
| Upper preview focused | + / -: zoom; 0: fit |
| Middle mouse button held | Drag to pan; Esc cancels the current pan |
| Reset equal cells | Click 恢复均分 |
| Clear custom alignment | Click 恢复默认对齐 |

## FAQ

**Why is the reference point off-center?** Alignment preserves a common reference point while reducing transparent space; symmetric margins are unnecessary.

**Why did the padding change?** Power-of-two mode treats your input as a target and may adjust transparent margins to fit a feasible frame size. Actual values are shown in the panel.

**Export succeeded, but files are missing in Cocos.** Check the displayed directory. Outputs are always beside the input; files outside the current project's assets directory require your system file manager.

**Is this needed at game runtime?** No. This is an editor extension; the exported PNG / PLIST files are ordinary assets.

**Are other systems verified?** Only Windows / Cocos Creator 3.8.8 has been verified so far.

## Development

```bash
npm ci
npm run build
npm test
```

Reload the extension in the Cocos Extension Manager after updating it.

| Directory | Contents |
| --- | --- |
| `source` | TypeScript implementation |
| `dist` | Compiled entry point and panel modules |
| `static` | Panel HTML and CSS |
| `i18n` | Extension metadata translations |
| `tests` | Grid, alignment, and zoom-coordinate tests |
| `docs/screenshots` | Documentation screenshots |

Keep `dist` synchronized with source when contributing.

## License and commercial use

Copyright © 2026 **Boyce Lig**.

This project uses the **[PolyForm Noncommercial License 1.0.0](LICENSE)**. Use, modification, and distribution are permitted for the purposes defined in that license, subject to its terms. **Commercial use requires separate authorization from the author.**

For commercial licensing, contact the author through [GitHub Issues](https://github.com/BoyceLig/plist-split-image/issues). Third-party dependencies retain their own licenses; this software license does not grant separate rights to screenshot artwork. See `LICENSE` and `NOTICE`.
