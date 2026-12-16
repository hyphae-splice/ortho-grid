// Runs view extraction on a pool of background workers, or on the main thread when workers
// (module workers with OffscreenCanvas WebGL2) aren't available.
import {HLR} from './hlr.js';
import {serialize, ensureBVH} from './model.js';

/* global __BUILD__ */
const BUILD = typeof __BUILD__ !== 'undefined' ? __BUILD__ : '';
const pack = v => ({m: Array.from(v.m.elements), proj: v.proj, cx: v.cx, cy: v.cy, h: v.h});

export class Engine {
  constructor() {
    this.pool = []; this.local = null; this.msg = 0; this.model = null; this.exactFor = null;
    this.started = this.start();
  }
  async start() {
    const n = Math.max(1, Math.min(4, navigator.hardwareConcurrency || 2));
    try {
      const spawned = await Promise.allSettled(Array.from({length: n}, () => this.spawn()));
      this.pool = spawned.filter(s => s.status === 'fulfilled').map(s => s.value);
    } catch (e) { this.pool = []; }
    this.mode = this.pool.length ? 'workers' : 'main';
    return this.mode;
  }
  spawn() {
    return new Promise((resolve, reject) => {
      let w;
      try { w = new Worker(new URL('./worker.js' + (BUILD ? '?v=' + BUILD : ''), import.meta.url), {type: 'module'}); }
      catch (e) { reject(e); return; }
      const slot = {w, busy: false, waiting: new Map()};
      const timer = setTimeout(() => { w.terminate(); reject(new Error('worker timeout')); }, 10000);
      w.onmessage = e => { const f = slot.waiting.get(e.data.id); if (f) { slot.waiting.delete(e.data.id); f(e.data); } };
      w.onerror = e => { clearTimeout(timer); w.terminate(); reject(e); };
      this.call(slot, {type: 'hello'}).then(r => { clearTimeout(timer); if (r.ok) resolve(slot); else { w.terminate(); reject(new Error(r.err || 'no WebGL in worker')); } });
    });
  }
  call(slot, msg, transfer) {
    const id = ++this.msg;
    return new Promise(res => { slot.waiting.set(id, res); slot.w.postMessage({...msg, id}, transfer || []); });
  }
  localHLR() {
    if (!this.local) { this.local = new HLR(); if (this.model) this.local.setModel(this.model); }
    return this.local;
  }
  /** Send a new model to every worker. */
  async setModel(model) {
    await this.started;
    this.model = model; this.exactFor = null;
    if (this.local) this.local.setModel(model);
    const data = serialize(model);
    await Promise.all(this.pool.map(s => this.call(s, {type: 'model', model: data})));
  }
  /** Edge classes changed (feature angle, tangent edges). */
  async setClasses(model) {
    await this.started;
    await Promise.all(this.pool.map(s => this.call(s, {type: 'classes', cls: model.cls, cornerN: model.cornerN})));
  }
  /** Load the ray-tracing library and build its structure, wherever views are drawn. */
  async ensureExact(model) {
    await this.started;
    if (this.exactFor === model) return;
    await Promise.all([ensureBVH(model), ...this.pool.map(s => this.call(s, {type: 'exact'}))]);
    if (this.model === model) this.exactFor = model;
  }
  exactReady(model) { return this.exactFor === model; }

  /**
   * Extract views; onResult(index, result) fires as each finishes, in any order.
   * Stops handing out work once isCancelled() returns true. Resolves when nothing is in flight.
   */
  async run(views, opts, onResult, isCancelled = () => false) {
    await this.started;
    if (!this.pool.length) return this.runLocal(views, opts, onResult, isCancelled);
    const B = Math.max(2, Math.min(24, Math.ceil(views.length / (this.pool.length * 3))));
    return new Promise(resolve => {
      (this.jobs ||= []).push({views, opts, onResult, isCancelled, B, next: 0, active: 0, resolve});
      this.pump();
    });
  }
  /**
   * One queue for every caller (the grid, a newer grid that replaced it, the inspector): whenever a worker
   * is free it takes the next batch from the oldest job that still has work, and finished jobs resolve.
   */
  pump() {
    const jobs = this.jobs || [];
    for (const s of this.pool) {
      if (s.busy) continue;
      const job = jobs.find(j => !j.isCancelled() && j.next < j.views.length);
      if (!job) break;
      const idx = []; while (idx.length < job.B && job.next < job.views.length) idx.push(job.next++);
      s.busy = true; job.active++;
      this.call(s, {type: 'extract', opts: job.opts, views: idx.map(i => pack(job.views[i]))}).then(r => {
        s.busy = false; job.active--;
        if (r.ok && !job.isCancelled()) r.results.forEach((res, k) => job.onResult(idx[k], res));
        else if (!r.ok) console.error('worker:', r.err);
        this.pump();
      });
    }
    this.jobs = jobs.filter(j => {
      if (!j.active && (j.next >= j.views.length || j.isCancelled())) { j.resolve(); return false; }
      return true;
    });
  }
  /** main-thread fallback: small batches between animation frames so the page stays responsive */
  runLocal(views, opts, onResult, isCancelled) {
    const h = this.localHLR();
    return new Promise(resolve => {
      let i = 0;
      const step = () => {
        if (isCancelled() || i >= views.length) { resolve(); return; }
        const until = performance.now() + 30;
        while (i < views.length && performance.now() < until && !isCancelled()) {
          const part = views.slice(i, i + 6), res = h.extractBatch(part, opts);
          res.forEach((r, k) => onResult(i + k, r)); i += part.length;
        }
        requestAnimationFrame(step);
      };
      step();
    });
  }
  /** one view, for the inspector and for edits */
  async extractOne(view, opts) {
    let out = null;
    await this.run([view], opts, (i, r) => { out = r; });
    return out;
  }
}
