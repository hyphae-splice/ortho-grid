// Model loading and topology: welding, winding repair, edge classes, smooth normals, symmetry.
import * as THREE from 'three';
// file readers and the ray-tracing library load on demand, so the first view doesn't wait for them

const DEG = Math.PI / 180;

/**
 * Build the drawing model from a triangle soup.
 * input.soup    Float32Array, 9 numbers per triangle
 * input.normals optional Float32Array, per soup vertex (exact surface normals from CAD)
 * input.faceIds optional Int32Array, per soup triangle: the B-rep face it belongs to
 */
export function buildModel({soup, normals = null, faceIds = null, name, units = ''}) {
  const nIn = soup.length / 3;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < nIn; i++) for (let k = 0; k < 3; k++) {
    const v = soup[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v;
  }
  const diag = Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
  const q = diag * 1e-6;
  const map = new Map(), vx = [], idx = new Int32Array(nIn);
  for (let i = 0; i < nIn; i++) {
    const x = soup[i * 3], y = soup[i * 3 + 1], z = soup[i * 3 + 2];
    const key = Math.round(x / q) + ',' + Math.round(y / q) + ',' + Math.round(z / q);
    let id = map.get(key);
    if (id === undefined) { id = vx.length / 3; map.set(key, id); vx.push(x, y, z); }
    idx[i] = id;
  }
  const nV = vx.length / 3;
  const c = [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2, (mn[2] + mx[2]) / 2];
  let r = 0;
  for (let i = 0; i < nV; i++) r = Math.max(r, Math.hypot(vx[i * 3] - c[0], vx[i * 3 + 1] - c[1], vx[i * 3 + 2] - c[2]));
  r = r || 1;
  const pos = new Float32Array(nV * 3);
  for (let i = 0; i < nV * 3; i++) pos[i] = (vx[i] - c[i % 3]) / r;

  // keep non-degenerate triangles, with their B-rep face and source corner normals
  const tl = [], bl = [], nl = [];
  for (let t = 0; t < nIn / 3; t++) {
    const a = idx[t * 3], b = idx[t * 3 + 1], d = idx[t * 3 + 2];
    if (a === b || b === d || a === d) continue;
    tl.push(a, b, d);
    if (faceIds) bl.push(faceIds[t]);
    if (normals) for (let k = 0; k < 9; k++) nl.push(normals[t * 9 + k]);
  }
  const tris = new Uint32Array(tl), nT = tris.length / 3;
  const brep = faceIds ? Int32Array.from(bl) : null;
  const srcN = normals ? Float32Array.from(nl) : null;

  // edges with adjacency
  const emap = new Map(), ea = [], eb = [], f1 = [], f2 = [], d1 = [], d2 = [], nm = [];
  const faceEdges = new Int32Array(nT * 3);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const u = tris[t * 3 + k], w = tris[t * 3 + (k + 1) % 3];
    const a = Math.min(u, w), b = Math.max(u, w), dir = u === a ? 1 : 0, key = a * nV + b;
    let e = emap.get(key);
    if (e === undefined) { e = ea.length; emap.set(key, e); ea.push(a); eb.push(b); f1.push(t); f2.push(-1); d1.push(dir); d2.push(0); nm.push(0); }
    else if (f2[e] < 0) { f2[e] = t; d2[e] = dir; }
    else nm[e] = 1;
    faceEdges[t * 3 + k] = e;
  }
  // consistent winding across each connected manifold patch
  const flip = new Uint8Array(nT), seen = new Uint8Array(nT), queue = new Int32Array(nT);
  for (let s = 0; s < nT; s++) {
    if (seen[s]) continue;
    seen[s] = 1; let qh = 0, qt = 0; queue[qt++] = s;
    while (qh < qt) {
      const f = queue[qh++];
      for (let k = 0; k < 3; k++) {
        const e = faceEdges[f * 3 + k]; if (nm[e] || f2[e] < 0) continue;
        const g = f1[e] === f ? f2[e] : f1[e]; if (seen[g]) continue;
        const df = f1[e] === f ? d1[e] : d2[e], dg = f1[e] === f ? d2[e] : d1[e];
        flip[g] = 1 ^ df ^ flip[f] ^ dg; seen[g] = 1; queue[qt++] = g;
      }
    }
  }
  const fn = new Float32Array(nT * 3), fa = new Float32Array(nT);
  for (let t = 0; t < nT; t++) {
    if (flip[t]) {
      const tmp = tris[t * 3 + 1]; tris[t * 3 + 1] = tris[t * 3 + 2]; tris[t * 3 + 2] = tmp;
      if (srcN) for (let k = 0; k < 3; k++) { const x = srcN[t * 9 + 3 + k]; srcN[t * 9 + 3 + k] = srcN[t * 9 + 6 + k]; srcN[t * 9 + 6 + k] = x; }
    }
    const a = tris[t * 3] * 3, b = tris[t * 3 + 1] * 3, d = tris[t * 3 + 2] * 3;
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2];
    const wx = pos[d] - pos[a], wy = pos[d + 1] - pos[a + 1], wz = pos[d + 2] - pos[a + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, l = Math.hypot(nx, ny, nz) || 1;
    fn[t * 3] = nx / l; fn[t * 3 + 1] = ny / l; fn[t * 3 + 2] = nz / l; fa[t] = l / 2;
  }
  if (srcN) for (let i = 0; i < srcN.length; i += 3) {
    const l = Math.hypot(srcN[i], srcN[i + 1], srcN[i + 2]) || 1; srcN[i] /= l; srcN[i + 1] /= l; srcN[i + 2] /= l;
  }
  // vertex -> triangle fan (CSR)
  const vStart = new Int32Array(nV + 1);
  for (let i = 0; i < tris.length; i++) vStart[tris[i] + 1]++;
  for (let v = 0; v < nV; v++) vStart[v + 1] += vStart[v];
  const vTris = new Int32Array(tris.length), fill = vStart.slice(0, nV);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) vTris[fill[tris[t * 3 + k]]++] = t;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geom.setIndex(new THREE.BufferAttribute(tris, 1));

  const model = {
    name, units, pos, nV, tris, nT, fn, fa, brep, srcN, vStart, vTris,
    ea: Int32Array.from(ea), eb: Int32Array.from(eb), f1: Int32Array.from(f1), f2: Int32Array.from(f2), nm: Uint8Array.from(nm),
    cls: new Uint8Array(ea.length), cornerN: new Float32Array(nT * 9),
    size: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]],
    half: [(mx[0] - mn[0]) / 2 / r, (mx[1] - mn[1]) / 2 / r, (mx[2] - mn[2]) / 2 / r],
    geom, bvh: null, faces: brep ? new Set(brep).size : 0
  };
  // typical triangle size, used to ignore a curved surface occluding its own outline
  let el = 0, ne = 0;
  for (let e = 0; e < model.ea.length; e += Math.max(1, Math.floor(model.ea.length / 5000))) {
    const a = model.ea[e] * 3, b = model.eb[e] * 3; el += Math.hypot(pos[a] - pos[b], pos[a + 1] - pos[b + 1], pos[a + 2] - pos[b + 2]); ne++;
  }
  model.avgEdge = ne ? el / ne : 0.01;
  model.syms = detectSyms(model);
  return model;
}

