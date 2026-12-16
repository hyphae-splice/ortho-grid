// Sheet layout and rendering (canvas and SVG), including the engineering sheet's border,
// title block, projection symbol and overall dimensions.
import {joinSegments, orderPaths, travel, bakeDashes, pathD} from './plot.js';

/** hidden lines plot over visible ones only on grids; on an engineering sheet visible lines must win */
const onTop = S => S.onTop && S.mode !== 'eng';

/** the interface's utilitarian system font, also used for lettering on the sheet */
export const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';

/** Layout in sheet units for a sheet W wide. */
export function layout(W, S) {
  if (S.mode === 'eng') {
    const H = Math.round(W * 0.707), mb = W * 0.035, tb = W * 0.11;
    const aw = W - 2 * mb, ah = H - 2 * mb - tb, cell = Math.min(aw / 2, ah / 2);
    return {W, H, eng: true, cols: 2, rows: 2, cell, pitch: cell, lab: 0, mb, tb,
      ox: mb + (aw - 2 * cell) / 2, oy: mb + (ah - 2 * cell) / 2,
      half: cell * 0.34, pen: S.lw * W / 1400};
  }
  const lab = S.labels ? 0.17 : 0, cell = W / (S.cols + 1.2), m = 0.6 * cell;
  return {W, cols: S.cols, rows: S.rows, cell, lab, pitch: cell * (1 + lab), ox: m, oy: m,
    H: Math.round(S.rows * cell * (1 + lab) + 2 * m), half: cell * (1 - S.gap / 100) / 2, pen: S.lw * cell / 110};
}
export const cellCenter = (L, r, c) => [L.ox + (c + .5) * L.cell, L.oy + r * L.pitch + .5 * L.cell];
export function cellAt(L, x, y) {
  const c = Math.floor((x - L.ox) / L.cell), r = Math.floor((y - L.oy) / L.pitch);
  return c >= 0 && c < L.cols && r >= 0 && r < L.rows ? r * L.cols + c : -1;
}

