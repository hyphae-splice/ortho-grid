// Orthographic Grid Mapper: UI, render pipeline, curation and export.
import * as THREE from 'three';
import {buildModel, classify, SAMPLES, soupOf, readFile, isCAD, getOcct} from './model.js';
import {makeProj, frameView} from './hlr.js';
import {Engine} from './engine.js';
import {baseView, upFix, describe, candidates, signature, sigDist, arrangeSmooth, byElevation, rot} from './views.js';
import {layout, cellCenter, cellAt, drawSheet, drawTile, buildSVG} from './sheet.js';

/* global __BUILD__ */
const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : '';
const V = BUILD ? '?v=' + BUILD : '';
const $ = id => document.getElementById(id);
const OCCT_BASE = 'vendor/occt/';

/* ---------- settings ---------- */
const STYLES = {
  reference: {ink: '#a8582a', inkHidden: '#151515', paper: '#f3f2ee', onTop: true, hidden: 'dotted', lw: 1.4, dotSize: 2.1, dotGap: 3.0},
  mono: {ink: '#141414', inkHidden: '#141414', paper: '#ffffff', onTop: false, hidden: 'dotted', lw: 1.1, dotSize: 1.2, dotGap: 2.8},
  redblack: {ink: '#141414', inkHidden: '#c8281e', paper: '#fbfaf6', onTop: true, hidden: 'dotted', lw: 1.3, dotSize: 1.4, dotGap: 2.4},
  blueprint: {ink: '#f2f6ff', inkHidden: '#9fb8ff', paper: '#1f3f8c', onTop: false, hidden: 'dashed', lw: 1.1, dotSize: 1.3, dotGap: 2.6}
};
const STYLE_KEYS = ['ink', 'inkHidden', 'paper', 'onTop', 'hidden', 'lw', 'dotSize', 'dotGap'];
const DEF = {sample: 'square', up: 'y', mode: 'tumble', rows: 12, cols: 12, axR: 'X', axC: 'Y', rangeR: 360, rangeC: 360, seed: 7,
  tumble: 180, arrange: 'smooth', repeats: 'exact', mirror: true, angle: 'third', dims: true,
  proj: 'ortho', fov: 40, view: 'front', el: 0, az: 0, fit: 'uniform',
  crease: 30, tangent: false, vis: 'exact', hatch: 'off', hatchGap: 3.5, gap: 10, prec: '320', labels: false,
  style: 'reference', ...STYLES.reference, exportW: '4800', bake: false};
const KEY = 'orthogrid4', SNAP = 'orthogrid-snap';
let S = {...DEF}, custom = null;
try {
  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  Object.assign(S, saved.S || {}); custom = saved.custom || null;
} catch (e) {}
if (S.sample === 'file') S.sample = 'square';
if (S.mode === 'custom' && !custom) S.mode = 'tumble';
const save = () => { try { localStorage.setItem(KEY, JSON.stringify({S, custom})); } catch (e) {} };

const VIEWS = {front: [0, 0], iso: [35.264, 45], dimetric: [20, 30], top: [90, 0]};
const MODE_DEFAULTS = {
  tumble: {rows: 12, cols: 12}, unique: {rows: 12, cols: 12}, sweep: {rows: 12, cols: 12, rangeR: 360, rangeC: 360, view: 'front'},
  orbit: {rows: 7, cols: 12, rangeR: 180, rangeC: 360}, cube: {rows: 4, cols: 6, view: 'iso'},
  random: {rows: 8, cols: 8, view: 'front'}, eng: {hidden: 'dashed'}, custom: {}};
const RECOMPUTE = new Set(['up', 'mode', 'rows', 'cols', 'axR', 'axC', 'rangeR', 'rangeC', 'seed', 'view', 'el', 'az', 'fit',
  'crease', 'prec', 'tangent', 'repeats', 'mirror', 'arrange', 'angle', 'proj', 'fov', 'vis', 'hatch', 'hatchGap', 'tumble']);
const QUIET = new Set(['exportW', 'bake']);
const ARRANGED = new Set(['unique', 'random', 'tumble']);

/* ---------- state ---------- */
let model = null, cells = [], job = 0, globalH = 1, modelSync = Promise.resolve();
const engine = new Engine();
const undoStack = [];

