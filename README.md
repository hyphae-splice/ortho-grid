# Orthographic Grid Mapper

Load a 3D object (STEP, IGES, STL, OBJ, PLY or GLB) and draw it as a grid of orthographic hidden-line views, then export the sheet as PNG or plotter-ready SVG.

**▶ Try it live: [hyphae-splice.github.io/ortho-grid](https://hyphae-splice.github.io/ortho-grid/)**. Nothing to install, and your files stay in your browser.

## Run it

The page loads a WebAssembly STEP reader from its own folder, so serve the folder over HTTP rather than opening the file directly:

```
cd orthographic-grid-mapper
python3 -m http.server 8000
# then open http://localhost:8000
```

Any static host works too (GitHub Pages, Netlify, an S3 bucket). three.js is loaded from the jsDelivr CDN, so the page needs an internet connection; to work offline, download three.js 0.169.0 and point the import map in `index.html` at your local copy.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The whole app: UI, hidden-line renderer, layout and export |
| `occt-import-js.js`, `occt-import-js.wasm` | OpenCascade-based STEP/IGES reader (occt-import-js 0.0.23), loaded only when you open a STEP or IGES file |
| `license.occt-import-js.txt`, `license.occt.txt` | Licences for the STEP reader (LGPL-2.1) |

## Grid mappings

- **Unique viewpoints** (default): evenly spread camera directions, starting with the 26 standard views (6 faces, 8 corners, 12 edges) and filling the rest by farthest-point sampling. Every cell is a different view.
- **Two-axis rotation sweep**: rows rotate the object about one axis, columns about another.
- **Camera orbit**: columns step the azimuth, rows step the elevation.
- **24 right-angle orientations**: every 90° orientation of the object, seen from one base view.
- **Random orientations**: uniformly random rotations from a seed.

## How repeats are avoided

1. **Symmetry detection.** When a model loads, the app tests the 48 axis swaps and flips (signed permutation matrices) against the vertex set and keeps those that map the shape onto itself. A rectangular table has three besides the identity, for example.
2. **Symmetry-aware spreading** (unique mode). The distance between two candidate view directions is measured after folding by those symmetries, so two views that would draw the same never both get picked.
3. **Drawing comparison** (all modes). Each finished drawing is rasterised into a small blurred 32×32 fingerprint and compared with every view already placed (optionally also mirrored). A match is skipped. In unique mode the next candidate takes its place; in the structured modes the grid closes up, and the status line says how many views were distinct.

Under **Repeats** you can choose identical-only, near-identical, or allow repeats. **Mirror images count as repeats** also folds out left/right flipped versions of a view.

## How the drawing works

For each view, the model is rendered once into an offscreen depth buffer. Edges are kept if they are boundary edges, creases sharper than the feature angle, or silhouettes (one adjacent face turned towards the camera and one turned away). Each kept edge is sampled along its projected length and tested against the depth buffer, which splits it into visible and hidden runs. The results are stored as 2D line segments, so restyling and export never re-render. The SVG export draws the same segments, with hidden lines in their own group.
