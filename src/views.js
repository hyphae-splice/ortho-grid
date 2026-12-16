// Viewpoint generation, repeat detection and arrangement.
// Views are stored as V: a rotation (Matrix4) of the world, before the up-axis fix.
import * as THREE from 'three';

const DEG = Math.PI / 180;
export const rot = (ax, deg) => new THREE.Matrix4()['makeRotation' + ax](deg * DEG);
/** camera at elevation el, azimuth az (from +Z towards +X), world up kept up */
export const baseView = (el, az) => rot('X', el).multiply(rot('Y', -az));
export const upFix = up => (up === 'z' ? rot('X', -90) : new THREE.Matrix4());
export const fmt = d => { let v = ((d % 360) + 360) % 360; if (v > 180) v -= 360; v = Math.round(v); return (v === 0 ? 0 : v) + '°'; };

/** Azimuth, elevation and roll of a view, for labels. */
export function describe(V) {
  const e = V.elements, d = [e[2], e[6], e[10]];
  const el = Math.asin(Math.max(-1, Math.min(1, d[1]))) / DEG;
  const az = Math.abs(d[0]) + Math.abs(d[2]) < 1e-9 ? 0 : Math.atan2(d[0], d[2]) / DEG;
  const B = baseView(el, az).elements, ub = [B[1], B[5], B[9]], uv = [e[1], e[5], e[9]];
  const cx = ub[1] * uv[2] - ub[2] * uv[1], cy = ub[2] * uv[0] - ub[0] * uv[2], cz = ub[0] * uv[1] - ub[1] * uv[0];
  const roll = Math.atan2(cx * d[0] + cy * d[1] + cz * d[2], ub[0] * uv[0] + ub[1] * uv[1] + ub[2] * uv[2]) / DEG;
  return {el, az, roll, label: 'az ' + fmt(az) + '  el ' + fmt(el) + (Math.abs(roll) > 0.5 && Math.abs(el) < 89.5 ? '  roll ' + fmt(roll) : '')};
}

