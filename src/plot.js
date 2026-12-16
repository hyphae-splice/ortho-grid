// Pen-plotter path tools: join loose segments into polylines, order them to cut pen-up travel,
// and turn dash patterns into real strokes.

/** Join segments (flat array x0,y0,x1,y1 ...) into polylines (arrays of x,y,...). */
export function joinSegments(segs, tol = 1e-3) {
  const n = segs.length / 4, used = new Uint8Array(n), ends = new Map();
  const key = (x, y) => Math.round(x / tol) + ',' + Math.round(y / tol);
  for (let i = 0; i < n; i++) {
    for (const e of [0, 1]) {
      const k = key(segs[i * 4 + e * 2], segs[i * 4 + e * 2 + 1]);
      let l = ends.get(k); if (!l) ends.set(k, l = []); l.push(i * 2 + e);
    }
  }
  const take = (x, y) => {
    const l = ends.get(key(x, y)); if (!l) return -1;
    for (let j = 0; j < l.length; j++) { const se = l[j], s = se >> 1; if (!used[s]) return se; }
    return -1;
  };
  const out = [];
  for (let i = 0; i < n; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const fwd = [segs[i * 4], segs[i * 4 + 1], segs[i * 4 + 2], segs[i * 4 + 3]];
    // extend forward from the end, then backward from the start
    for (let dir = 0; dir < 2; dir++) {
      const pts = dir === 0 ? fwd : [];
      let x = dir === 0 ? fwd[fwd.length - 2] : fwd[0], y = dir === 0 ? fwd[fwd.length - 1] : fwd[1];
      for (;;) {
        const se = take(x, y); if (se < 0) break;
        const s = se >> 1, e = se & 1; used[s] = 1;
        x = segs[s * 4 + (1 - e) * 2]; y = segs[s * 4 + (1 - e) * 2 + 1];
        pts.push(x, y);
      }
      if (dir === 1 && pts.length) {
        const back = []; for (let k = pts.length - 2; k >= 0; k -= 2) back.push(pts[k], pts[k + 1]);
        fwd.unshift(...back);
      }
    }
    out.push(simplify(fwd));
  }
  return out;
}

/** drop points that sit on a straight run */
function simplify(p) {
  if (p.length <= 4) return p;
  const out = [p[0], p[1]];
  for (let i = 2; i < p.length - 2; i += 2) {
    const ax = out[out.length - 2], ay = out[out.length - 1], bx = p[i], by = p[i + 1], cx = p[i + 2], cy = p[i + 3];
    const cr = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax), l = Math.hypot(cx - ax, cy - ay) || 1;
    if (Math.abs(cr) / l > 1e-4 * l + 1e-6) out.push(bx, by);
  }
  out.push(p[p.length - 2], p[p.length - 1]);
  return out;
}

/** Pen-up travel of a path sequence starting at (x, y). */
export function travel(paths, x = 0, y = 0) {
  let d = 0;
  for (const p of paths) { d += Math.hypot(p[0] - x, p[1] - y); x = p[p.length - 2]; y = p[p.length - 1]; }
  return d;
}

/** Greedy nearest-neighbour ordering, reversing paths where that is shorter. */
export function orderPaths(paths, x = 0, y = 0) {
  const n = paths.length; if (n < 2) return paths.slice();
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of paths) for (const i of [0, p.length - 2]) { x0 = Math.min(x0, p[i]); x1 = Math.max(x1, p[i]); y0 = Math.min(y0, p[i + 1]); y1 = Math.max(y1, p[i + 1]); }
  const gs = Math.max((x1 - x0), (y1 - y0), 1e-6) / Math.max(1, Math.sqrt(n)), gw = Math.ceil((x1 - x0) / gs) + 1, gh = Math.ceil((y1 - y0) / gs) + 1;
  const grid = new Map(), cellOf = (px, py) => [Math.floor((px - x0) / gs), Math.floor((py - y0) / gs)];
  paths.forEach((p, i) => { for (const e of [0, 1]) { const [cx, cy] = cellOf(p[e ? p.length - 2 : 0], p[e ? p.length - 1 : 1]), k = cy * gw + cx; let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(i * 2 + e); } });
  const used = new Uint8Array(n), out = [];
  for (let c = 0; c < n; c++) {
    const [qx, qy] = cellOf(x, y); let best = -1, bd = Infinity;
    for (let ring = 0; ring < Math.max(gw, gh) + 2; ring++) {
      for (let gy = qy - ring; gy <= qy + ring; gy++) for (let gx = qx - ring; gx <= qx + ring; gx++) {
        if (Math.max(Math.abs(gx - qx), Math.abs(gy - qy)) !== ring || gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue;
        const l = grid.get(gy * gw + gx); if (!l) continue;
        for (const pe of l) {
          const i = pe >> 1; if (used[i]) continue;
          const p = paths[i], j = pe & 1 ? p.length - 2 : 0, d = Math.hypot(p[j] - x, p[j + 1] - y);
          if (d < bd) { bd = d; best = pe; }
        }
      }
      if (best >= 0 && bd <= ring * gs) break;
    }
    const i = best >> 1; used[i] = 1;
    let p = paths[i];
    if (best & 1) { const r = []; for (let k = p.length - 2; k >= 0; k -= 2) r.push(p[k], p[k + 1]); p = r; }
    out.push(p); x = p[p.length - 2]; y = p[p.length - 1];
  }
  return out;
}

/** Cut polylines into real dashes: pattern [on, off]. A tiny "on" makes dots. */
export function bakeDashes(paths, on, off) {
  const out = [];
  for (const p of paths) {
    let phase = 0, drawing = true, cur = [p[0], p[1]];
    for (let i = 0; i < p.length - 2; i += 2) {
      let ax = p[i], ay = p[i + 1]; const bx = p[i + 2], by = p[i + 3];
      let len = Math.hypot(bx - ax, by - ay);
      while (len > 0) {
        const need = (drawing ? on : off) - phase;
        if (need > len) { phase += len; if (drawing) cur.push(bx, by); break; }
        const t = need / len, mx = ax + (bx - ax) * t, my = ay + (by - ay) * t;
        if (drawing) { cur.push(mx, my); out.push(cur); } else cur = [mx, my];
        drawing = !drawing; phase = 0; len -= need; ax = mx; ay = my;
      }
    }
    if (drawing && cur.length >= 4) out.push(cur);
  }
  return out;
}

export const pathD = (paths, f) => paths.map(p => { let d = 'M' + f(p[0]) + ' ' + f(p[1]); for (let i = 2; i < p.length; i += 2) d += 'L' + f(p[i]) + ' ' + f(p[i + 1]); return d; }).join('');
