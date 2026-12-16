// Browser smoke test: loads the app from a local server with all outside network access blocked,
// then exercises each feature and saves screenshots to tools/out/.
// Usage:  python3 -m http.server 8124  (in the repo root, in another terminal)
//         CHROME=/path/to/chrome node tools/smoke-test.mjs [step-file]
import puppeteer from 'puppeteer-core';
import fs from 'fs';

const BASE = process.env.BASE || 'http://localhost:8124/';
const out = new URL('./out/', import.meta.url).pathname; fs.mkdirSync(out, {recursive: true});
const browser = await puppeteer.launch({executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
const page = await browser.newPage();
await page.setViewport({width: 1400, height: 950});
const errors = [], external = [];
page.on('pageerror', e => errors.push(e.message));
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
await page.setRequestInterception(true);
page.on('request', r => { if (r.url().startsWith(BASE) || r.url().startsWith('data:') || r.url().startsWith('blob:')) r.continue(); else { external.push(r.url()); r.abort(); } });

const status = () => page.$eval('#status', e => e.textContent);
const done = async () => { await new Promise(r => setTimeout(r, 250)); await page.waitForFunction(() => /line segments|Could not/.test(document.getElementById('status').textContent), {timeout: 300000}); return status(); };
const set = (k, v) => page.evaluate((k, v) => window.__ortho.set(k, v), k, v);
const shot = (name, full) => page.screenshot({path: out + name + '.png', ...(full ? {} : {clip: {x: 0, y: 0, width: 1070, height: 950}})});
const log = (...a) => console.log(...a);

await page.goto(BASE, {waitUntil: 'load'});
log('default (tumbling wave):', await done(), '| engine:', await page.evaluate(() => window.__ortho.engine.mode)); await shot('01-tumble-wave');
await set('tumble', 90); log('tumble range 90°:', await done()); await shot('01b-tumble-90');
await set('tumble', 180); await set('style', 'mono'); await set('mode', 'unique'); log('unique, mono pens:', await done()); await shot('02-unique-mono');
await set('arrange', 'elevation'); log('unique by elevation:', await done());
await set('arrange', 'smooth'); await set('style', 'reference');
await set('mode', 'eng'); log('engineering sheet:', await done()); await shot('03-eng-third');
await set('angle', 'first'); log('engineering first angle:', await done()); await shot('04-eng-first');
await set('sample', 'bracket'); await page.evaluate(() => { const s = document.getElementById('sample'); s.value = 'bracket'; s.dispatchEvent(new Event('change')); });
log('bracket sheet:', await done()); await shot('05-eng-bracket');
await set('mode', 'cube'); await set('proj', 'cabinet'); log('cube + cabinet oblique:', await done()); await shot('06-cabinet');
await set('proj', 'persp'); log('cube + perspective:', await done()); await shot('07-persp');
await set('proj', 'ortho'); await set('hatch', 'cross'); log('cube + cross-hatching:', await done()); await shot('08-hatch');
await set('hatch', 'off'); await set('vis', 'fast'); log('cube fast visibility:', await done());
await set('vis', 'exact');
await page.evaluate(() => { const s = document.getElementById('sample'); s.value = 'knot'; s.dispatchEvent(new Event('change')); });
await set('mode', 'unique'); await set('rows', 4); await set('cols', 6); log('knot 4x6 (smooth contours):', await done()); await shot('09-knot');

// curation: swap, inspector rotate + apply, remove, undo
await page.evaluate(() => window.__ortho.swapCells(0, 5));
log('after swap: mode =', await page.evaluate(() => window.__ortho.S.mode));
await page.evaluate(() => window.__ortho.openInspector(2));
const box = await (await page.$('#inspCanvas')).boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 40, {steps: 8}); await page.mouse.up();
await new Promise(r => setTimeout(r, 800)); await shot('10-inspector', true);
log('inspector label:', await page.$eval('#inspLabel', e => e.textContent));
await page.click('#inspApply'); await new Promise(r => setTimeout(r, 500));
await page.evaluate(() => window.__ortho.openInspector(3)); await page.click('#inspRemove'); await new Promise(r => setTimeout(r, 300));
log('cells after remove:', await page.evaluate(() => window.__ortho.cells.filter(Boolean).length));
await shot('11-custom');
await page.evaluate(() => window.__ortho.undo()); log('after undo:', await done(), '| cells:', await page.evaluate(() => window.__ortho.cells.filter(Boolean).length));

// plotter SVG
await set('hidden', 'dotted'); await set('bake', false);
const svg = await page.evaluate(() => window.__ortho.svgNow());
fs.writeFileSync(out + 'plot.svg', svg);
log('svg:', (svg.length / 1024).toFixed(0) + ' KB |', await page.$eval('#exportNote', e => e.textContent));

const layers = [...svg.matchAll(/inkscape:label="([^"]+)"[^>]*stroke="([^"]+)"/g)].map(m => m[1] + ' ' + m[2]);
log('svg layers:', layers.join(' | '));

// STEP file with real CAD edges
const step = process.argv[2];
if (step) {
  await page.evaluate(() => window.__ortho.set('mode', 'eng'));
  await (await page.$('#file')).uploadFile(step);
  await page.waitForFunction(() => /\.(stp|step)/i.test(document.getElementById('info').textContent) || document.getElementById('info').classList.contains('err'), {timeout: 300000});
  log('STEP sheet:', await done(), '|', await page.$eval('#info', e => e.textContent)); await shot('12-step-eng');
  await set('mode', 'unique'); await set('rows', 6); await set('cols', 8); log('STEP unique:', await done()); await shot('13-step-unique');
}
// single-threaded fallback: ?dev loads the unbundled sources, where workers can't start
await page.goto(BASE + '?dev', {waitUntil: 'load'});
log('dev / fallback:', await done(), '| engine:', await page.evaluate(() => window.__ortho.engine.mode));
log('external requests:', external.length ? external : 'none');
log('errors:', errors.length ? errors : 'none');
await browser.close();