/* ---------- model ---------- */
function useModel(input) {
  model = buildModel(input);
  classify(model, S.crease, S.tangent);
  modelSync = engine.setModel(model);
  // start loading the ray tracer now, so most grids can be drawn once, exact, instead of fast and then exact
  modelSync.then(() => { if (S.vis === 'exact') engine.ensureExact(model); });
  showInfo(); syncUI(); recompute();
}
function loadSample() { useModel({soup: soupOf(SAMPLES[S.sample]()), name: 'Sample ' + S.sample}); }
async function loadFile(f) {
  setStatus(isCAD(f.name) ? 'Reading CAD geometry…' : 'Reading file…');
  const input = await readFile(f, OCCT_BASE, V);
  if (!input.soup.length) throw new Error('The file has no triangles.');
  S.sample = 'file'; $('sample').querySelector('[value=file]').hidden = false; $('sample').value = 'file';
  useModel(input);
}

/* ---------- render pipeline ---------- */
const N = () => (S.mode === 'eng' ? 4 : S.rows * S.cols);
const extractOpts = (exact, R = +S.prec) => ({R, exact, hatch: S.hatch, hatchGap: S.hatchGap / 100 * 2});
function prepare(c, proj, up) {
  c.m = c.v.clone().multiply(up); c.proj = proj;
  frameView(model, c, S.mode === 'eng' && !c.eng.iso);
  c.hOwn = c.h;
  return c;
}
function customCands() {
  const out = [];
  for (let i = 0; i < N(); i++) {
    const e = custom.cells[i];
    out.push(e ? {v: new THREE.Matrix4().fromArray(e.v), label: e.label, idx: i} : null);
  }
  return out;
}
const cols = () => (S.mode === 'eng' ? 2 : S.cols);
function place(t, idx) {
  t.idx = idx;
  if (!t.eng) { t.r = Math.floor(idx / cols()); t.c = idx % cols(); }
  return t;
}
function setResult(t, r) { Object.assign(t, r); t.done = true; }
/** scale a tile's drawing about its centre, after the frame was tightened */
function rescale(t, k) {
  if (k === 1) return;
  for (const key of ['vis', 'hid', 'hatch']) { const a = t[key]; if (a) for (let i = 0; i < a.length; i++) a[i] *= k; }
}

