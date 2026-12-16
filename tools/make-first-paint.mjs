// Regenerate assets/first-paint.webp: the image shown on a first visit while the app loads.
// Run after changing the default settings:  npm run serve & CHROME=/path/to/chrome node tools/make-first-paint.mjs
// Needs Python's Pillow for the final resize/encode (pip install pillow).
import puppeteer from 'puppeteer-core';
import fs from 'fs';
import {execFileSync} from 'child_process';

const BASE = process.env.BASE || 'http://localhost:8000/';
const out = new URL('../assets/first-paint.webp', import.meta.url).pathname;
const browser = await puppeteer.launch({executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader']});
const page = await browser.newPage();
await page.setViewport({width: 1440, height: 900, deviceScaleFactor: 2});
await page.goto(BASE);
await page.waitForFunction(() => /line segments/.test(document.getElementById('status').textContent), {timeout: 300000});
const url = await page.evaluate(() => document.getElementById('sheet').toDataURL('image/png'));
await browser.close();
fs.writeFileSync('/tmp/first-paint.png', Buffer.from(url.split(',')[1], 'base64'));
// 1x, quality 55: about 80 KB, small enough not to hold up the app's own download
execFileSync('python3', ['-c', `from PIL import Image
im = Image.open('/tmp/first-paint.png').convert('RGB'); im = im.resize((im.width // 2, im.height // 2), Image.LANCZOS)
im.save('${out}', 'WEBP', quality=55, method=6)`]);
console.log('wrote', out, (fs.statSync(out).size / 1024).toFixed(0) + ' KB');