let CUBE = null;
function cube24() {
  if (CUBE) return CUBE;
  const ups = [new THREE.Matrix4(), rot('Z', 90), rot('Z', 180), rot('Z', -90), rot('X', 90), rot('X', -90)];
  CUBE = []; ups.forEach(u => [0, 90, 180, 270].forEach(s => CUBE.push(rot('Y', s).multiply(u)))); return CUBE;
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Symmetries of the model expressed in world space (3x3 row-major). */
export function worldSyms(model, up, includeMirror) {
  const U = up === 'z' ? [1, 0, 0, 0, 0, 1, 0, -1, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul = (A, B) => { const C = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C.push(A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]); return C; };
  const UT = [U[0], U[3], U[6], U[1], U[4], U[7], U[2], U[5], U[8]];
  return model.syms.filter(s => includeMirror || s.det > 0).map(s => mul(mul(U, s.g), UT));
}

/* Evenly spread view directions: the 26 standard views first, then farthest-point fill, with the
   distance between two directions measured after folding by the object's symmetries. */
export function uniqueDirs(P, syms) {
  const s2 = Math.SQRT1_2, s3 = 1 / Math.sqrt(3), seeds = [[0, 0, 1], [1, 0, 0], [0, 0, -1], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
  for (const sy of [1, -1]) for (const sx of [1, -1]) for (const sz of [1, -1]) seeds.push([sx * s3, sy * s3, sz * s3]);
  for (const a of [1, -1]) for (const b of [1, -1]) seeds.push([a * s2, 0, b * s2], [0, a * s2, b * s2], [a * s2, b * s2, 0]);
  const ap = (g, d) => [g[0] * d[0] + g[1] * d[1] + g[2] * d[2], g[3] * d[0] + g[4] * d[1] + g[5] * d[2], g[6] * d[0] + g[7] * d[1] + g[8] * d[2]];
  const M = Math.max(4 * P, 3000), F = [], ga = Math.PI * (3 - Math.sqrt(5)), md = new Float32Array(M).fill(Infinity), chosen = [];
  for (let i = 0; i < M; i++) { const y = 1 - 2 * (i + .5) / M, r = Math.sqrt(1 - y * y); F.push([Math.sin(ga * i) * r, y, Math.cos(ga * i) * r]); }
  const take = d => {
    chosen.push(d);
    for (const g of syms) { const e = ap(g, d); for (let j = 0; j < M; j++) { const v = 1 - (F[j][0] * e[0] + F[j][1] * e[1] + F[j][2] * e[2]); if (v < md[j]) md[j] = v; } }
  };
  for (const sd of seeds) {
    if (chosen.length >= P) break;
    if (!chosen.some(c => syms.some(g => { const e = ap(g, c); return e[0] * sd[0] + e[1] * sd[1] + e[2] * sd[2] > 1 - 1e-6; }))) take(sd);
  }
  while (chosen.length < P) {
    let bj = 0; for (let j = 1; j < M; j++) if (md[j] > md[bj]) bj = j;
    if (md[bj] < 1e-6) break; take(F[bj]);
  }
  return chosen;
}

/**
 * Evenly spread 3D orientations (tumbling), folded by the object's symmetries.
 * Farthest-point sampling over a pool of random rotations, where two orientations count as the same
 * if an object symmetry maps one onto the other (and, with mirrors on, if one is the mirror image).
 * tumbleDeg limits how far the object's up axis may turn away from facing the viewer (180 = anything).
 * Returns Matrix4 rotations V (world -> view).
 */
export function uniqueRotations(P, model, up, mirror, tumbleDeg, seed = 1) {
  const U = up === 'z' ? [1, 0, 0, 0, 0, 1, 0, -1, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1];
  const mul = (A, B) => { const C = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) C[r * 3 + c] = A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]; return C; };
  const UT = [U[0], U[3], U[6], U[1], U[4], U[7], U[2], U[5], U[8]];
  const ws = model.syms.map(s => ({g: mul(mul(U, s.g), UT), det: s.det}));
  const proper = ws.filter(s => s.det > 0).map(s => s.g), improper = mirror ? ws.filter(s => s.det < 0).map(s => s.g) : [];
  const H = [-1, 0, 0, 0, 1, 0, 0, 0, 1];
  const cosT = Math.cos(Math.min(180, Math.max(1, tumbleDeg)) * DEG) - 1e-9;
  const M = Math.min(14000, Math.max(30 * P, 5000)), F = new Float64Array(M * 9), rnd = mulberry(seed * 104729);
  let m = 0;
  const push = R => { if (R[7] < cosT) return; F.set(R, m * 9); m++; };    // R[7] = z of the object's up axis in view space
  push([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  const q = new THREE.Quaternion(), M4 = new THREE.Matrix4();
  for (let guard = 0; m < M && guard < M * 60; guard++) {
    const u1 = rnd(), u2 = rnd(), u3 = rnd();
    q.set(Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3));
    const e = M4.makeRotationFromQuaternion(q).elements;
    push([e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]);
  }
  const md = new Float64Array(m).fill(Infinity), chosen = [];
  const take = i => {
    chosen.push(i);
    const C = Array.from(F.subarray(i * 9, i * 9 + 9));
    const eq = proper.map(g => mul(C, g)).concat(improper.map(s => mul(mul(H, C), s)));
    for (const E of eq) for (let j = 0; j < m; j++) {
      const o = j * 9;
      const v = (3 - (F[o] * E[0] + F[o + 1] * E[1] + F[o + 2] * E[2] + F[o + 3] * E[3] + F[o + 4] * E[4] + F[o + 5] * E[5] + F[o + 6] * E[6] + F[o + 7] * E[7] + F[o + 8] * E[8])) / 4;
      if (v < md[j]) md[j] = v;
    }
  };
  take(0);
  while (chosen.length < P) {
    let bj = 0; for (let j = 1; j < m; j++) if (md[j] > md[bj]) bj = j;
    if (md[bj] < 1e-6) break; take(bj);
  }
  return chosen.map(i => { const R = F.subarray(i * 9, i * 9 + 9); return new THREE.Matrix4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1); });
}

export const ENG_VIEWS = {
  third: [{name: 'TOP', el: 90, az: 0, r: 0, c: 0}, {name: 'ISOMETRIC', el: 35.264, az: 45, r: 0, c: 1, iso: true},
          {name: 'FRONT', el: 0, az: 0, r: 1, c: 0}, {name: 'RIGHT SIDE', el: 0, az: 90, r: 1, c: 1}],
  first: [{name: 'FRONT', el: 0, az: 0, r: 0, c: 0}, {name: 'LEFT SIDE', el: 0, az: -90, r: 0, c: 1},
          {name: 'TOP', el: 90, az: 0, r: 1, c: 0}, {name: 'ISOMETRIC', el: 35.264, az: 45, r: 1, c: 1, iso: true}]
};