async function recompute() {
  if (!model) return;
  const my = ++job, t0 = performance.now(), n = N(), cancelled = () => my !== job;
  const proj = makeProj(S.mode === 'eng' ? 'ortho' : S.proj, S.fov), up = upFix(S.up);
  const positional = S.mode === 'eng' || S.mode === 'custom';
  const cands = S.mode === 'custom' ? customCands() : candidates(S, model);
  if (S.mode === 'eng') cands.forEach(c => c.idx = c.r * 2 + c.c);
  cands.forEach(c => c && prepare(c, proj, up));
  globalH = 0; for (const c of cands) if (c) globalH = Math.max(globalH, c.h);
  const uniform = S.mode === 'eng' || S.fit === 'uniform';
  if (uniform) cands.forEach(c => { if (c) c.h = globalH; });
  cells = new Array(n).fill(null);
  sizeCanvas(); redraw(); setStatus('Drawing ' + n + ' views…');
  await modelSync; if (cancelled()) return;
  if (S.vis === 'exact' && !engine.exactReady(model)) {
    await Promise.race([engine.ensureExact(model), new Promise(r => setTimeout(r, 400))]);
    if (cancelled()) return;
  }

  // pass 1: exact if the ray tracer is ready, otherwise fast with an exact pass after; repeats are skipped in candidate order
  const exactNow = S.vis === 'exact' && engine.exactReady(model);
  const dedupe = !positional && S.repeats !== 'off', thr = {exact: .08, near: .2}[S.repeats], sigs = [];
  const jobs = [], results = new Map();
  cands.forEach((c, i) => { if (c) jobs.push(i); else results.set(i, null); });
  let consume = 0, placed = 0, skipped = 0;
  const full = () => !positional && placed >= n;
  const onResult = (k, r) => {
    results.set(jobs[k], r);
    while (results.has(consume)) {
      const c = cands[consume], res = results.get(consume); results.delete(consume); consume++;
      if (!c || full()) continue;
      setResult(c, res);
      if (dedupe) {
        c.sig = signature(c);
        if (sigs.some(o => sigDist(c.sig, o) < thr || (S.mirror && sigDist(c.sig, o, true) < thr))) { skipped++; c.vis = c.hid = c.hatch = null; continue; }
        sigs.push(c.sig);
      }
      const idx = positional ? c.idx : placed++;
      cells[idx] = place(c, idx);
      drawOne(c);
    }
    const done = positional ? consume : placed;
    $('bar').style.transform = 'scaleX(' + Math.min(1, done / (positional ? cands.length : n)) + ')';
    setStatus('Drawing view ' + done + ' of ' + n + (skipped ? ' · ' + skipped + ' repeats skipped' : '') + '…');
  };
  await engine.run(jobs.map(i => cands[i]), extractOpts(exactNow), onResult, () => cancelled() || full());
  if (cancelled()) return;
  const accepted = cells.filter(Boolean);

  // arrange as a wave / smooth field
  let arranged = '';
  if (ARRANGED.has(S.mode) && accepted.length > 2) {
    let list = accepted.slice();
    list.forEach(t => { if (t.el === undefined) { const d = describe(t.v); t.el = d.el; t.az = d.az; } });
    list = byElevation(list, S.cols);
    if (S.arrange === 'smooth') {
      list.forEach(t => { if (!t.sig) t.sig = signature(t); });
      const tumble = S.mode !== 'unique';
      list = arrangeSmooth(list, S.cols, model.syms, 1, tumble ? {sig: 0.35, rot: 1} : {sig: 1, rot: 0.6}, tumble ? 2 : 1);
      arranged = tumble ? ' · arranged as a wave' : ' · arranged as a smooth field';
    }
    cells = new Array(n).fill(null); list.forEach((t, k) => cells[k] = place(t, k));
  }
  // tighter scaling: size the views by the ones actually placed, not every candidate considered
  if (uniform && S.mode !== 'eng' && accepted.length) {
    const H = Math.max(...accepted.map(t => t.hOwn));
    if (H > 0 && H < globalH) { const k = globalH / H; accepted.forEach(t => { rescale(t, k); t.h = H; }); globalH = H; }
  }
  redraw(); revealSheet();
  const segCount = () => cells.filter(Boolean).reduce((s, t) => s + (t.vis.length + t.hid.length + t.hatch.length) / 4, 0);
  let msg = !positional && placed < n ? 'Only ' + placed + ' of ' + n + ' views are distinct for this object' : accepted.length + ' views';
  if (dedupe) msg += (placed < n ? '' : ', all distinct') + ' · ' + skipped + ' repeat' + (skipped === 1 ? '' : 's') + ' skipped';
  msg += arranged;

  // pass 2: load the ray tracer and redraw every view with exact hidden lines
  if (S.vis === 'exact' && !exactNow) {
    setStatus(msg + ' · refining hidden lines…');
    await engine.ensureExact(model); if (cancelled()) return;
    const list = cells.filter(Boolean); let k2 = 0;
    await engine.run(list, extractOpts(true), (k, r) => {
      setResult(list[k], r); drawOne(list[k]); k2++;
      $('bar').style.transform = 'scaleX(' + k2 / list.length + ')';
    }, cancelled);
    if (cancelled()) return;
    $('bar').style.transform = 'scaleX(0)';
    redraw();
  } else $('bar').style.transform = 'scaleX(0)';
  setStatus(msg + ' · ' + segCount().toLocaleString() + ' line segments · ' + ((performance.now() - t0) / 1000).toFixed(1) + ' s' + (engine.mode === 'workers' ? '' : ' · single-threaded'));
  saveSnapshot();
}

/* ---------- drawing ---------- */
const canvas = $('sheet'), ctx = canvas.getContext('2d'), overlay = $('overlay'), octx = overlay.getContext('2d');
let disp = {W: 600, H: 600, dpr: 1};
function sizeCanvas() {
  const b = $('board'), bw = b.clientWidth, bh = window.innerWidth <= 820 ? Infinity : b.clientHeight;
  const ratio = layout(1000, S).H / 1000;
  let W = bw, H = W * ratio; if (H > bh) { H = bh; W = H / ratio; }
  disp = {W: Math.max(100, Math.floor(W)), H: 0, dpr: Math.min(window.devicePixelRatio || 1, 2.5)};
  disp.H = layout(disp.W, S).H;
  for (const c of [canvas, overlay]) {
    c.style.width = disp.W + 'px'; c.style.height = disp.H + 'px';
    c.width = Math.round(disp.W * disp.dpr); c.height = Math.round(disp.H * disp.dpr);
  }
}
function redraw() {
  ctx.setTransform(disp.dpr, 0, 0, disp.dpr, 0, 0);
  canvas.style.background = S.paper;
  drawSheet(ctx, layout(disp.W, S), S, cells, model || {name: '', size: [1, 1, 1], half: [1, 1, 1]});
}
function drawOne(t) { ctx.setTransform(disp.dpr, 0, 0, disp.dpr, 0, 0); drawTile(ctx, layout(disp.W, S), S, t, t.r, t.c); }

