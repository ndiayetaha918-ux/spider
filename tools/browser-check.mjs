/**
 * Vérification dans un vrai navigateur : npm run build && npm run browser
 * Demande Playwright (npm i -D playwright, ou une installation globale via NODE_PATH).
 * Captures dans .shots/
 */
import { createServer } from 'node:http';
import { mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const ROOT = new URL('../dist/', import.meta.url).pathname;
const SHOTS = new URL('../.shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
const server = createServer((q, r) => {
  let f = join(ROOT, decodeURIComponent(q.url.split('?')[0]));
  if (f.endsWith('/')) f += 'index.html';
  try {
    const d = readFileSync(f);
    r.writeHead(200, { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream' }).end(d);
  } catch {
    r.writeHead(404).end();
  }
});
await new Promise((ok) => server.listen(0, ok));
const URL_ = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});

const errors = [];
let contexts = [];
async function open(query, options = {}) {
  const ctx = await browser.newContext({ viewport: { width: 640, height: 360 }, locale: 'fr-FR', ...options });
  contexts.push(ctx);
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !/ReadPixels/.test(m.text())) errors.push(m.text()); });
  await page.goto(URL_ + query);
  await page.waitForFunction(() => window.__bs?.steps > 5);
  return page;
}
const get = (page, f) => page.evaluate(f);
const until = (page, f, ms = 9000) => page.waitForFunction(f, null, { timeout: ms, polling: 16 });

