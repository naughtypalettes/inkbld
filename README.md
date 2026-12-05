# Ink Bleed

A browser editor for the four-slide **Ink Bleed** Instagram carousel by madebyamar. It is plain HTML, CSS and JavaScript, so there is no build step.

## Features

- **Carousel**: drag or flick between the four slides, or use the arrow keys and the spread map. The slide is drawn at the screen's full device resolution.
- **Adjust**: exposure, contrast, saturation, hue, warmth, black & white, sepia, blur, vignette and grain, plus presets.
- **Crop & rotate**: 4:5, 3:4, 1:1 and 9:16 ratios. You can pan, pinch-zoom, straighten, rotate by 90° and flip.
- **Scramble**: shuffles the spread into tiles. Tile shapes are grid, strips, bands, hex, triangles, circles and diamonds.
- **Stylize**: dither, halftone (including CMYK) and ASCII filters, plus glitch filters (RGB split, slice, VHS, pixel sort and corrupt).
- **Text & stickers**:
  - Text layers in six fonts. Each has six styles (plain, shadow, outline, box, neon, glitch), alignment, all caps, a size, letter spacing and a colour.
  - 15 vector stickers, emoji, and your own images.
  - Move a layer by dragging it, resize it with the corner handle, rotate it with the top handle, or pinch it with two fingers. Layers snap to slide centres and can be duplicated, restacked or deleted.
  - Keyboard: arrow keys nudge a layer, Delete removes it, Ctrl+D duplicates it.
- **Animate**: pan, shuffle, glitch, zoom and hue-cycle loops. Export them as MP4 (WebCodecs + [mp4-muxer](https://github.com/Vanilagy/mp4-muxer)) or as WebM where MP4 isn't available.
- **Export**: PNG or JPEG of the current slide, all four slides, or the full spread, at 1× (1080 px) or 2×.
- Undo/redo, hold to compare with the original, and your edits are saved in the browser.

The preview, still exports and video frames all go through the same canvas pipeline, so what you see is what you export.

## Run it

Exporting reads canvas pixels, which browsers block on `file://` pages. Serve the folder over http instead:

```sh
npx serve .            # or: python -m http.server
```

Then open the URL it prints. GitHub Pages works too: turn on Pages for the `main` branch and open `index.html`.

## Install as an app

The app installs as **INK BLD**. It is a Progressive Web App. Open it over https (GitHub Pages works) in Chrome and choose **Install app** (desktop) or **Add to Home screen / Install app** (Android) from the ⋮ menu. On iPhone, use Safari's Share → Add to Home Screen. Once installed it opens full screen and works offline; only the fonts and the MP4 muxer need a first online visit to be cached.

The icons in `icons/` and `favicon.ico` are cut from the INK BLEED wordmark in `assets/ink-bleed-8640.jpg` by `scripts/make-icons.py` (needs Pillow). If you change the app's files, bump `VERSION` in `sw.js` so installed copies update.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Layout and controls |
| `styles.css` | Styles, including the phone layout (≤ 820 px) |
| `app.js` | Carousel: fit, drag, snap, spread map |
| `editor.js` | Edit state, history, the render pipeline (adjust, crop, scramble, stylize) and export |
| `fx.js` | Halftone and glitch filters |
| `overlays.js` | Text and sticker layers |
| `animate.js` | Animation preview and video export |
| `assets/ink-bleed-8640.jpg` | Artwork: the Figma render upscaled to 8640 × 2700 |
| `manifest.webmanifest`, `sw.js` | App manifest and service worker (install + offline) |
