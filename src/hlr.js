// Hidden-line extraction for one view.
// A view is {m: Matrix4 (pure rotation, model -> view space), proj, cx, cy, h}.
// View space: x right, y up, +z towards the viewer. Output is 2D segments in tile
// coordinates, where the visible frame spans -1..1 on both axes.
import * as THREE from 'three';

/* ---------- projections ---------- */
// proj: {type: 'ortho' | 'oblique' | 'persp', k, ca, sa (oblique), D (perspective camera distance)}
export function makeProj(type, fovDeg = 40) {
  if (type === 'cabinet' || type === 'cavalier') {
    const k = type === 'cabinet' ? 0.5 : 1, a = 45 * Math.PI / 180;
    return {type: 'oblique', k, ca: Math.cos(a), sa: Math.sin(a)};
  }
  if (type === 'persp') return {type: 'persp', D: Math.max(1.25, 1.02 / Math.sin(fovDeg * Math.PI / 360))};
  return {type: 'ortho'};
}
/** screen position of a view-space point (before framing) */
export function project(p, x, y, z, out) {
  if (p.type === 'oblique') { out[0] = x - p.k * p.ca * z; out[1] = y - p.k * p.sa * z; }
  else if (p.type === 'persp') { const s = p.D / (p.D - z); out[0] = x * s; out[1] = y * s; }
  else { out[0] = x; out[1] = y; }
  return out;
}
/** direction from a view-space point towards the viewer (not normalised) */
function towardViewer(p, x, y, z, out) {
  if (p.type === 'oblique') { out[0] = p.k * p.ca; out[1] = p.k * p.sa; out[2] = 1; }
  else if (p.type === 'persp') { out[0] = -x; out[1] = -y; out[2] = p.D - z; }
  else { out[0] = 0; out[1] = 0; out[2] = 1; }
  return out;
}

/** Projected bounds of a view: sets view.cx, view.cy, view.h (half size). */
export function frameView(model, view, centerOrigin = false) {
  const e = view.m.elements, n = model.nV, stride = Math.max(1, Math.floor(n / 12000)), P = model.pos, o = [0, 0];
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i += stride) {
    const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
    project(view.proj, e[0] * px + e[4] * py + e[8] * pz, e[1] * px + e[5] * py + e[9] * pz, e[2] * px + e[6] * py + e[10] * pz, o);
    if (o[0] < x0) x0 = o[0]; if (o[0] > x1) x1 = o[0]; if (o[1] < y0) y0 = o[1]; if (o[1] > y1) y1 = o[1];
  }
  if (centerOrigin) { view.cx = 0; view.cy = 0; view.h = Math.max(-x0, x1, -y0, y1) * 1.03 || 1; }
  else { view.cx = (x0 + x1) / 2; view.cy = (y0 + y1) / 2; view.h = Math.max(x1 - x0, y1 - y0) / 2 * 1.03 || 1; }
  return view;
}

const VERT = `uniform mat4 uRot; out vec3 vP;
void main(){ vP = (uRot * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0); }`;
const FRAG = `uniform int uMode; uniform vec3 uW; uniform float uPersp; uniform float uD; uniform vec3 uL;
in vec3 vP; layout(location = 0) out highp vec4 fc;
void main(){
  if (uMode == 0) {
    highp float d = clamp((2.0 - vP.z) * 0.25, 0.0, 1.0);
    highp uint v = uint(d * 16777215.0);
    fc = vec4(float((v >> 16u) & 255u), float((v >> 8u) & 255u), float(v & 255u), 255.0) / 255.0;
  } else {
    vec3 n = normalize(cross(dFdx(vP), dFdy(vP)));
    vec3 w = uPersp > 0.5 ? normalize(vec3(0.0, 0.0, uD) - vP) : normalize(uW);
    if (dot(n, w) < 0.0) n = -n;
    fc = vec4(clamp(dot(n, normalize(uL)), 0.0, 1.0), 1.0, 0.0, 1.0);
  }
}`;