/** Edge classes (1 = always drawn) and per-corner smooth normals for contour lines. */
export function classify(m, creaseDeg, showTangent) {
  const c = Math.cos(creaseDeg * DEG), ct = Math.cos(3 * DEG);
  const cornerOf = (t, v) => (m.tris[t * 3] === v ? 0 : m.tris[t * 3 + 1] === v ? 1 : 2);
  const nAt = (t, v) => { const o = t * 9 + cornerOf(t, v) * 3, s = m.srcN || null; return s ? [s[o], s[o + 1], s[o + 2]] : [m.fn[t * 3], m.fn[t * 3 + 1], m.fn[t * 3 + 2]]; };
  const dotf = (a, b) => m.fn[a * 3] * m.fn[b * 3] + m.fn[a * 3 + 1] * m.fn[b * 3 + 1] + m.fn[a * 3 + 2] * m.fn[b * 3 + 2];
  for (let e = 0; e < m.ea.length; e++) {
    const a = m.f1[e], b = m.f2[e];
    if (b < 0 || m.nm[e]) { m.cls[e] = 1; continue; }
    if (m.brep) {
      if (m.brep[a] === m.brep[b]) { m.cls[e] = 0; continue; }       // inside one CAD face: never an edge
      if (showTangent) { m.cls[e] = 1; continue; }
      // tangent edge: surface normals agree on both sides at both ends
      const va = m.ea[e], vb = m.eb[e];
      const p = nAt(a, va), q = nAt(b, va), s = nAt(a, vb), u = nAt(b, vb);
      const tangent = m.srcN
        ? p[0] * q[0] + p[1] * q[1] + p[2] * q[2] > ct && s[0] * u[0] + s[1] * u[1] + s[2] * u[2] > ct
        : dotf(a, b) > ct;
      m.cls[e] = tangent ? 0 : 1;
    } else m.cls[e] = dotf(a, b) < c ? 1 : 0;
  }
  // corner normals: exact CAD normals when we have them, otherwise auto-smooth within the feature angle
  if (m.srcN) { m.cornerN.set(m.srcN); return; }
  for (let t = 0; t < m.nT; t++) for (let k = 0; k < 3; k++) {
    const v = m.tris[t * 3 + k]; let x = 0, y = 0, z = 0;
    for (let i = m.vStart[v]; i < m.vStart[v + 1]; i++) {
      const u = m.vTris[i];
      if (u !== t && (dotf(u, t) < c || (m.brep && m.brep[u] !== m.brep[t]))) continue;
      x += m.fn[u * 3] * m.fa[u]; y += m.fn[u * 3 + 1] * m.fa[u]; z += m.fn[u * 3 + 2] * m.fa[u];
    }
    const l = Math.hypot(x, y, z) || 1, o = t * 9 + k * 3;
    m.cornerN[o] = x / l; m.cornerN[o + 1] = y / l; m.cornerN[o + 2] = z / l;
  }
}