/** Text and line work around the views: labels, border, title block, dimensions. */
export function annotations(L, S, model, cells) {
  const lines = [], texts = [], pen = L.pen;
  const T = (x, y, str, size, o = {}) => texts.push({x, y, str, size, anchor: o.anchor || 'middle', weight: o.weight || 400, alpha: o.alpha ?? 1});
  const ln = (x0, y0, x1, y1) => lines.push(x0, y0, x1, y1);
  if (!L.eng) {
    if (L.lab) cells.forEach((t, i) => { if (t) { const [x, y] = cellCenter(L, Math.floor(i / L.cols), i % L.cols); T(x, y + L.cell * (.5 + L.lab * .45), t.label, L.cell * .085, {alpha: .7}); } });
    return {lines, texts};
  }
  const {W, H, mb, tb} = L, unit = model.units ? ' ' + model.units : '';
  // border
  ln(mb * .5, mb * .5, W - mb * .5, mb * .5); ln(W - mb * .5, mb * .5, W - mb * .5, H - mb * .5);
  ln(W - mb * .5, H - mb * .5, mb * .5, H - mb * .5); ln(mb * .5, H - mb * .5, mb * .5, mb * .5);
  // view names
  cells.forEach(t => { if (!t) return; const [x, y] = cellCenter(L, t.r, t.c); T(x, y + L.cell * .5, t.label, W * .011, {weight: 600}); });
  // title block
  const bw = W * .46, bx = W - mb * .5 - bw, by = H - mb * .5 - tb, bh = tb;
  ln(bx, by, bx + bw, by); ln(bx, by, bx, by + bh);
  const sx = bx + bw * .72; ln(sx, by, sx, by + bh); ln(bx, by + bh * .55, sx, by + bh * .55);
  const small = W * .0085;
  T(bx + bw * .02, by + bh * .16, 'TITLE', small, {anchor: 'start', alpha: .6});
  T(bx + bw * .02, by + bh * .4, (model.name || 'Untitled').replace(/\.[^.]+$/, ''), W * .019, {anchor: 'start', weight: 700});
  const size = model.size, world = S.up === 'z' ? [size[0], size[2], size[1]] : size, fmtN = v => String(+v.toPrecision(4));
  T(bx + bw * .02, by + bh * .7, 'OVERALL  ' + world.map(fmtN).join(' × ') + unit + '   ·   SCALE  NTS', small, {anchor: 'start'});
  T(bx + bw * .02, by + bh * .88, 'DRAWN ' + new Date().toISOString().slice(0, 10) + '   ·   ORTHOGRAPHIC GRID MAPPER', small, {anchor: 'start', alpha: .6});
  // projection symbol: a truncated cone, side view and end view
  const cxs = sx + (bx + bw - sx) / 2, cys = by + bh * .42, s = bh * .2, third = S.angle === 'third';
  const trapX = third ? cxs - s * 1.3 : cxs + s * 1.3, circX = third ? cxs + s * 1.1 : cxs - s * 1.1;
  ln(trapX - s * .8, cys - s * .45, trapX + s * .8, cys - s * .9); ln(trapX + s * .8, cys - s * .9, trapX + s * .8, cys + s * .9);
  ln(trapX + s * .8, cys + s * .9, trapX - s * .8, cys + s * .45); ln(trapX - s * .8, cys + s * .45, trapX - s * .8, cys - s * .45);
  for (const rr of [s * .9, s * .45]) for (let k = 0; k < 32; k++) {
    const a0 = k / 32 * Math.PI * 2, a1 = (k + 1) / 32 * Math.PI * 2;
    ln(circX + Math.cos(a0) * rr, cys + Math.sin(a0) * rr, circX + Math.cos(a1) * rr, cys + Math.sin(a1) * rr);
  }
  T(cxs, by + bh * .85, (third ? 'THIRD' : 'FIRST') + ' ANGLE PROJECTION', small * .95, {weight: 600});
  // overall dimensions on the front and side views
  if (S.dims) {
    const hw = S.up === 'z' ? [model.half[0], model.half[2], model.half[1]] : model.half;
    const arrow = (x, y, dx, dy) => { const a = pen * 5, w = pen * 2; ln(x, y, x + dx * a - dy * w, y + dy * a + dx * w); ln(x, y, x + dx * a + dy * w, y + dy * a - dx * w); };
    const dimH = (x0, x1, yBase, value) => {
      const y = yBase + L.cell * .06;
      ln(x0, yBase + pen * 3, x0, y + pen * 4); ln(x1, yBase + pen * 3, x1, y + pen * 4); ln(x0, y, x1, y);
      arrow(x0, y, 1, 0); arrow(x1, y, -1, 0); T((x0 + x1) / 2, y + W * .011, fmtN(value) + unit, W * .0095);
    };
    const dimV = (y0, y1, xBase, value) => {
      const x = xBase - L.cell * .06;
      ln(xBase - pen * 3, y0, x - pen * 4, y0); ln(xBase - pen * 3, y1, x - pen * 4, y1); ln(x, y0, x, y1);
      arrow(x, y0, 0, 1); arrow(x, y1, 0, -1); T(x - W * .006, (y0 + y1) / 2, fmtN(value) + unit, W * .0095, {anchor: 'end'});
    };
    for (const t of cells) {
      if (!t || t.eng.iso) continue;
      const [x, y] = cellCenter(L, t.r, t.c), k = L.half / t.h;
      if (t.eng.name === 'FRONT') { dimH(x - hw[0] * k, x + hw[0] * k, y + hw[1] * k, world[0]); dimV(y - hw[1] * k, y + hw[1] * k, x - hw[0] * k, world[1]); }
      if (/SIDE/.test(t.eng.name)) dimH(x - hw[2] * k, x + hw[2] * k, y + hw[1] * k, world[2]);
    }
  }
  return {lines, texts};
}

