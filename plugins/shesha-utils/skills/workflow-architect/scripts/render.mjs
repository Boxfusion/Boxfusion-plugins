#!/usr/bin/env node
// Render a workflow schema with bpmn-js 15.2.2 (the designer's version) + Shesha moddle in headless Chromium,
// and round-trip it (import → saveXML) to prove the designer can open it without losing Shesha settings.
// Usage: node render.mjs <workflow.bpmn | config-item.json> [--png out.png] [--svg out.svg]
// Needs a Chromium for playwright-core: `npx playwright-core install chromium` once if none is installed.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from 'playwright-core';
import { readSchema, sheshaModdle } from './lib/model.mjs';

const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--') && !/\.(png|svg)$/i.test(a));
const opt = n => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
if (!file) { console.error('usage: node render.mjs <file.bpmn|file.json> [--png out.png] [--svg out.svg]'); process.exit(2); }

const xml = readSchema(file);
const dist = require.resolve('bpmn-js/dist/bpmn-viewer.production.min.js');
const css = ['diagram-js.css', 'bpmn-js.css'].map(f => readFileSync(require.resolve(`bpmn-js/dist/assets/${f}`), 'utf8')).join('\n');

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 2400, height: 1400 }, deviceScaleFactor: 1 });
  await page.setContent(`<!doctype html><html><head><style>${css} html,body,#c{margin:0;height:100%;background:#fff}</style></head><body><div id="c"></div></body></html>`);
  await page.addScriptTag({ path: dist });
  const res = await page.evaluate(async ({ xml, moddle }) => {
    const viewer = new window.BpmnJS({ container: '#c', moddleExtensions: { Shesha: moddle } });
    try {
      const { warnings } = await viewer.importXML(xml);
      const canvas = viewer.get('canvas'); canvas.zoom('fit-viewport', 'auto');
      const { svg } = await viewer.saveSVG();
      const { xml: out } = await viewer.saveXML({ format: true });
      return { ok: true, warnings: warnings.map(w => w.message), svg, out };
    } catch (e) { return { ok: false, error: e.message, warnings: (e.warnings || []).map(w => w.message) }; }
  }, { xml, moddle: sheshaModdle });

  if (!res.ok) { console.log(`FAIL R1 bpmn-js import failed: ${res.error}`); process.exit(1); }
  const count = (s, re) => (s.match(re) || []).length;
  const tagsIn = count(xml, /<Shesha:[A-Za-z]+/g), tagsOut = count(res.out, /<Shesha:[A-Za-z]+/g);
  const attrsIn = count(xml, /<Shesha:[^>]*>/g) && [...xml.matchAll(/<Shesha:[^>]*>/g)].reduce((a, m) => a + count(m[0], /\s[A-Za-z]+="/g), 0);
  const attrsOut = [...res.out.matchAll(/<Shesha:[^>]*>/g)].reduce((a, m) => a + count(m[0], /\s[A-Za-z]+="/g), 0);
  console.log(res.warnings.length ? `FAIL R1 bpmn-js import warnings: ${res.warnings.slice(0, 5).join(' | ')}` : 'PASS R1 bpmn-js 15.2.2 imports the schema with no warnings');
  console.log(tagsIn === tagsOut && attrsOut >= attrsIn ? `PASS R2 round-trip keeps all Shesha settings (${tagsIn} elements, ${attrsIn} attributes)` : `FAIL R2 round-trip changed Shesha settings: elements ${tagsIn}→${tagsOut}, attributes ${attrsIn}→${attrsOut}`);
  const svgOut = opt('--svg'); if (svgOut) writeFileSync(svgOut, res.svg);
  const pngOut = opt('--png');
  if (pngOut) {
    // screenshot only the diagram bounds at 1:1 scale for an honest readability check
    await page.evaluate(() => { const v = document.querySelector('#c'); v.innerHTML = ''; });
    const box = await page.evaluate(svg => { document.body.innerHTML = svg; const s = document.querySelector('svg'); const b = s.getBBox ? s.viewBox.baseVal : null; return { w: b?.width || 1600, h: b?.height || 900 }; }, res.svg);
    await page.setViewportSize({ width: Math.ceil(Math.min(box.w + 20, 6000)), height: Math.ceil(Math.min(box.h + 20, 4000)) });
    await page.screenshot({ path: pngOut, fullPage: true });
  }
  if (res.warnings.length || tagsIn !== tagsOut) process.exit(1);
} finally { await browser.close(); }