/** Candidate views for a mapping. Each: {v, label, el?, az?, r?, c?, eng?} */
export function candidates(S, model) {
  const R = S.rows, C = S.cols, N = R * C, out = [], base = baseView(S.el, S.az);
  if (S.mode === 'eng') return ENG_VIEWS[S.angle].map(t => ({v: baseView(t.el, t.az), label: t.name, r: t.r, c: t.c, eng: t}));
  if (S.mode === 'tumble') {
    const P = S.repeats === 'off' ? N : Math.min(Math.ceil(N * 1.4) + 8, 900);
    const mirror = S.repeats !== 'off' && S.mirror;
    const model2 = S.repeats === 'off' ? {syms: [{g: [1, 0, 0, 0, 1, 0, 0, 0, 1], det: 1}]} : model;
    return uniqueRotations(P, model2, S.up, mirror, S.tumble, S.seed).map(v => ({v, label: describe(v).label}));
  }
  if (S.mode === 'unique') {
    const P = S.repeats === 'off' ? N : Math.min(Math.ceil(N * 1.5) + 8, 900);
    const syms = S.repeats === 'off' ? [[1, 0, 0, 0, 1, 0, 0, 0, 1]] : worldSyms(model, S.up, S.mirror);
    for (const d of uniqueDirs(P, syms)) {
      const el = Math.asin(Math.max(-1, Math.min(1, d[1]))) / DEG, az = Math.abs(d[0]) + Math.abs(d[2]) < 1e-9 ? 0 : Math.atan2(d[0], d[2]) / DEG;
      out.push({v: baseView(el, az), label: 'az ' + fmt(az) + '  el ' + fmt(el), el, az});
    }
    return out;
  }
  const step = (range, n) => range >= 360 ? range / n : (n > 1 ? range / (n - 1) : 0);
  const rnd = mulberry(S.seed * 9973);
  for (let r = 0; r < R; r++) for (let c = 0; c < C; c++) {
    let v, label;
    if (S.mode === 'sweep') {
      const ar = r * step(S.rangeR, R), ac = c * step(S.rangeC, C);
      v = base.clone().multiply(rot(S.axR, ar)).multiply(rot(S.axC, ac));
      label = S.axR + ' ' + fmt(ar) + '  ' + S.axC + ' ' + fmt(ac);
    } else if (S.mode === 'orbit') {
      const az = c * step(S.rangeC, C), el = S.rangeR / 2 - (r + .5) * S.rangeR / R;
      v = baseView(el, az); label = 'az ' + fmt(az) + '  el ' + fmt(el);
    } else if (S.mode === 'cube') {
      const i = (c * R + r) % 24; v = base.clone().multiply(cube24()[i]); label = 'orientation ' + (i + 1) + ' of 24';
    } else {
      const u1 = rnd(), u2 = rnd(), u3 = rnd();
      const qt = new THREE.Quaternion(Math.sqrt(1 - u1) * Math.sin(2 * Math.PI * u2), Math.sqrt(1 - u1) * Math.cos(2 * Math.PI * u2), Math.sqrt(u1) * Math.sin(2 * Math.PI * u3), Math.sqrt(u1) * Math.cos(2 * Math.PI * u3));
      v = base.clone().multiply(new THREE.Matrix4().makeRotationFromQuaternion(qt));
      label = describe(v).label;
    }
    out.push({v, label});
  }
  return out;
}

/* ---------- drawing fingerprints ---------- */
export const SIG = 32;
export function signature(t) {
  const G = SIG, a = new Float32Array(G * G), b = new Float32Array(G * G);
  const plot = (arr, w) => {
    for (let i = 0; i < arr.length; i += 4) {
      const x0 = (arr[i] + 1) * G / 2, y0 = (arr[i + 1] + 1) * G / 2, x1 = (arr[i + 2] + 1) * G / 2, y1 = (arr[i + 3] + 1) * G / 2;
      const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2) + 1;
      for (let k = 0; k <= n; k++) {
        const ix = Math.min(G - 1, Math.max(0, (x0 + (x1 - x0) * k / n) | 0)), iy = Math.min(G - 1, Math.max(0, (y0 + (y1 - y0) * k / n) | 0));
        if (a[iy * G + ix] < w) a[iy * G + ix] = w;
      }
    }
  };
  plot(t.hid, .5); plot(t.vis, 1);
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) {
    let s = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += a[Math.min(G - 1, Math.max(0, y + dy)) * G + Math.min(G - 1, Math.max(0, x + dx))];
    b[y * G + x] = s / 9;
  }
  return b;
}
export function sigDist(a, b, flip) {
  const G = SIG; let d = 0, s = 0;
  for (let y = 0; y < G; y++) for (let x = 0; x < G; x++) { const av = a[y * G + x], bv = b[y * G + (flip ? G - 1 - x : x)]; d += Math.abs(av - bv); s += av + bv; }
  return s > 0 ? 2 * d / s : 0;
}

