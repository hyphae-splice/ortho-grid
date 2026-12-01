# Orthographic Grid Mapper

Load a 3D object (STEP, IGES, STL, OBJ, PLY or GLB) and draw it as a grid of hidden-line views: every view distinct, similar views side by side. Pick and rearrange views by hand, make a workshop-style engineering sheet, and export a PNG or a plotter-ready SVG.

**▶ Try it live: [hyphae-splice.github.io/ortho-grid](https://hyphae-splice.github.io/ortho-grid/)**. Nothing to install, and your files stay in your browser.

## Run it locally

Everything the app needs, including three.js, fonts and the STEP reader, is in this repository, so it works offline. Browsers won't load JavaScript modules from a file opened directly, so serve the folder:

```
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static host works too.

## What it does

**Grid mappings**
- **Unique viewpoints** (default): evenly spread camera directions. It starts from the 26 standard views (6 faces, 8 corners, 12 edges) and folds out views that would look the same because of the object's symmetry.
- **Two-axis rotation sweep**, **camera orbit**, **24 right-angle orientations** and **random orientations**.
- **Engineering sheet**: front, top and side views aligned as on a workshop drawing, plus an isometric view, a border, a title block, the first- or third-angle projection symbol and overall dimensions. STEP files are dimensioned in millimetres.

**Arrangement.** Unique and random grids are arranged as a smooth field, so each view sits next to the views most like it and the sheet reads as one continuous motion. You can also arrange by elevation instead.

**Hand curation.** Click any view to open it large, then drag to rotate it (Shift-drag to roll), level the horizon or snap to 15°. Put the result in that cell, or remove the view. Drag one view onto another to swap them. Your first edit turns the grid into **Your arrangement**, which supports undo (Ctrl/Cmd+Z), automatic arranging and discarding. It is remembered in your browser.

**Projections.** Orthographic, cabinet oblique, cavalier oblique and perspective.

**Line work**
- STEP and IGES files are drawn from the CAD model's own face boundaries rather than guessed from the mesh. Tangent edges, where smooth faces meet, can be shown or hidden.
- Curved surfaces get smooth outline curves, interpolated from surface normals, instead of jagged mesh edges.
- Hidden lines can be dotted, dashed, faint or removed.
- Optional hatching or cross-hatching shades the faces turned away from the light.

**Plotter-ready SVG.** Loose line pieces are joined into continuous paths and ordered to minimise pen-up travel (typically 80–90% less). The output is split into numbered layers (1 visible, 2 hidden, 3 hatching, 4 annotations, 5 text) for AxiDraw and Inkscape. Dashes and dots can be turned into real pen strokes for plotters that ignore dash styles.

## How it works

| File | What it does |
| --- | --- |
| `src/model.js` | Loads files, welds vertices, repairs winding, finds CAD face boundaries, computes smooth normals and detects symmetries |
| `src/hlr.js` | Hidden-line removal for one view (below) |
| `src/views.js` | Viewpoint generators, symmetry folding, drawing fingerprints, smooth-field arrangement |
| `src/plot.js` | Path joining, travel-minimising ordering, dash baking |
| `src/sheet.js` | Grid and engineering-sheet layout, title block, dimensions, canvas and SVG output |
| `src/app.js` | Interface, render pipeline, curation, inspector, export |

**Hidden lines.** For each view the model is rendered once into an offscreen depth buffer. The candidate lines are boundary edges, CAD face boundaries (or, for meshes, creases sharper than the feature angle), plus outline curves where the smooth surface normal turns edge-on to the viewer. Each line is sampled along its projected length and tested against the depth buffer. In **Exact** mode, every change between visible and hidden is then checked with ray tests against a bounding-volume hierarchy and pinned down by bisection, so lines meet cleanly at corners.

**No repeats.** When a model loads, the app tests the 48 axis swaps and flips against its vertices to find its symmetries. Viewpoints are spread by farthest-point sampling, with the distance between views measured after folding by those symmetries. As a final check, each finished drawing is compared with the views already placed using a small blurred fingerprint, and matches are skipped.

**Smooth field.** The arrangement uses simulated annealing over cell swaps. It minimises the dissimilarity between neighbouring cells, which combines how different the drawings look with how far apart the viewpoints are once symmetry is taken into account.

## Testing

`tools/smoke-test.mjs` drives the app in headless Chrome with all outside network access blocked. It exercises every mapping, projection, shading mode, the inspector, curation and undo, and SVG export, and writes screenshots to `tools/out/`. It needs `puppeteer-core` and a local Chrome:

```
python3 -m http.server 8124 &
npm install puppeteer-core
CHROME=/path/to/chrome node tools/smoke-test.mjs path/to/part.step
```

## Licence

MIT, see [LICENSE](LICENSE). Bundled libraries in `vendor/` keep their own licences: three.js and three-mesh-bvh are MIT, occt-import-js and Open CASCADE are LGPL-2.1, and IBM Plex Sans is under the SIL Open Font License.