/* ---------- canvas ---------- */
function strokeSegs(c, arr, x, y, h) {
  c.beginPath();
  for (let i = 0; i < arr.length; i += 4) { c.moveTo(x + arr[i] * h, y - arr[i + 1] * h); c.lineTo(x + arr[i + 2] * h, y - arr[i + 3] * h); }
  c.stroke();
}
/** hidden-line pen style: dots are a round-capped dash pattern sized by the dot controls */
export function hiddenStyle(S, pen) {
  if (S.hidden === 'dotted') return {w: S.dotSize * pen, cap: 'round', dash: [0.001, S.dotGap * pen], alpha: 1};
  if (S.hidden === 'dashed') return {w: pen * .8, cap: 'butt', dash: [pen * 4, pen * 2.6], alpha: 1};
  return {w: pen * .8, cap: 'round', dash: [], alpha: .3};
}
function drawHidden(c, L, S, t, x, y) {
  if (S.hidden === 'off' || !t.hid.length) return;
  const hs = hiddenStyle(S, L.pen); c.save();
  c.strokeStyle = S.inkHidden; c.lineWidth = hs.w; c.lineCap = hs.cap; c.setLineDash(hs.dash); c.globalAlpha = hs.alpha;
  strokeSegs(c, t.hid, x, y, L.half); c.restore();
}
export function drawTile(c, L, S, t, r, col, clear = true) {
  const [x, y] = cellCenter(L, r, col);
  if (clear) { c.fillStyle = S.paper; c.fillRect(x - L.cell / 2, y - L.cell / 2, L.cell, L.pitch); }
  if (!t || !t.done) return;
  const pen = L.pen;
  c.lineJoin = 'round';
  if (t.hatch?.length) { c.save(); c.strokeStyle = S.ink; c.lineWidth = pen * .55; c.lineCap = 'butt'; c.globalAlpha = .85; strokeSegs(c, t.hatch, x, y, L.half); c.restore(); }
  if (!onTop(S)) drawHidden(c, L, S, t, x, y);
  c.strokeStyle = S.ink; c.lineWidth = pen; c.lineCap = 'round'; c.setLineDash([]);
  strokeSegs(c, t.vis, x, y, L.half);
  if (onTop(S)) drawHidden(c, L, S, t, x, y);
}
export function drawAnnotations(c, L, S, ann) {
  c.save(); c.strokeStyle = S.ink; c.fillStyle = S.ink; c.lineWidth = L.pen * (L.eng ? .8 : 1); c.lineCap = 'round';
  c.beginPath(); for (let i = 0; i < ann.lines.length; i += 4) { c.moveTo(ann.lines[i], ann.lines[i + 1]); c.lineTo(ann.lines[i + 2], ann.lines[i + 3]); } c.stroke();
  for (const t of ann.texts) {
    c.globalAlpha = t.alpha; c.font = t.weight + ' ' + t.size + 'px ' + FONT;
    c.textAlign = t.anchor === 'middle' ? 'center' : t.anchor === 'end' ? 'right' : 'left'; c.textBaseline = 'middle';
    c.fillText(t.str, t.x, t.y);
  }
  c.restore();
}
export function drawSheet(c, L, S, cells, model) {
  c.fillStyle = S.paper; c.fillRect(0, 0, L.W, L.H);
  cells.forEach((t, i) => { if (t) drawTile(c, L, S, t, t.r ?? Math.floor(i / L.cols), t.c ?? i % L.cols, false); });
  drawAnnotations(c, L, S, annotations(L, S, model, cells));
}

/* ---------- SVG for pen plotters ---------- */
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/**
 * Layered, path-optimised SVG. Returns {svg, stats}.
 * Layers follow the AxiDraw/Inkscape convention (numbered layer names = pen order). With "hidden on top",
 * the hidden-line pen plots after the visible pen, as in the reference plots.
 */