/**
 * Arrange tiles on the grid so neighbouring views look alike (simulated annealing over swaps).
 * tiles: array with .m (Matrix4 incl. up fix) and .sig. Returns a new order (array of tiles).
 */
export function arrangeSmooth(tiles, cols, modelSyms, seed = 1, w = {sig: 1, rot: 0.6}, restarts = 1) {
  const K = tiles.length; if (K < 3) return tiles.slice();
  const rows = Math.ceil(K / cols), proper = modelSyms.filter(s => s.det > 0).map(s => s.g);
  // pairwise dissimilarity: how different the drawings look, plus how far apart the views are
  const R3 = tiles.map(t => { const e = t.m.elements; return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]]; });
  const D = new Float32Array(K * K);
  for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) {
    let best = 1;
    for (const g of proper) {
      // angle between R_i * g and R_j: trace((R_i g) R_j^T)
      const A = R3[i], B = R3[j]; let tr = 0;
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
        const ag = A[r * 3] * g[c] + A[r * 3 + 1] * g[3 + c] + A[r * 3 + 2] * g[6 + c];
        tr += ag * B[r * 3 + c];
      }
      best = Math.min(best, Math.acos(Math.max(-1, Math.min(1, (tr - 1) / 2))) / Math.PI);
    }
    D[i * K + j] = D[j * K + i] = w.sig * sigDist(tiles[i].sig, tiles[j].sig) + w.rot * best;
  }
  let at = new Int32Array(rows * cols).fill(-1);
  for (let i = 0; i < K; i++) at[i] = i;
  const start = at.slice();
  const nb = cell => { const r = Math.floor(cell / cols), c = cell % cols, out = [];
    for (const [dr, dc, w] of [[0, 1, 1], [0, -1, 1], [1, 0, 1], [-1, 0, 1], [1, 1, .5], [1, -1, .5], [-1, 1, .5], [-1, -1, .5]]) {
      const rr = r + dr, cc = c + dc; if (rr >= 0 && rr < rows && cc >= 0 && cc < cols && rr * cols + cc < K) out.push(rr * cols + cc, w);
    } return out; };
  const NB = Array.from({length: K}, (_, i) => nb(i));
  const local = (cell, idx, skip) => { let s = 0; const n = NB[cell]; for (let k = 0; k < n.length; k += 2) { if (n[k] === skip) continue; s += n[k + 1] * D[idx * K + at[n[k]]]; } return s; };
  let mean = 0; for (let i = 0; i < K * K; i++) mean += D[i]; mean /= K * K;
  const energy = () => { let e = 0; for (let c = 0; c < K; c++) e += local(c, at[c], -1); return e; };
  let best = null, bestE = Infinity;
  for (let run = 0; run < restarts; run++) {
  at = start.slice();
  const rnd = mulberry((seed + run * 31) * 7919), iters = Math.min(1500000, 3000 * K);
  let T = mean * 0.25;
  const cool = Math.pow(0.002 / 0.25, 1 / iters);
  for (let it = 0; it < iters; it++, T *= cool) {
    const a = (rnd() * K) | 0;
    let b;
    if (rnd() < 0.7) { const r = Math.floor(a / cols) + ((rnd() * 7) | 0) - 3, c = a % cols + ((rnd() * 7) | 0) - 3; b = r * cols + c; if (r < 0 || c < 0 || c >= cols || b >= K || b < 0) continue; }
    else b = (rnd() * K) | 0;
    if (a === b) continue;
    const ia = at[a], ib = at[b];
    const before = local(a, ia, -1) + local(b, ib, a);
    at[a] = ib; at[b] = ia;
    const after = local(a, ib, -1) + local(b, ia, a);
    const dE = after - before;
    if (dE > 0 && rnd() >= Math.exp(-dE / T)) { at[a] = ia; at[b] = ib; }
  }
  const e = energy(); if (e < bestE) { bestE = e; best = at.slice(); }
  }
  return Array.from({length: K}, (_, i) => tiles[best[i]]);
}

/** Starting order for unique views: rows run top views to bottom views, each sweeping around. */
export function byElevation(tiles, cols) {
  const s = tiles.slice().sort((a, b) => (b.el ?? 0) - (a.el ?? 0)), rows = [];
  for (let k = 0; k < s.length; k += cols) rows.push(s.slice(k, k + cols).sort((a, b) => (a.az ?? 0) - (b.az ?? 0)));
  return rows.flat();
}