/* ---------- instant first paint ---------- */
// index.html shows the last finished sheet (or a shipped image on a first visit) until the live one is ready
const firstPaint = $('firstPaint'), sheetWrap = document.querySelector('.sheetwrap');
if (firstPaint && !firstPaint.hidden) sheetWrap.style.visibility = 'hidden';
function revealSheet() { if (firstPaint && !firstPaint.hidden) { firstPaint.hidden = true; firstPaint.removeAttribute('src'); } sheetWrap.style.visibility = ''; }
function saveSnapshot() {
  if (S.sample === 'file') return;
  try {
    const c = document.createElement('canvas'); c.width = disp.W; c.height = disp.H;
    c.getContext('2d').drawImage(canvas, 0, 0, disp.W, disp.H);
    localStorage.setItem(SNAP, JSON.stringify({s: localStorage.getItem(KEY), img: c.toDataURL('image/webp', 0.82)}));
  } catch (e) {}
}

/* ---------- curation: your arrangement ---------- */
function snapshot() { return JSON.stringify({mode: S.mode, rows: S.rows, cols: S.cols, custom}); }
function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 60) undoStack.shift(); }
function syncCustom() {
  const n = N(), rest = custom && custom.cells.length > n ? custom.cells.slice(n) : [];
  custom = {rows: S.rows, cols: S.cols, cells: cells.map(t => (t ? {v: Array.from(t.v.elements), label: t.label} : null)).concat(rest)};
}
/** run an edit; the first edit turns the current grid into "Your arrangement" */
function edit(fn) {
  if (S.mode === 'eng') return false;
  pushUndo();
  if (S.mode !== 'custom') S.mode = 'custom';
  fn(); syncCustom(); save(); syncUI(); redraw();
  return true;
}
function swapCells(a, b) {
  edit(() => { const t = cells[a]; cells[a] = cells[b]; cells[b] = t; if (cells[a]) place(cells[a], a); if (cells[b]) place(cells[b], b); });
  setStatus('Swapped two views · Undo is in the Grid panel');
}
async function setCell(i, V4) {
  const proj = makeProj(S.proj, S.fov), c = prepare({v: V4.clone(), label: describe(V4).label}, proj, upFix(S.up));
  const grows = S.fit === 'uniform' && c.h > globalH * 1.001;
  if (S.fit === 'uniform' && !grows) c.h = globalH;
  setResult(c, await engine.extractOne(c, extractOpts(S.vis === 'exact' && engine.exactReady(model))));
  edit(() => { cells[i] = place(c, i); });
  if (grows) recompute();
}
function removeCell(i) { edit(() => { cells[i] = null; }); setStatus('Removed a view · Undo is in the Grid panel'); }
function autoArrange() {
  edit(() => {
    let list = cells.filter(Boolean);
    list.forEach(t => { if (!t.sig) t.sig = signature(t); const d = describe(t.v); t.el = d.el; t.az = d.az; });
    list = arrangeSmooth(byElevation(list, S.cols), S.cols, model.syms, Date.now() % 1000, {sig: 0.35, rot: 1}, 2);
    cells = new Array(N()).fill(null); list.forEach((t, k) => cells[k] = place(t, k));
  });
  setStatus('Arranged your views so similar ones sit together');
}
function undo() {
  const s = undoStack.pop(); if (!s) return;
  const o = JSON.parse(s); custom = o.custom; S.mode = o.mode; S.rows = o.rows; S.cols = o.cols;
  save(); syncUI(); recompute();
}