export function buildSVG(W, S, cells, model) {
  const L = layout(W, S), f = v => +v.toFixed(2), pen = L.pen;
  const place = (t, i) => cellCenter(L, t.r ?? Math.floor(i / L.cols), t.c ?? i % L.cols);
  const gather = key => {
    const segs = [];
    cells.forEach((t, i) => {
      if (!t || !t.done || !t[key]) return;
      const [x, y] = place(t, i), a = t[key];
      for (let k = 0; k < a.length; k += 4) segs.push(x + a[k] * L.half, y - a[k + 1] * L.half, x + a[k + 2] * L.half, y - a[k + 3] * L.half);
    });
    return segs;
  };
  const stats = {segments: 0, paths: 0, before: 0, after: 0};
  const optimise = segs => {
    const raw = []; for (let i = 0; i < segs.length; i += 4) raw.push([segs[i], segs[i + 1], segs[i + 2], segs[i + 3]]);
    stats.before += travel(raw);
    const paths = orderPaths(joinSegments(segs, W * 1e-6 + 1e-4));
    stats.after += travel(paths); stats.paths += paths.length; stats.segments += raw.length;
    return paths;
  };
  const vis = optimise(gather('vis')), hatch = optimise(gather('hatch'));
  // hidden lines: joined paths with the pen's dot or dash pattern, or cut into real strokes for plotters
  let hidD = '', hidAttr = '';
  if (S.hidden !== 'off') {
    const hs = hiddenStyle(S, pen);
    let hid = optimise(gather('hid'));
    if (S.bake && S.hidden !== 'faint') {
      hid = S.hidden === 'dotted' ? bakeDashes(hid, Math.max(0.2, hs.w * .15), S.dotGap * pen) : bakeDashes(hid, pen * 4, pen * 2.6);
      hidAttr = 'stroke-width="' + f(hs.w) + '" stroke-linecap="' + hs.cap + '"';
    } else {
      hidAttr = 'stroke-width="' + f(hs.w) + '" stroke-linecap="' + hs.cap + '"' +
        (S.hidden === 'dotted' ? ' stroke-dasharray="0 ' + f(S.dotGap * pen) + '"' : S.hidden === 'dashed' ? ' stroke-dasharray="' + f(pen * 4) + ' ' + f(pen * 2.6) + '"' : ' stroke-opacity="0.3"');
    }
    hidD = pathD(hid, f);
  }
  const ann = annotations(L, S, model, cells), annPaths = ann.lines.length ? optimise(ann.lines) : [];
  const layer = (n, label, ink, attrs, d) => d ? '<g inkscape:groupmode="layer" id="layer' + n + '" inkscape:label="' + n + ' ' + label + '" fill="none" stroke="' + esc(ink) + '" stroke-linejoin="round" ' + attrs + '><path d="' + d + '"/></g>\n' : '';
  const visL = layer(onTop(S) ? 1 : 2, 'visible', S.ink, 'stroke-width="' + f(pen) + '" stroke-linecap="round"', pathD(vis, f));
  const hidL = layer(onTop(S) ? 2 : 1, 'hidden', S.inkHidden, hidAttr, hidD);
  const texts = ann.texts.map(t => '<text x="' + f(t.x) + '" y="' + f(t.y) + '" font-size="' + f(t.size) + '" font-weight="' + t.weight + '" text-anchor="' + t.anchor + '"' + (t.alpha < 1 ? ' fill-opacity="' + t.alpha + '"' : '') + '>' + esc(t.str) + '</text>').join('');
  const svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="' + W + '" height="' + L.H + '" viewBox="0 0 ' + W + ' ' + L.H + '">\n' +
    '<rect width="100%" height="100%" fill="' + esc(S.paper) + '"/>\n' +
    (onTop(S) ? visL + hidL : hidL + visL) +
    layer(3, 'hatching', S.ink, 'stroke-width="' + f(pen * .55) + '" stroke-linecap="butt"', pathD(hatch, f)) +
    layer(4, 'annotations', S.ink, 'stroke-width="' + f(pen * .8) + '" stroke-linecap="round"', pathD(annPaths, f)) +
    (texts ? '<g inkscape:groupmode="layer" id="layer5" inkscape:label="5 text" fill="' + esc(S.ink) + '" font-family="Helvetica, Arial, sans-serif" dominant-baseline="middle">' + texts + '</g>\n' : '') +
    '</svg>\n';
  return {svg, stats};
}