/** What a background worker needs to draw the model. */
export const serialize = m => ({name: m.name, units: m.units, pos: m.pos, nV: m.nV, tris: m.tris, nT: m.nT,
  ea: m.ea, eb: m.eb, cls: m.cls, cornerN: m.cornerN, avgEdge: m.avgEdge});
/** Rebuild a drawable model from serialize() output (inside a worker). */
export function hydrate(d) {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(d.pos, 3));
  geom.setIndex(new THREE.BufferAttribute(d.tris, 1));
  return {...d, geom, bvh: null};
}
/** Build the ray-tracing structure for exact hidden lines, loading the library the first time. */
export function ensureBVH(m) {
  if (!m.bvhP) m.bvhP = import('three-mesh-bvh').then(({MeshBVH}) => {
    // the BVH reorders its own index buffer, so it gets a separate geometry
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
    g.setIndex(new THREE.BufferAttribute(m.tris.slice(), 1));
    m.bvh = new MeshBVH(g);
  });
  return m.bvhP;
}

/** Axis swaps and flips (signed permutation matrices, row-major) that map the vertex set onto itself. */
function detectSyms(m) {
  const n = m.nV, cell = 4e-3, key = (x, y, z) => ((x + 600) * 1200 + (y + 600)) * 1200 + (z + 600);
  const set = new Set();
  for (let i = 0; i < n; i++) set.add(key(Math.floor(m.pos[i * 3] / cell), Math.floor(m.pos[i * 3 + 1] / cell), Math.floor(m.pos[i * 3 + 2] / cell)));
  const stride = Math.max(1, Math.floor(n / 1500)), out = [];
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const p of perms) for (let sg = 0; sg < 8; sg++) {
    const s = [sg & 1 ? -1 : 1, sg & 2 ? -1 : 1, sg & 4 ? -1 : 1], g = [0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let row = 0; row < 3; row++) g[row * 3 + p[row]] = s[row];
    let ok = true;
    for (let i = 0; i < n && ok; i += stride) {
      const v = [m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]];
      const ix = Math.floor(s[0] * v[p[0]] / cell), iy = Math.floor(s[1] * v[p[1]] / cell), iz = Math.floor(s[2] * v[p[2]] / cell);
      let hit = false;
      for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) for (let d = -1; d <= 1 && !hit; d++) hit = set.has(key(ix + a, iy + b, iz + d));
      ok = hit;
    }
    if (ok) out.push({g, det: g[0] * (g[4] * g[8] - g[5] * g[7]) - g[1] * (g[3] * g[8] - g[5] * g[6]) + g[2] * (g[3] * g[7] - g[4] * g[6])});
  }
  return out;
}