const checks = {
  async 'clavier et souris'() {
    const p = await open('?test&q=low');
    await p.click('.title .go');
    assert.equal(await get(p, () => document.pointerLockElement?.id), 'view');
    assert.ok(await p.isVisible('.hint.on'), 'aide du premier lancement');
    const yaw = await get(p, () => __bs.rig.yaw);
    await p.mouse.move(320, 180);
    await p.mouse.move(420, 180, { steps: 4 });
    await until(p, `Math.abs(__bs.rig.yaw - ${yaw}) > 0.1`);
    await p.mouse.move(320, 180, { steps: 4 });
    await p.keyboard.down('KeyW');
    await p.waitForTimeout(350);
    assert.ok(await get(p, () => __bs.player.speed > 5), 'course');
    await p.keyboard.press('Space', { delay: 60 });
    await until(p, () => __bs.player.mode === 'air' && __bs.player.airTime > 0.3);
    await p.keyboard.down('ShiftLeft');
    await until(p, () => __bs.player.mode === 'swing');
    await until(p, () => __bs.player.releaseQuality > 0.7 || __bs.player.mode !== 'swing');
    await p.keyboard.up('ShiftLeft');
    await until(p, () => __bs.player.mode === 'air');
    // Clic maintenu : même effet que Maj.
    await p.waitForTimeout(250);
    await p.mouse.down();
    await until(p, () => __bs.player.mode === 'swing');
    await p.mouse.up();
    await until(p, () => __bs.player.mode !== 'swing');
    await p.keyboard.up('KeyW');
  },
  async 'pointeur refusé'() {
    // Cas d'une page intégrée qui interdit de capturer la souris.
    const p = await open('?test&q=low');
    await get(p, () => { document.querySelector('#view').requestPointerLock = () => Promise.reject(new DOMException('sandboxed', 'SecurityError')); });
    await p.click('.title .go');
    await until(p, () => __bs.input.lockRefused);
    assert.equal(await get(p, () => __bs.player.mode !== 'swing' && __bs.ui.screen), 'play');
    const yaw = await get(p, () => __bs.rig.yaw);
    await p.mouse.move(300, 180);
    await p.mouse.move(400, 180, { steps: 3 });
    await until(p, `Math.abs(__bs.rig.yaw - ${yaw}) > 0.1`);
  },
  async 'pause, réglages et sauvegarde'() {
    const p = await open('?test&q=low');
    await p.click('.title .go');
    await p.waitForTimeout(300);
    await p.keyboard.press('KeyP');
    assert.ok(await p.isVisible('.pause'));
    const a = await get(p, () => __bs.steps);
    await p.waitForTimeout(300);
    assert.equal(await get(p, () => __bs.steps), a, 'le jeu doit être figé');
    await p.click('text=Haut');
    assert.equal(await get(p, () => __bs.cityView.viewDistance), 1150);
    await p.check('#fps');
    assert.ok(await p.isVisible('.fps'));
    await p.setViewportSize({ width: 1280, height: 720 });
    await p.screenshot({ path: SHOTS + 'pause.png' });
    await p.click('.pause [data-act=resume]');
    await p.keyboard.press('KeyT');
    assert.ok(await p.isVisible('.panel'));
    assert.ok(!(await p.isVisible('.pause')), 'le panneau ne met pas en pause');
    await p.locator('#p-swing-gravity').fill('40');
    assert.equal(await get(p, () => __bs.cfg.swing.gravity), 40);
    await p.screenshot({ path: SHOTS + 'reglages.png' });
    await p.waitForTimeout(450);
    await p.reload();
    await until(p, () => window.__bs?.steps > 5);
    assert.equal(await get(p, () => __bs.cfg.swing.gravity), 40, 'réglage relu au rechargement');
    assert.equal(await get(p, () => __bs.cityView.viewDistance), 460, 'le paramètre q= garde la priorité');
    await p.click('.title .go');
    await p.keyboard.press('KeyT');
    await p.click('[data-act=reset]');
    assert.equal(await get(p, () => __bs.cfg.swing.gravity), 27);
    await p.keyboard.press('KeyR');
    await p.keyboard.press('KeyM');
    assert.equal(await get(p, () => __bs.sound.muted), true);
  },
  async manette() {
    const p = await open('?test&q=low');
    await get(p, () => {
      const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
      window.pad = pad;
      navigator.getGamepads = () => [pad];
    });
    await p.click('.title .go');
    await get(p, () => { pad.axes[1] = -1; pad.axes[2] = 0.8; });
    const yaw = await get(p, () => __bs.rig.yaw);
    await p.waitForTimeout(250);
    assert.ok((await get(p, () => __bs.rig.yaw)) < yaw - 0.1, 'stick droit');
    assert.ok(await get(p, () => __bs.player.speed > 3), 'stick gauche');
    assert.equal(await get(p, () => __bs.input.device), 'gamepad');
    await get(p, () => { pad.axes[2] = 0; pad.buttons[0].pressed = true; });
    await until(p, () => __bs.player.mode === 'air');
    await get(p, () => { pad.buttons[0].pressed = false; pad.buttons[7].value = 1; });
    await until(p, () => __bs.player.mode === 'swing');
    await get(p, () => { pad.buttons[7].value = 0; pad.buttons[9].pressed = true; });
    await until(p, () => __bs.ui.screen === 'pause');
  },
  async tactile() {
    const p = await open('?test&q=low', { viewport: { width: 740, height: 360 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    await p.screenshot({ path: SHOTS + 'titre-mobile.png' });
    await p.tap('.title .go');
    assert.ok(await p.isVisible('.tb-swing'));
    const cdp = await p.context().newCDPSession(p);
    const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => ({ x, y, id })) });
    // Ce protocole attend la liste des doigts levés, pas celle des doigts restants.
    const lift = (pts) => send('touchEnd', pts);
    const center = async (q) => { const b = await p.locator(q).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const [sx, sy] = await center('.tb-swing');
    const [jx, jy] = await center('.tb-jump');
    await send('touchStart', [[120, 250, 1]]);
    await send('touchMove', [[120, 185, 1]]);
    await p.waitForTimeout(350);
    assert.ok(await get(p, () => __bs.input.moveY > 0.9 && __bs.player.speed > 4), 'manche gauche');
    // Regard au pouce droit, pendant la course.
    const yaw = await get(p, () => __bs.rig.yaw);
    await send('touchStart', [[120, 185, 1], [430, 150, 2]]);
    await send('touchMove', [[120, 185, 1], [480, 150, 2]]);
    await send('touchMove', [[120, 185, 1], [430, 150, 2]]);
    await send('touchMove', [[120, 185, 1], [470, 150, 2]]);
    await until(p, `Math.abs(__bs.rig.yaw - ${yaw}) > 0.05`);
    await lift([[470, 150, 2]]);
    await send('touchStart', [[120, 185, 1], [jx, jy, 3]]);
    await until(p, () => __bs.player.mode === 'air');
    await lift([[jx, jy, 3]]);
    await p.waitForTimeout(250);
    await send('touchStart', [[120, 185, 1], [sx, sy, 4]]);
    await until(p, () => __bs.player.mode === 'swing');
    await p.waitForTimeout(350);
    await p.screenshot({ path: SHOTS + 'jeu-mobile.png' });
    await lift([[sx, sy, 4]]);
    await until(p, () => __bs.player.mode !== 'swing' && !__bs.input.swing);
    await lift([]);
    await until(p, () => __bs.input.moveY === 0);
  },
  async 'portrait et titre'() {
    const p = await open('?test&q=low', { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    await p.screenshot({ path: SHOTS + 'titre-portrait.png' });
    const go = await p.locator('.title .go').boundingBox();
    assert.ok(go.y + go.height <= 780, 'bouton Jouer visible sans défiler');
    assert.ok(await get(p, () => document.documentElement.scrollWidth <= innerWidth));
    const d = await open('?test&q=medium', { viewport: { width: 1280, height: 720 } });
    await d.waitForTimeout(2500);
    await d.screenshot({ path: SHOTS + 'titre.png' });
    const g = await d.locator('.title .go').boundingBox();
    assert.ok(g.y + g.height <= 720, 'bouton Jouer visible sans défiler');
  },
  async 'son synthétisé'() {
    const p = await open('?test&q=low');
    const r = await get(p, async () => {
      const ctx = new OfflineAudioContext(2, 44100 * 2, 44100);
      const s = new __bs.Sound();
      s.build(ctx);
      s.update(45, 0.5, true);
      s.attach(); s.release(1); s.land(30); s.jump(); s.miss();
      const d = (await ctx.startRendering()).getChannelData(0);
      let peak = 0, sum = 0, bad = 0;
      for (const x of d) { if (!Number.isFinite(x)) bad++; peak = Math.max(peak, Math.abs(x)); sum += x * x; }
      return { peak, rms: Math.sqrt(sum / d.length), bad };
    });
    console.log('   son', JSON.stringify(r));
    assert.equal(r.bad, 0);
    assert.ok(r.rms > 0.01 && r.peak <= 1.05, 'ni silence ni saturation');
  },
};

const only = process.argv[2];
let failed = 0;
for (const [name, fn] of Object.entries(checks)) {
  if (only && !name.includes(only)) continue;
  const t = Date.now();
  contexts = [];
  try {
    await fn();
    console.log(`ok   ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`KO   ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 6).join('\n     ')}\n     ${/browser-check.mjs:\d+/.exec(e.stack?.split('\n').find((l) => l.includes('checks.') || l.includes('tactile')) ?? '')?.[0] ?? ''}`);
  }
  // Chaque page rend la ville au processeur : on ferme avant de passer à la suite.
  await Promise.all(contexts.map((c) => c.close()));
}
if (errors.length) { failed++; console.log('Erreurs de console :\n' + [...new Set(errors)].join('\n')); }
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
