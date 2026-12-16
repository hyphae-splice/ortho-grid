// Background worker: draws views off the main thread with its own WebGL context (OffscreenCanvas).
import * as THREE from 'three';
import {HLR} from './hlr.js';
import {hydrate, ensureBVH} from './model.js';

let hlr = null, model = null;
const reply = (id, data, transfer) => self.postMessage({id, ...data}, transfer || []);

self.onmessage = async e => {
  const d = e.data;
  try {
    if (d.type === 'hello') {
      hlr = new HLR(new OffscreenCanvas(1, 1));
      reply(d.id, {ok: hlr.ok});
    } else if (d.type === 'model') {
      model = hydrate(d.model); hlr.setModel(model); reply(d.id, {ok: true});
    } else if (d.type === 'classes') {
      model.cls = d.cls; model.cornerN = d.cornerN; reply(d.id, {ok: true});
    } else if (d.type === 'exact') {
      await ensureBVH(model); reply(d.id, {ok: true});
    } else if (d.type === 'extract') {
      const views = d.views.map(v => ({...v, m: new THREE.Matrix4().fromArray(v.m)}));
      const results = hlr.extractBatch(views, d.opts), transfer = [];
      for (const r of results) transfer.push(r.vis.buffer, r.hid.buffer, r.hatch.buffer);
      reply(d.id, {ok: true, results}, transfer);
    }
  } catch (err) {
    reply(d.id, {ok: false, err: String(err?.message || err)});
  }
};