/* ---------- inspector ---------- */
const ins = {idx: -1, V: null, orig: null, pending: false, drag: null, ticket: 0};
const icv = $('inspCanvas'), ictx = icv.getContext('2d');
function inspSize() { return Math.max(240, Math.floor(Math.min(window.innerHeight * 0.82, window.innerWidth - (window.innerWidth > 820 ? 340 : 60), 760))); }
function openInspector(idx) {
  const t = cells[idx];
  if (!t && S.mode !== 'custom') return;
  ins.idx = idx; ins.orig = t ? t.v.clone() : null; ins.V = t ? t.v.clone() : baseView(25, 35);
  const side = inspSize(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  icv.style.width = icv.style.height = side + 'px'; icv.width = icv.height = Math.round(side * dpr);
  $('insp').hidden = false;
  const eng = S.mode === 'eng';
  $('inspTitle').textContent = eng ? t.label : 'Row ' + (Math.floor(idx / S.cols) + 1) + ', column ' + (idx % S.cols + 1);
  $('inspApply').disabled = eng; $('inspRemove').disabled = eng || !t;
  $('inspApply').textContent = t ? 'Put in this cell' : 'Fill this empty cell';
  $('inspNote').textContent = eng ? 'Engineering sheets have fixed views. Switch to a grid mapping to rearrange views.' : 'Changes become “Your arrangement”, which you can undo.';
  renderInsp('full'); icv.focus();
}
function closeInspector() { $('insp').hidden = true; ins.idx = -1; }
function inspView() { const v = {v: ins.V, m: ins.V.clone().multiply(upFix(S.up)), proj: makeProj(S.mode === 'eng' ? 'ortho' : S.proj, S.fov)}; frameView(model, v); return v; }
function paintInsp(view) {
  const side = icv.width, L = {cell: side, pitch: side, ox: 0, oy: 0, half: side * 0.42, pen: S.lw * side / 300, cols: 1, rows: 1, lab: 0};
  ictx.setTransform(1, 0, 0, 1, 0, 0); ictx.fillStyle = S.paper; ictx.fillRect(0, 0, side, side);
  drawTile(ictx, L, S, view, 0, 0, false);
  $('inspLabel').textContent = describe(ins.V).label;
}
async function renderInsp(quality) {
  const view = inspView(), ticket = ++ins.ticket;
  if (quality === 'fast') { setResult(view, engine.localHLR().extract(view, extractOpts(false, 384))); paintInsp(view); return; }
  const exact = S.vis === 'exact';
  if (exact && !engine.exactReady(model)) engine.ensureExact(model).then(() => { if (ticket === ins.ticket && ins.idx >= 0) renderInsp('full'); });
  const r = await engine.extractOne(view, extractOpts(exact && engine.exactReady(model), 768));
  if (ticket !== ins.ticket || ins.idx < 0) return;
  setResult(view, r); paintInsp(view);
}
function inspRotate(R) { ins.V = R.multiply(ins.V); if (!ins.pending) { ins.pending = true; requestAnimationFrame(() => { ins.pending = false; renderInsp('fast'); }); } }
icv.addEventListener('pointerdown', e => { ins.drag = {x: e.clientX, y: e.clientY, roll: e.shiftKey}; icv.setPointerCapture(e.pointerId); });
icv.addEventListener('pointermove', e => {
  if (!ins.drag) return;
  const dx = e.clientX - ins.drag.x, dy = e.clientY - ins.drag.y; ins.drag.x = e.clientX; ins.drag.y = e.clientY;
  const k = 0.45;
  if (ins.drag.roll) inspRotate(rot('Z', -dx * k)); else inspRotate(rot('Y', dx * k).multiply(rot('X', dy * k)));
});
icv.addEventListener('pointerup', () => { if (ins.drag) { ins.drag = null; renderInsp('full'); } });
$('insp').addEventListener('keydown', e => {
  if (e.key === 'Escape') { closeInspector(); return; }
  const a = 5, map = {ArrowLeft: ['Y', -a], ArrowRight: ['Y', a], ArrowUp: ['X', -a], ArrowDown: ['X', a]};
  if (map[e.key]) { e.preventDefault(); const [ax, d] = map[e.key]; ins.V = (e.shiftKey && ax === 'Y' ? rot('Z', -d) : rot(ax, d)).multiply(ins.V); renderInsp('full'); }
});
$('insp').addEventListener('click', e => { if (e.target === $('insp')) closeInspector(); });
$('inspClose').onclick = closeInspector;
$('inspLevel').onclick = () => { const d = describe(ins.V); ins.V = baseView(d.el, d.az); renderInsp('full'); };
$('inspSnap').onclick = () => { const d = describe(ins.V), q = v => Math.round(v / 15) * 15; ins.V = baseView(q(d.el), q(d.az)); renderInsp('full'); };
$('inspReset').onclick = () => { if (ins.orig) { ins.V = ins.orig.clone(); renderInsp('full'); } };
$('inspApply').onclick = () => { const i = ins.idx, V4 = ins.V.clone(); closeInspector(); setCell(i, V4).then(() => setStatus('Placed your view · Undo is in the Grid panel')); };
$('inspRemove').onclick = () => { removeCell(ins.idx); closeInspector(); };
const stepInsp = d => {
  const n = N(); let j = ins.idx;
  for (let k = 0; k < n; k++) { j = (j + d + n) % n; if (cells[j] || S.mode === 'custom') break; }
  openInspector(j);
};
$('inspPrev').onclick = () => stepInsp(-1);
$('inspNext').onclick = () => stepInsp(1);

/* ---------- sheet interaction: click to inspect, drag to swap ---------- */
let press = null;
const local = e => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
function outline(i, color, dash) {
  const L = layout(disp.W, S), [x, y] = cellCenter(L, Math.floor(i / L.cols), i % L.cols);
  octx.save(); octx.strokeStyle = color; octx.lineWidth = 2; octx.setLineDash(dash);
  octx.strokeRect(x - L.cell / 2 + 2, y - L.cell / 2 + 2, L.cell - 4, L.cell - 4); octx.restore();
}
canvas.addEventListener('pointerdown', e => {
  const [x, y] = local(e), i = cellAt(layout(disp.W, S), x, y);
  if (i < 0) return;
  press = {i, x, y, moved: false}; canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener('pointermove', e => {
  const [x, y] = local(e), L = layout(disp.W, S), i = cellAt(L, x, y);
  if (press && !press.moved && Math.hypot(x - press.x, y - press.y) > 6 && cells[press.i] && S.mode !== 'eng') press.moved = true;
  if (press?.moved) {
    octx.setTransform(disp.dpr, 0, 0, disp.dpr, 0, 0); octx.clearRect(0, 0, disp.W, disp.H);
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#2448d8';
    outline(press.i, '#888', [4, 4]); if (i >= 0 && i !== press.i) outline(i, accent, []);
    $('hover').textContent = i >= 0 && i !== press.i ? 'Release to swap these two views' : 'Drag onto another view to swap';
    return;
  }
  const t = i >= 0 ? cells[i] : null;
  $('hover').textContent = t ? (S.mode === 'eng' ? t.label : 'Row ' + (Math.floor(i / L.cols) + 1) + ', column ' + (i % L.cols + 1) + ' · ' + t.label) + ' · click to inspect'
    : 'Click a view to inspect and rotate it · drag one view onto another to swap them · drop a CAD file anywhere';
});
canvas.addEventListener('pointerup', e => {
  if (!press) return;
  const [x, y] = local(e), i = cellAt(layout(disp.W, S), x, y), p = press; press = null;
  octx.setTransform(1, 0, 0, 1, 0, 0); octx.clearRect(0, 0, overlay.width, overlay.height);
  if (p.moved) { if (i >= 0 && i !== p.i) swapCells(p.i, i); }
  else if (i === p.i) openInspector(i);
});
canvas.addEventListener('pointercancel', () => { press = null; octx.clearRect(0, 0, overlay.width, overlay.height); });

/* ---------- export ---------- */
function baseName() { return (model?.name || 'model').replace(/\.[^.]+$/, '').replace(/[^\w-]+/g, '_') + (S.mode === 'eng' ? '_sheet' : '_' + S.rows + 'x' + S.cols); }
let downloads = null;
async function offer(filename, data) {
  const note = $('exportNote');
  try {
    if (downloads) { await downloads.save({filename, data}); }
    else if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data])); a.download = filename; a.click(); }
    else { note.textContent = 'Saving files is not available in this view. Use Copy SVG instead.'; return false; }
    note.classList.remove('err'); return true;
  } catch (e) {
    if (e?.code !== 'declined') { note.textContent = 'Could not save: ' + (e?.message || e); note.classList.add('err'); }
    return false;
  }
}
function svgNow() {
  const {svg, stats} = buildSVG(1600, S, cells, model);
  const cut = stats.before > 0 ? Math.round((1 - stats.after / stats.before) * 100) : 0;
  $('exportNote').textContent = stats.segments.toLocaleString() + ' line pieces joined into ' + stats.paths.toLocaleString() + ' pen paths, ordered to cut pen-up travel by ' + cut + '%. Pens: ' + (S.onTop ? '1 visible, then 2 hidden' : '1 hidden, then 2 visible') +
    '; 3 hatching; 4 annotations' + (S.mode === 'eng' ? '; 5 text.' : '.');
  $('exportNote').classList.remove('err');
  return svg;
}
$('svg').onclick = () => { const svg = svgNow(), note = $('exportNote').textContent; offer(baseName() + '.svg', svg).then(ok => { if (ok) $('exportNote').textContent = note; }); };
$('png').onclick = () => {
  const W = +S.exportW, L = layout(W, S), c = document.createElement('canvas'); c.width = W; c.height = L.H;
  drawSheet(c.getContext('2d'), L, S, cells, model);
  c.toBlob(b => b && offer(baseName() + '.png', b).then(ok => { if (ok) $('exportNote').textContent = 'Saved a ' + W + ' × ' + L.H + ' px PNG.'; }), 'image/png');
};
$('copy').onclick = async () => {
  const svg = svgNow(), note = $('exportNote').textContent;
  try { await navigator.clipboard.writeText(svg); $('exportNote').textContent = 'SVG copied. ' + note; }
  catch (e) { $('exportNote').textContent = 'Clipboard was blocked by the browser.'; $('exportNote').classList.add('err'); }
};