/* ---------- sample objects ---------- */
export function soupOf(geoms) {
  const arrs = geoms.map(g => (g.index ? g.toNonIndexed() : g).attributes.position.array);
  const out = new Float32Array(arrs.reduce((n, a) => n + a.length, 0)); let o = 0;
  for (const a of arrs) { out.set(a, o); o += a.length; }
  return out;
}
const box = (sx, sy, sz, x, y, z) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, z);
const cyl = (r, h, x, y, z, seg = 24) => new THREE.CylinderGeometry(r, r, h, seg).translate(x, y, z);
export const SAMPLES = {
  square: () => { const g = [box(1, .075, 1, 0, .8125, 0)];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.push(box(.13, .775, .13, sx * .435, .3875, sz * .435)); return g; },
  table: () => { const g = [box(1.4, .08, .9, 0, .74, 0)];
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.push(box(.08, .7, .08, sx * .62, .35, sz * .37)); return g; },
  chair: () => { const g = [box(.5, .05, .5, 0, .45, 0)];
    for (const sx of [-1, 1]) { g.push(box(.05, .425, .05, sx * .215, .2125, .215)); g.push(box(.05, 1, .05, sx * .215, .5, -.215)); }
    g.push(box(.38, .12, .03, 0, .88, -.215), box(.38, .06, .03, 0, .68, -.215)); return g; },
  stool: () => { const g = [cyl(.3, .05, 0, .625, 0, 64)];
    for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + Math.PI / 4; g.push(cyl(.025, .6, Math.cos(a) * .21, .3, Math.sin(a) * .21, 16)); }
    for (const s of [-1, 1]) g.push(box(.3, .025, .025, 0, .2, s * .148), box(.025, .025, .3, s * .148, .26, 0));
    return g; },
  bracket: () => { const tri = new THREE.Shape([new THREE.Vector2(-.4, .1), new THREE.Vector2(.25, .1), new THREE.Vector2(-.4, .65)]);
    const gus = z => new THREE.ExtrudeGeometry(tri, {depth: .06, bevelEnabled: false}).translate(0, 0, z - .03);
    return [box(1, .1, .6, 0, .05, 0), box(.1, .8, .6, -.45, .4, 0), gus(-.2), gus(.2), cyl(.08, .04, .3, .12, 0, 48)]; },
  knot: () => [new THREE.TorusKnotGeometry(.5, .16, 200, 24)]
};

/* ---------- file loading ---------- */
function soupFromObject(obj) {
  obj.updateMatrixWorld(true); const geoms = [];
  obj.traverse(o => { if (o.isMesh && o.geometry?.attributes?.position) geoms.push(o.geometry.clone().applyMatrix4(o.matrixWorld)); });
  if (!geoms.length) throw new Error('No meshes found in the file.');
  return soupOf(geoms);
}
let occtP = null;
/**
 * Load the STEP/IGES reader. Called early (when someone reaches for "Open"), so the 3 MB download and the
 * compile overlap with picking a file. The WebAssembly is compiled while it streams in.
 */
