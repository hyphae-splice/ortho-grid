# Orthographic Grid Mapper

Load a 3D object (STEP, IGES, STL, OBJ, PLY or GLB) and draw it as a grid of hidden-line views. By default the object tumbles through evenly spread orientations, each view turning a little from its neighbours like a wave, drawn with two pens: copper visible lines, with black hidden-line dots plotted on top. You can also pick and rearrange views by hand, make a workshop-style engineering sheet, and export a PNG or a plotter-ready SVG.

**▶ Try it live: [hyphae-splice.github.io/ortho-grid](https://hyphae-splice.github.io/ortho-grid/)**. Nothing to install, and your files stay in your browser.

## Run it locally

Everything the app needs, including three.js and the STEP reader, is in this repository, so it works offline. The built app is committed in `dist/`, so there is nothing to build just to run it. Browsers won't load JavaScript modules from a file opened directly, so serve the folder:

```
python3 -m http.server 8000
# then open http://localhost:8000
```

## Develop

```
npm install
npm run build        # bundles src/ into dist/ and updates index.html and sw.js
```

Open `http://localhost:8000/?dev` to run the unbundled sources from `src/` without building. Dev mode draws on the main thread, because background workers can't use the page's import map. After changing default settings, regenerate the image shown on a first visit with `node tools/make-first-paint.mjs`.

## What it does

**Grid mappings**
- **Tumbling orientations** (default): evenly spread 3D orientations, so the object turns over and over, with symmetric repeats folded out. *Tumble range* limits how far the top can turn away from you; 180° allows anything.
- **Unique viewpoints**: evenly spread camera directions with the object kept upright.
- **Two-axis rotation sweep**, **camera orbit**, **24 right-angle orientations** and **random orientations**.
- **Engineering sheet**: front, top and side views aligned as on a workshop drawing, plus an isometric view, a border, a title block, the first- or third-angle projection symbol and overall dimensions (millimetres for STEP files).

**Arrangement.** Tumbling, unique and random grids are arranged so each view sits next to the ones most like it. For tumbling, that reads as a wave.

**Pens.** Style presets (copper and black dots, black ink, black and red, blueprint), or set the visible pen, hidden pen and paper colours yourself. The hidden-line pen can plot last, on top of the visible lines, as in the reference plots; engineering sheets always draw visible lines on top. Dot size and spacing are adjustable.

**Hand curation.** Click any view to open it large, then drag to rotate it (Shift-drag to roll), level the horizon or snap to 15°. Put the result in that cell, or remove the view. Drag one view onto another to swap them. Your first edit turns the grid into **Your arrangement**, which supports undo (Ctrl/Cmd+Z), automatic arranging and discarding.

**Projections.** Orthographic, cabinet oblique, cavalier oblique and perspective.

**Line work**
- STEP and IGES files are drawn from the CAD model's own face boundaries, with tangent edges optional.
- Curved surfaces get smooth outline curves.
- Hidden lines can be dotted, dashed, faint or removed.
- Optional hatching or cross-hatching shades faces turned away from the light.

**Plotter-ready SVG.** One numbered layer per pen in plotting order, for AxiDraw and Inkscape. Lines are joined into continuous paths and ordered to cut pen-up travel (typically 85–95% less). Dashes and dots can be turned into real pen strokes.

## Speed

- **One round trip to start.** The app is bundled into three files, and `<link rel="modulepreload">` hints let the browser fetch them all at once. File readers, the ray tracer and the STEP reader are separate chunks that load only when needed.
- **Instant first paint.** The page shows the last finished sheet straight away (saved in the browser), or a shipped image on a first visit, and swaps in the live drawing when it's ready.
- **Background workers.** Views are drawn in parallel on Web Workers, each with its own WebGL context (OffscreenCanvas). There is a main-thread fallback where workers aren't available.
- **Batched GPU passes.** Many views render into one atlas and are read back once, instead of one readback per view.
- **Fast, then exact.** The ray tracer starts loading as soon as a model is chosen. If it's ready in time the grid is drawn once with exact hidden lines; otherwise a fast pass shows first and an exact pass follows.
- **STEP reader.** The 7.6 MB reader starts downloading when you reach for *Open CAD file* or drag a file in, and compiles while it streams.
- **Service worker.** Built files and libraries are cached for instant repeat visits and offline use.

Measured on a throttled slow 4G connection (150 ms round trip, 1.6 Mbps) against v2, first visit: a sheet is visible at 1.3 s instead of 2.3 s, the full grid is done at 2.8 s instead of 3.0 s despite more work, and 253 KB is downloaded instead of 344 KB.

## How it works

| File | What it does |
| --- | --- |
| `src/model.js` | Loads files, welds vertices, repairs winding, finds CAD face boundaries, computes smooth normals and detects symmetries |
| `src/hlr.js` | Hidden-line removal, batched into GPU atlases |
| `src/engine.js`, `src/worker.js` | Worker pool with a shared job queue, and the main-thread fallback |
| `src/views.js` | Viewpoint and orientation generators, symmetry folding, drawing fingerprints, wave arrangement |
| `src/plot.js` | Path joining, travel-minimising ordering, dash baking |
| `src/sheet.js` | Grid and engineering-sheet layout, title block, dimensions, canvas and SVG output |
| `src/app.js` | Interface, render pipeline, curation, inspector, export, first paint |

**Hidden lines.** Each view is rendered into a depth buffer. The candidate lines are boundary edges, CAD face boundaries (or, for meshes, creases sharper than the feature angle), and outline curves where the smooth surface turns edge-on. Each line is sampled against the depth buffer. In **Exact** mode, every change between visible and hidden is then checked with ray tests against a bounding-volume hierarchy and pinned down by bisection.

**No repeats.** The app finds the object's symmetries by testing the 48 axis swaps and flips against its vertices. Orientations (or viewpoints) are spread by farthest-point sampling, with distances measured after folding by those symmetries, plus mirror images if you choose. Each finished drawing is also compared with those already placed, and matches are skipped.

**Wave arrangement.** Simulated annealing over cell swaps minimises the difference between neighbouring cells. It mostly weighs how far apart the orientations are, plus a little of how different the drawings look, and keeps the best of two runs.

## Testing

`tools/smoke-test.mjs` drives the built app in headless Chrome with all outside network access blocked. It exercises every mapping, projection, pen style, shading mode, the inspector, curation and undo, SVG layers, a STEP file and the single-threaded fallback, and writes screenshots to `tools/out/`.

```
python3 -m http.server 8124 &
CHROME=/path/to/chrome node tools/smoke-test.mjs path/to/part.step
```

## Licence

MIT, see [LICENSE](LICENSE). Bundled libraries in `vendor/` keep their own licences: three.js and three-mesh-bvh are MIT, and occt-import-js and Open CASCADE are LGPL-2.1.