/* ---------- UI wiring ---------- */
function setStatus(s) { $('status').textContent = s; }
function showInfo() {
  const m = model, sz = m.size.map(v => +v.toPrecision(3)).join(' × '), ns = m.syms.length - 1;
  $('info').textContent = m.name + ' · ' + m.nT.toLocaleString() + ' triangles · ' + sz + (m.units ? ' ' + m.units : '') +
    (m.brep ? ' · drawing the CAD model’s own edges (' + m.faces.toLocaleString() + ' faces)' : '') +
    (ns > 0 ? ' · ' + ns + ' symmetr' + (ns === 1 ? 'y' : 'ies') + ' found' : '');
  $('info').classList.remove('err');
}
const OUT = {rangeR: v => v + '°', rangeC: v => v + '°', el: v => (+v).toFixed(1) + '°', az: v => (+v).toFixed(1) + '°', crease: v => v + '°',
  lw: v => (+v).toFixed(1), gap: v => v + '%', seed: v => v, fov: v => v + '°', hatchGap: v => v + '%', tumble: v => v + '°',
  dotSize: v => (+v).toFixed(1) + '×', dotGap: v => (+v).toFixed(1) + '×'};
function syncUI() {
  for (const k of Object.keys(DEF)) {
    const el = $(k); if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!S[k]; else el.value = S[k];
    if ($(k + 'o')) $(k + 'o').textContent = OUT[k](S[k]);
  }
  document.querySelector('input[name=up][value=' + S.up + ']').checked = true;
  document.querySelectorAll('[data-for]').forEach(n => n.hidden = !n.dataset.for.split(' ').includes(S.mode));
  document.querySelectorAll('[data-proj]').forEach(n => n.hidden = S.mode === 'eng' || S.proj !== n.dataset.proj);
  document.querySelectorAll('[data-hatch]').forEach(n => n.hidden = S.hatch === 'off');
  document.querySelectorAll('[data-dots]').forEach(n => n.hidden = S.hidden !== 'dotted');
  document.querySelectorAll('[data-brep]').forEach(n => n.hidden = !model?.brep);
  $('creaseRow').hidden = !!model?.brep;
  $('mode').querySelector('[value=custom]').hidden = !custom;
  $('rangeRLabel').textContent = S.mode === 'orbit' ? 'Elevation span' : 'Row range';
  $('rangeCLabel').textContent = S.mode === 'orbit' ? 'Azimuth span' : 'Column range';
  $('rangeR').max = S.mode === 'orbit' ? 180 : 360;
  $('undo').disabled = !undoStack.length;
  $('gridNote').textContent = S.mode === 'custom' ? 'Your hand-arranged grid. Click a view to rotate or replace it, drag to swap. Arrange puts similar views side by side; Discard goes back to generated views.'
    : S.mode === 'eng' ? 'Front, top and side views line up as on a workshop drawing, with an isometric view, title block and projection symbol.'
    : S.mode === 'tumble' ? 'The object tumbles through evenly spread orientations, none repeated, arranged so each view turns a little from its neighbours.'
    : 'Each drawing is compared with the ones already placed, so no view appears twice.';
}
function set(k, v) {
  if (k === 'mode' && v === 'custom' && custom) { S.rows = custom.rows; S.cols = custom.cols; }
  // the engineering sheet uses dashed hidden lines; give the grid its own style back afterwards
  if (k === 'mode' && v === 'eng' && S.mode !== 'eng') S.gridHidden = S.hidden;
  if (k === 'mode' && v !== 'eng' && S.mode === 'eng' && S.gridHidden) { S.hidden = S.gridHidden; delete S.gridHidden; }
  S[k] = v;
  if (k === 'mode') Object.assign(S, MODE_DEFAULTS[v]);
  if (k === 'mode' || k === 'view') { if (VIEWS[S.view]) [S.el, S.az] = VIEWS[S.view]; }
  if (k === 'el' || k === 'az') S.view = 'custom';
  if (k === 'rows' || k === 'cols') S[k] = Math.max(1, Math.min(24, Math.round(+v) || 1));
  if (k === 'style' && STYLES[v]) Object.assign(S, STYLES[v]);
  else if (STYLE_KEYS.includes(k)) S.style = 'custom';
  syncUI(); save();
  if (QUIET.has(k)) return;
  if (k === 'crease' || k === 'tangent') { classify(model, S.crease, S.tangent); modelSync = engine.setClasses(model); recompute(); }
  else if (RECOMPUTE.has(k)) recompute();
  else { sizeCanvas(); redraw(); }
}
for (const k of Object.keys(DEF)) {
  const el = $(k); if (!el || k === 'sample') continue;
  const num = el.type === 'range' || el.type === 'number';
  el.addEventListener(el.type === 'range' || el.type === 'color' ? 'input' : 'change', () =>
    set(k, el.type === 'checkbox' ? el.checked : num ? +el.value : el.value));
}
document.querySelectorAll('input[name=up]').forEach(r => r.addEventListener('change', () => set('up', r.value)));
$('sample').addEventListener('change', e => { if (e.target.value === 'file') return; S.sample = e.target.value; save(); loadSample(); });
// start fetching and compiling the STEP reader as soon as someone reaches for a file
const warm = () => getOcct(OCCT_BASE, V).catch(() => {});
for (const ev of ['pointerenter', 'focus', 'pointerdown']) $('open').addEventListener(ev, warm, {once: true});
$('open').onclick = () => $('file').click();
$('file').onchange = e => { const f = e.target.files[0]; if (f) loadFile(f).catch(fail); e.target.value = ''; };
$('undo').onclick = undo;
$('autoArrange').onclick = autoArrange;
$('discard').onclick = () => { pushUndo(); custom = null; S.mode = 'tumble'; Object.assign(S, MODE_DEFAULTS.tumble); save(); syncUI(); recompute(); setStatus('Discarded your arrangement · Undo brings it back'); };
document.addEventListener('keydown', e => { if ((e.metaKey || e.ctrlKey) && e.key === 'z' && $('insp').hidden && !/INPUT|SELECT/.test(document.activeElement?.tagName)) { e.preventDefault(); undo(); } });
function fail(e) { setStatus('Could not load that file'); $('info').textContent = e.message || String(e); $('info').classList.add('err'); revealSheet(); }

const stage = $('stage'); let dragDepth = 0;
addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; stage.classList.add('dragging'); warm(); });
addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; stage.classList.remove('dragging'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); dragDepth = 0; stage.classList.remove('dragging'); const f = e.dataTransfer.files[0]; if (f) loadFile(f).catch(fail); });
const ro = new ResizeObserver(() => { sizeCanvas(); redraw(); }); ro.observe($('board'));

syncUI();
loadSample();
if (window.claude?.use) window.claude.use('downloads').then(d => { downloads = d; }).catch(() => {});
// cache the app and the STEP reader for repeat and offline visits (not available inside sandboxed frames)
if ('serviceWorker' in navigator && window.isSecureContext && !window.claude && !/[?&]dev\b/.test(location.search))
  navigator.serviceWorker.register('sw.js').catch(() => {});
window.__ortho = {get S() { return S; }, get cells() { return cells; }, get model() { return model; }, engine, set, openInspector, swapCells, undo, autoArrange, svgNow};