export function getOcct(base, v = '') {
  if (!occtP) occtP = new Promise((res, rej) => {
    const s = document.createElement('script'); s.src = base + 'occt-import-js.js' + v;
    s.onload = res; s.onerror = () => rej(new Error('The STEP reader could not be loaded in this view.'));
    document.head.appendChild(s);
  }).then(() => window.occtimportjs({
    instantiateWasm(imports, done) {
      const url = base + 'occt-import-js.wasm' + v;
      WebAssembly.instantiateStreaming(fetch(url), imports)
        .catch(() => fetch(url).then(r => { if (!r.ok) throw new Error('STEP reader missing'); return r.arrayBuffer(); }).then(b => WebAssembly.instantiate(b, imports)))
        .then(r => done(r.instance, r.module));
      return {};
    }
  })).catch(e => { occtP = null; throw e; });
  return occtP;
}
export const isCAD = name => /\.(step|stp|iges|igs)$/i.test(name);

/** Read a user file into buildModel input. */
export async function readFile(f, occtBase, v = '') {
  const ext = f.name.split('.').pop().toLowerCase(), buf = await f.arrayBuffer();
  if (ext === 'stl') { const {STLLoader} = await import('three/addons/loaders/STLLoader.js'); return {soup: soupOf([new STLLoader().parse(buf)]), name: f.name}; }
  if (ext === 'ply') { const {PLYLoader} = await import('three/addons/loaders/PLYLoader.js'); return {soup: soupOf([new PLYLoader().parse(buf)]), name: f.name}; }
  if (ext === 'obj') { const {OBJLoader} = await import('three/addons/loaders/OBJLoader.js'); return {soup: soupFromObject(new OBJLoader().parse(new TextDecoder().decode(buf))), name: f.name}; }
  if (ext === 'glb' || ext === 'gltf') { const {GLTFLoader} = await import('three/addons/loaders/GLTFLoader.js'); return {soup: soupFromObject((await new GLTFLoader().parseAsync(buf, '')).scene), name: f.name}; }
  if (!isCAD(f.name)) throw new Error('Unsupported file type .' + ext);
  const occt = await getOcct(occtBase, v);
  const params = {linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0008, angularDeflection: 0.2};
  const res = ext.startsWith('st') ? occt.ReadStepFile(new Uint8Array(buf), params) : occt.ReadIgesFile(new Uint8Array(buf), params);
  if (!res.success || !res.meshes.length) throw new Error('This CAD file could not be tessellated.');
  let nTri = 0; for (const m of res.meshes) nTri += m.index.array.length / 3;
  const soup = new Float32Array(nTri * 9), normals = new Float32Array(nTri * 9), faceIds = new Int32Array(nTri);
  let t = 0, faceBase = 0;
  for (const m of res.meshes) {
    const p = m.attributes.position.array, nn = m.attributes.normal?.array, ix = m.index.array, tStart = t, n = ix.length / 3;
    for (let i = 0; i < ix.length; i++) for (let k = 0; k < 3; k++) {
      soup[(tStart * 3 + i) * 3 + k] = p[ix[i] * 3 + k];
      normals[(tStart * 3 + i) * 3 + k] = nn ? nn[ix[i] * 3 + k] : 0;
    }
    faceIds.fill(-1, tStart, tStart + n);
    (m.brep_faces || []).forEach((bf, i) => faceIds.fill(faceBase + i, tStart + bf.first, tStart + bf.last + 1));
    faceBase += (m.brep_faces || []).length;
    for (let i = tStart; i < tStart + n; i++) if (faceIds[i] < 0) faceIds[i] = faceBase++;
    t += n;
  }
  const hasN = res.meshes.every(m => m.attributes.normal);
  return {soup, normals: hasN ? normals : null, faceIds, name: f.name, units: 'mm'};
}