export class HLR {
  constructor(canvas) {
    this.renderer = new THREE.WebGLRenderer({canvas, antialias: false, alpha: false, powerPreference: 'high-performance'});
    this.renderer.setPixelRatio(1);
    this.scene = new THREE.Scene();
    this.mat = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: VERT, fragmentShader: FRAG,
      uniforms: {uRot: {value: new THREE.Matrix4()}, uMode: {value: 0}, uW: {value: new THREE.Vector3(0, 0, 1)},
        uPersp: {value: 0}, uD: {value: 5}, uL: {value: new THREE.Vector3(-0.45, 0.65, 0.6)}}
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.matrixAutoUpdate = false; this.mesh.frustumCulled = false; this.scene.add(this.mesh);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 3, 7); this.ortho.position.set(0, 0, 5); this.ortho.updateMatrixWorld();
    this.persp = new THREE.PerspectiveCamera(40, 1, 0.1, 10);
    this.rts = new Map(); this.ray = new THREE.Ray();
    this.ok = !!this.renderer.getContext();
    this.size = 0;
  }
  setModel(model) {
    this.model = model; this.mesh.geometry = model.geom;
    this.X = new Float32Array(model.nV); this.Y = new Float32Array(model.nV); this.Z = new Float32Array(model.nV);
    this.G = new Float32Array(model.nT * 3);
  }
  target(A) {
    let t = this.rts.get(A);
    if (!t) {
      t = {rt: new THREE.WebGLRenderTarget(A, A, {type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: true}),
        depth: new Uint8Array(A * A * 4), shade: new Uint8Array(A * A * 4)};
      this.rts.set(A, t);
    }
    return t;
  }
  setupView(view) {
    const p = view.proj, u = this.mat.uniforms;
    u.uRot.value.copy(view.m);
    u.uPersp.value = p.type === 'persp' ? 1 : 0; u.uD.value = p.D || 5;
    if (p.type === 'oblique') u.uW.value.set(p.k * p.ca, p.k * p.sa, 1); else u.uW.value.set(0, 0, 1);
    const mw = this.mesh.matrixWorld.copy(view.m);
    if (p.type === 'oblique') mw.premultiply(new THREE.Matrix4().set(1, 0, -p.k * p.ca, 0, 0, 1, -p.k * p.sa, 0, 0, 0, 1, 0, 0, 0, 0, 1));
    this.mesh.matrix.copy(mw);
    if (p.type === 'persp') {
      const cam = this.persp, n = p.D - 1.6, f = p.D + 1.6, s = n / p.D;
      cam.position.set(0, 0, p.D); cam.updateMatrixWorld();
      cam.projectionMatrix.makePerspective((view.cx - view.h) * s, (view.cx + view.h) * s, (view.cy + view.h) * s, (view.cy - view.h) * s, n, f);
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      return cam;
    }
    const cam = this.ortho;
    cam.left = view.cx - view.h; cam.right = view.cx + view.h; cam.top = view.cy + view.h; cam.bottom = view.cy - view.h;
    cam.updateProjectionMatrix();
    return cam;
  }
  /**
   * Render many views side by side into one atlas and read it back once (mode 0 depth, 1 shading).
   * Returns {buf, g, A}: view i occupies the R x R block at column i % g, row floor(i / g).
   */
  renderAtlas(views, R, mode) {
    const g = Math.ceil(Math.sqrt(views.length)), A = g * R, T = this.target(A), rt = T.rt, r = this.renderer;
    this.mat.uniforms.uMode.value = mode;
    rt.scissorTest = false; rt.viewport.set(0, 0, A, A); rt.scissor.set(0, 0, A, A);
    r.setRenderTarget(rt);
    r.setClearColor(mode === 0 ? 0xffffff : 0x000000, 1); r.clear();
    views.forEach((v, i) => {
      const x = (i % g) * R, y = Math.floor(i / g) * R;
      rt.viewport.set(x, y, R, R); rt.scissor.set(x, y, R, R); rt.scissorTest = true;
      r.setRenderTarget(rt);
      r.render(this.scene, this.setupView(v));
    });
    rt.scissorTest = false;
    const buf = mode === 0 ? T.depth : T.shade;
    r.readRenderTargetPixels(rt, 0, 0, A, A, buf);
    r.setRenderTarget(null);
    return {buf, g, A};
  }
  /** largest batch whose atlas stays within a 2048 px square */
  batchSize(R) { const g = Math.max(1, Math.floor(Math.min(2048, this.renderer.capabilities.maxTextureSize) / R)); return g * g; }

  /** Extract many views; batches share GPU passes and readbacks. */
  extractBatch(views, opts) {
    const out = [], B = this.batchSize(opts.R);
    for (let s = 0; s < views.length; s += B) {
      const part = views.slice(s, s + B), R = opts.R;
      const D = this.renderAtlas(part, R, 0);
      const Sh = opts.hatch && opts.hatch !== 'off' ? this.renderAtlas(part, R, 1) : null;
      part.forEach((v, i) => {
        const ox = (i % D.g) * R, oy = Math.floor(i / D.g) * R;
        out.push(this.lines(v, opts, {buf: D.buf, ox, oy, stride: D.A}, Sh && {buf: Sh.buf, ox, oy, stride: Sh.A}));
      });
    }
    return out;
  }
  extract(view, opts) { return this.extractBatch([view], opts)[0]; }

  /**
   * Extract the drawing of one view.
   * opts: {R, exact, hatch: 'off'|'single'|'cross', hatchGap (tile fraction)}
   * returns {vis, hid, hatch} Float32Arrays of x0,y0,x1,y1 in tile coordinates
   */
  lines(view, opts, DB, SB) {
    const m = this.model, e = view.m.elements, R = opts.R, P = m.pos, X = this.X, Y = this.Y, Z = this.Z, pr = view.proj;
    for (let i = 0; i < m.nV; i++) {
      const px = P[i * 3], py = P[i * 3 + 1], pz = P[i * 3 + 2];
      X[i] = e[0] * px + e[4] * py + e[8] * pz; Y[i] = e[1] * px + e[5] * py + e[9] * pz; Z[i] = e[2] * px + e[6] * py + e[10] * pz;
    }
    const dbuf = DB.buf, dox = DB.ox, doy = DB.oy, dst = DB.stride;

    // 1. candidate lines in view space: feature edges + smooth contour lines
    const L = [];
    for (let ed = 0; ed < m.ea.length; ed++) {
      if (!m.cls[ed]) continue;
      const a = m.ea[ed], b = m.eb[ed]; L.push(X[a], Y[a], Z[a], X[b], Y[b], Z[b]);
    }
    const featureEnd = L.length, selfNear = Math.min(0.05, Math.max(0.004, m.avgEdge * 1.5));
    const G = this.G, N = m.cornerN, w = [0, 0, 0];
    for (let t = 0; t < m.nT; t++) for (let k = 0; k < 3; k++) {
      const o = t * 9 + k * 3, v = m.tris[t * 3 + k];
      const nx = e[0] * N[o] + e[4] * N[o + 1] + e[8] * N[o + 2], ny = e[1] * N[o] + e[5] * N[o + 1] + e[9] * N[o + 2], nz = e[2] * N[o] + e[6] * N[o + 1] + e[10] * N[o + 2];
      towardViewer(pr, X[v], Y[v], Z[v], w);
      G[t * 3 + k] = nx * w[0] + ny * w[1] + nz * w[2];
    }
    const cross = [];
    for (let t = 0; t < m.nT; t++) {
      const g0 = G[t * 3], g1 = G[t * 3 + 1], g2 = G[t * 3 + 2];
      if ((g0 >= 0) === (g1 >= 0) && (g1 >= 0) === (g2 >= 0)) continue;
      cross.length = 0;
      for (let k = 0; k < 3; k++) {
        let ka = k, kb = (k + 1) % 3;
        let ga = G[t * 3 + ka], gb = G[t * 3 + kb];
        if ((ga >= 0) === (gb >= 0)) continue;
        let va = m.tris[t * 3 + ka], vb = m.tris[t * 3 + kb];
        if (va > vb) { const s = va; va = vb; vb = s; const sg = ga; ga = gb; gb = sg; }   // canonical order: shared points match exactly
        const s = ga / (ga - gb);
        cross.push(X[va] + (X[vb] - X[va]) * s, Y[va] + (Y[vb] - Y[va]) * s, Z[va] + (Z[vb] - Z[va]) * s);
      }
      if (cross.length === 6) L.push(...cross);
    }

    // 2. visibility of each line: fast depth-buffer test, refined by exact ray tests
    const toTile = R / 2, eps = 1.6 / (toTile / view.h) / 4 + 2e-4;
    const dAt = (ix, iy) => { if (ix < 0 || iy < 0 || ix >= R || iy >= R) return 1; const q = ((doy + iy) * dst + dox + ix) * 4; return (dbuf[q] * 65536 + dbuf[q + 1] * 256 + dbuf[q + 2]) / 16777215; };
    const pt = [0, 0], inv = 1 / view.h;
    const fastVis = (x, y, z) => {
      project(pr, x, y, z, pt);
      const px = ((pt[0] - view.cx) * inv + 1) * toTile, py = ((pt[1] - view.cy) * inv + 1) * toTile, d = (2 - z) / 4;
      const ix = px | 0, iy = py | 0; let mx = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const v = dAt(ix + dx, iy + dy); if (v > mx) mx = v; }
      return d <= mx + eps;
    };
    const ray = this.ray, wv = [0, 0, 0], bvh = m.bvh;
    let near = 0;
    const exactVis = (x, y, z) => {
      towardViewer(pr, x, y, z, wv);
      const l = Math.hypot(wv[0], wv[1], wv[2]), dx = wv[0] / l, dy = wv[1] / l, dz = wv[2] / l, off = 1.5e-3;
      const ox = x + dx * off, oy = y + dy * off, oz = z + dz * off;
      ray.origin.set(e[0] * ox + e[1] * oy + e[2] * oz, e[4] * ox + e[5] * oy + e[6] * oz, e[8] * ox + e[9] * oy + e[10] * oz);
      ray.direction.set(e[0] * dx + e[1] * dy + e[2] * dz, e[4] * dx + e[5] * dy + e[6] * dz, e[8] * dx + e[9] * dy + e[10] * dz);
      const hit = bvh.raycastFirst(ray, THREE.DoubleSide, near);
      return !hit || (pr.type === 'persp' && hit.distance > l - off);
    };
    const vis = [], hid = [], A = [0, 0], B = [0, 0];
    const emit = (seg, t0, t1, visible) => {
      const x0 = seg[0] + (seg[3] - seg[0]) * t0, y0 = seg[1] + (seg[4] - seg[1]) * t0, z0 = seg[2] + (seg[5] - seg[2]) * t0;
      const x1 = seg[0] + (seg[3] - seg[0]) * t1, y1 = seg[1] + (seg[4] - seg[1]) * t1, z1 = seg[2] + (seg[5] - seg[2]) * t1;
      project(pr, x0, y0, z0, A); project(pr, x1, y1, z1, B);
      (visible ? vis : hid).push((A[0] - view.cx) * inv, (A[1] - view.cy) * inv, (B[0] - view.cx) * inv, (B[1] - view.cy) * inv);
    };
    const seg = new Float64Array(6);
    let fast = new Uint8Array(64), fin = new Uint8Array(64), known = new Uint8Array(64);
    for (let i = 0; i < L.length; i += 6) {
      for (let k = 0; k < 6; k++) seg[k] = L[i + k];
      near = i >= featureEnd ? selfNear : 0;     // contour lines sit inside triangles: skip self-hits
      project(pr, seg[0], seg[1], seg[2], A); project(pr, seg[3], seg[4], seg[5], B);
      const ns = Math.max(1, Math.ceil(Math.hypot(B[0] - A[0], B[1] - A[1]) * inv * toTile / 0.8));
      if (fast.length < ns) { fast = new Uint8Array(ns * 2); fin = new Uint8Array(ns * 2); known = new Uint8Array(ns * 2); }
      const at = (t, j) => seg[j] + (seg[j + 3] - seg[j]) * t;
      for (let s = 0; s < ns; s++) { const t = (s + .5) / ns; fast[s] = fastVis(at(t, 0), at(t, 1), at(t, 2)) ? 1 : 0; }
      if (!opts.exact || !bvh) {
        let s0 = 0;
        for (let s = 1; s <= ns; s++) if (s === ns || fast[s] !== fast[s0]) { emit(seg, s0 / ns, s / ns, fast[s0]); s0 = s; }
        continue;
      }
      // exact: test samples near every fast transition, and the middle of every run
      known.fill(0, 0, ns); fin.set(fast.subarray(0, ns));
      const test = s => { if (!known[s]) { const t = (s + .5) / ns; fin[s] = exactVis(at(t, 0), at(t, 1), at(t, 2)) ? 1 : 0; known[s] = 1; } return fin[s]; };
      let s0 = 0;
      for (let s = 1; s <= ns; s++) {
        if (s < ns && fast[s] === fast[s0]) continue;
        const mid = (s0 + s - 1) >> 1;
        if (test(mid) !== fast[s0]) for (let j = s0; j < s; j++) test(j);      // thin occluder missed by the buffer
        for (let j = Math.max(0, s0 - 2); j <= Math.min(ns - 1, s0 + 2); j++) if (s0 > 0) test(j);
        s0 = s;
      }
      // runs from the refined classification; bisect boundaries where both sides were ray-tested
      let r0 = 0, t0 = 0;
      for (let s = 1; s <= ns; s++) {
        if (s < ns && fin[s] === fin[r0]) continue;
        let t1 = 1;
        if (s < ns) {
          t1 = s / ns;
          if (known[s - 1] && known[s]) {
            let lo = (s - .5) / ns, hi = (s + .5) / ns; const vlo = fin[s - 1];
            for (let it = 0; it < 9; it++) { const md = (lo + hi) / 2; if ((exactVis(at(md, 0), at(md, 1), at(md, 2)) ? 1 : 0) === vlo) lo = md; else hi = md; }
            t1 = (lo + hi) / 2;
          }
        }
        emit(seg, t0, t1, fin[r0]); r0 = s; t0 = t1;
      }
    }

    // 3. optional hatching from a shading pass
    let hatch = [];
    if (SB) {
      const sb = SB.buf, gap = opts.hatchGap, step = 1.6 / R;
      const sets = opts.hatch === 'cross' ? [[Math.PI / 4, .40], [-Math.PI / 4, .66]] : [[Math.PI / 4, .40]];
      for (const [ang, thr] of sets) {
        const dx = Math.cos(ang), dy = Math.sin(ang), nx = -dy, ny = dx;
        for (let off = -1.42; off <= 1.42; off += gap) {
          let run = -1;
          for (let s = -1.42; s <= 1.42 + step; s += step) {
            const u = nx * off + dx * s, v = ny * off + dy * s;
            let inside = false;
            if (u > -1 && u < 1 && v > -1 && v < 1) {
              const q = ((SB.oy + (((v + 1) * toTile) | 0)) * SB.stride + SB.ox + (((u + 1) * toTile) | 0)) * 4;
              inside = sb[q + 1] > 128 && (1 - sb[q] / 255) > thr;
            }
            if (inside && run === -1) run = s;
            if (!inside && run !== -1) {
              if (s - run > step * 1.5) hatch.push(nx * off + dx * run, ny * off + dy * run, nx * off + dx * (s - step), ny * off + dy * (s - step));
              run = -1;
            }
          }
        }
      }
    }
    return {vis: new Float32Array(vis), hid: new Float32Array(hid), hatch: new Float32Array(hatch)};
  }
}
