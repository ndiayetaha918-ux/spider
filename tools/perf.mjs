/**
 * Charge de rendu pendant un trajet du pilote automatique : npm run build && npm run perf
 * Les images/s dépendent de la machine ; les appels de dessin, les triangles et le temps processeur
 * par image se comparent d'une version à l'autre.
 */
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../dist/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((q, r) => {
  let f = join(ROOT, q.url.split('?')[0]);
  if (f.endsWith('/')) f += 'index.html';
  try { const d = readFileSync(f); r.writeHead(200, { 'content-type': TYPES[extname(f)] }).end(d); } catch { r.writeHead(404).end(); }
});
await new Promise((ok) => server.listen(0, ok));
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const rows = [];
for (const q of ['low', 'medium', 'high']) {
  const p = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await p.goto(`http://localhost:${server.address().port}/?test&bot&q=${q}`);
  await p.waitForFunction(() => window.__bs?.steps > 5);
  rows.push({ qualite: q, ...(await p.evaluate(async () => {
    __bs.ui.prefs.adaptive = false;
    const end = performance.now() + 11000;
    let calls = 0, tri = 0, n = 0, maxC = 0, maxT = 0, long = 0, cpu = [];
    let last = __bs.steps;
    while (performance.now() < end) {
      await new Promise(requestAnimationFrame);
      const r = __bs.renderer.info.render;
      calls += r.calls; tri += r.triangles; n++;
      maxC = Math.max(maxC, r.calls); maxT = Math.max(maxT, r.triangles);
      cpu.push(__bs.cpu);
    }
    cpu.sort((a, b) => a - b);
    return { images: n, appels: Math.round(calls / n), appels_max: maxC, k_triangles: Math.round(tri / n / 1000), k_tri_max: Math.round(maxT / 1000),
      ms_calcul: +cpu[cpu.length >> 1].toFixed(2), ips_logiciel: +(n / 11).toFixed(1), geometries: __bs.renderer.info.memory.geometries, pas_physique: __bs.steps - last };
  })) });
  await p.close();
}
console.table(rows);
await browser.close();
server.close();
