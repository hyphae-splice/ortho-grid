// Build: bundle and minify src/ into dist/ with code splitting, then wire index.html and sw.js to it.
//   npm install && npm run build
// The app entry and the worker share chunks (three.js loads once); file readers and the ray-tracing
// library become separate chunks that load only when needed. index.html gets modulepreload hints for
// everything the first view needs, so the browser fetches it all in one round trip.
import * as esbuild from 'esbuild';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const r = p => path.join(root, p);

// build id: hash of every source and vendored file, used to bust caches
const files = [];
const walk = d => { for (const f of fs.readdirSync(r(d), {withFileTypes: true})) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else files.push(p); } };
walk('src'); walk('vendor');
const hash = crypto.createHash('sha256');
for (const f of files.sort()) hash.update(f).update(fs.readFileSync(r(f)));
const BUILD = hash.digest('hex').slice(0, 10);

fs.rmSync(r('dist'), {recursive: true, force: true});
const result = await esbuild.build({
  entryPoints: {app: r('src/app.js'), worker: r('src/worker.js')},
  bundle: true, splitting: true, format: 'esm', minify: process.env.MINIFY !== '0', target: 'es2020',
  outdir: r('dist'), chunkNames: 'chunks/[name]-[hash]', metafile: true, legalComments: 'none',
  alias: {
    'three': r('vendor/three/three.module.min.js'),
    'three-mesh-bvh': r('vendor/three-mesh-bvh/index.module.js'),
    'three/addons': r('vendor/three/addons')
  },
  define: {__BUILD__: JSON.stringify(BUILD)},
  logLevel: 'warning'
});

// everything app.js pulls in statically (not dynamic imports) is preloaded
const outputs = result.metafile.outputs, rel = p => path.relative(root, path.resolve(root, p)).split(path.sep).join('/');
const appOut = Object.keys(outputs).find(k => outputs[k].entryPoint && outputs[k].entryPoint.endsWith('src/app.js'));
const seen = new Set(), order = [];
const visit = k => { if (seen.has(k)) return; seen.add(k); order.push(k); for (const im of outputs[k].imports) if (im.kind === 'import-statement') visit(im.path); };
visit(appOut);
const tag = f => f + (f.endsWith('dist/app.js') ? '?v=' + BUILD : '');
const preload = ['<!-- preload:start -->', ...order.map(k => '<link rel="modulepreload" href="' + tag(rel(k)) + '">'), '<!-- preload:end -->'].join('\n');
const block = ['<!-- build:start -->',
  '<script>',
  '/* ?dev loads the unbundled sources (no background workers: they can\'t use the import map) */',
  'document.write(\'<script type="module" src="\' + (/[?&]dev\\b/.test(location.search) ? \'src/app.js\' : \'' + tag(rel(appOut)) + '\') + \'"><\\/script>\');',
  '</script>',
  '<!-- build:end -->'].join('\n');
let html = fs.readFileSync(r('index.html'), 'utf8');
html = html.replace(/<!-- preload:start -->[\s\S]*?<!-- preload:end -->/, preload);
html = html.replace(/<!-- build:start -->[\s\S]*?<!-- build:end -->/, block);
fs.writeFileSync(r('index.html'), html);

let sw = fs.readFileSync(r('sw.js'), 'utf8');
sw = sw.replace(/const VERSION = '[^']*';/, "const VERSION = '" + BUILD + "';");
fs.writeFileSync(r('sw.js'), sw);

const size = k => outputs[k].bytes;
console.log('build ' + BUILD);
for (const k of Object.keys(outputs).filter(k => !k.endsWith('.map'))) console.log('  ' + rel(k).padEnd(40) + (size(k) / 1024).toFixed(0).padStart(6) + ' KB' + (seen.has(k) ? '  (preloaded)' : ''));
