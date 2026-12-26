import assert from 'node:assert/strict';
import test from 'node:test';
import { PerspectiveCamera, Vector3 } from 'three';
import { CameraRig } from '../src/camera/rig.ts';
import { STEP, applyDiff, cfg, configDiff, resetConfig, setValue } from '../src/config.ts';
import { rng } from '../src/core/math.ts';
import { stick } from '../src/input/input.ts';
import { makeIntent } from '../src/player/autopilot.ts';
import { HALF, Player, RADIUS } from '../src/player/player.ts';
import { City, HALF_X, HALF_Z } from '../src/world/city.ts';
import { run } from '../tools/feel.ts';
import { ride } from '../tools/ride.ts';

test('la même graine redonne exactement la même ville', () => {
  const a = new City(), b = new City();
  let n = 0;
  for (let j = 0; j < 48; j++) for (let i = 0; i < 9; i++) {
    assert.deepEqual(a.block(i, j), b.block(i, j));
    n += a.block(i, j).length;
  }
  assert.ok(n > 5000, `${n} volumes`);
});

test('les immeubles restent hors des chaussées', () => {
  const c = new City();
  for (let j = 0; j < 48; j++) for (let i = 0; i < 9; i++) for (const b of c.block(i, j)) {
    if (b.kind !== 'building') continue;
    const x0 = -HALF_X + i * 130 + 16, z0 = -HALF_Z + j * 78 + 10.5;
    assert.ok(b.x0 >= x0 && b.x1 <= x0 + 98 + 1e-6 && b.z0 >= z0 && b.z1 <= z0 + 57 + 1e-6);
    assert.ok(b.x1 - b.x0 > 1 && b.y1 > b.y0 && b.z1 - b.z0 > 1);
  }
});

test('le rayon trouve le même impact qu\'une marche pas à pas', () => {
  const c = new City();
  const r = rng(5);
  let hits = 0;
  for (let k = 0; k < 300; k++) {
    const o = new Vector3((r() - 0.5) * 900, r() * 90, (r() - 0.5) * 3000);
    const d = new Vector3(r() - 0.5, (r() - 0.5) * 0.6, r() - 0.5).normalize();
    const inside = (p: Vector3): boolean => c.collect(p.x, p.z, p.x, p.z, []).some((b) => p.y > b.y0 && p.y < b.y1);
    if (inside(o)) continue;
    let t = 0;
    const p = new Vector3();
    while (t < 80 && !inside(p.copy(o).addScaledVector(d, t))) t += 0.05;
    const h = c.raycast(o.x, o.y, o.z, d.x, d.y, d.z, 80);
    // La marche ne peut rater qu'un coin traversé sur moins d'un pas : le rayon n'est jamais en retard.
    if (t < 80) assert.ok(h && h.t <= t + 1e-6, `t ${t} contre ${h?.t}`);
    if (h) {
      const q = p.copy(o).addScaledVector(d, h.t);
      const b = h.box!;
      const gap = Math.max(b.x0 - q.x, q.x - b.x1, b.y0 - q.y, q.y - b.y1, b.z0 - q.z, q.z - b.z1);
      assert.ok(Math.abs(gap) < 1e-6, `impact à ${gap} m de la surface`);
      hits++;
    }
  }
  assert.ok(hits > 100);
});

test('un pendule sans aide conserve son énergie', () => {
  const c = new City();
  const p = new Player(c);
  Object.assign(cfg.swing, { gravityDown: 1, gravityUp: 1, drag: 0, pump: 0, cruise: 500, maxSpeed: 500 });
  p.mode = 'swing';
  p.anchor.set(-65, 60, 400);
  p.pos.set(-65, 60 - 40 * Math.cos(1), 400 + 40 * Math.sin(1));
  p.vel.set(0, 0, 0);
  p.ropeLen = p.ropeTarget = 40;
  const it = makeIntent();
  it.swing = true;
  p.step(STEP, it);
  const energy = (): number => cfg.swing.gravity * p.pos.y + p.vel.lengthSq() / 2;
  const base = cfg.swing.gravity * 20;
  const e0 = energy() - base;
  let far = 0;
  for (let i = 0; i < 120 * 5; i++) {
    p.step(STEP, it);
    far = Math.max(far, p.pos.distanceTo(p.anchor));
  }
  assert.equal(p.mode, 'swing');
  assert.ok(Math.abs(energy() - base - e0) / e0 < 0.04, `${e0} puis ${energy() - base}`);
  assert.ok(far < 40.15, `câble étiré à ${far}`);
  resetConfig();
});

test('bien lâcher rapporte, garder ou tapoter non', () => {
  const good = run('timed', 90), hold = run('hold', 90), tap = run('early', 90);
  assert.ok(good.avg > hold.avg * 1.25, `${good.avg} contre ${hold.avg}`);
  assert.ok(good.avg > tap.avg * 1.15, `${good.avg} contre ${tap.avg}`);
  assert.ok(good.dist > tap.dist);
  for (const m of [good, hold, tap]) {
    assert.equal(m.inside, 0, 'héros dans un mur');
    assert.equal(m.splash, 0);
    assert.ok(m.ground < 0.05, 'trop de temps au sol');
  }
});

test('tout droit reste tout droit, sans toucher à la caméra', () => {
  for (const timing of ['good', 'hold'] as const) {
    const m = ride({ seconds: 40, fps: 60, timing });
    assert.ok(m.drift < 45, `dérive ${m.drift}`);
    assert.ok(m.endZ < 0, `avance trop peu : z ${m.endZ}`);
  }
});

test('la caméra ne traverse aucun mur et garde le héros à l\'écran', () => {
  for (const seed of [7, 21, 40]) {
    const m = ride({ seconds: 60, fps: 60, timing: 'good', bot: true, seed });
    assert.equal(m.inWall, 0);
    assert.ok(m.hidden / m.frames < 0.002, `héros masqué ${m.hidden}`);
    assert.ok(m.offscreen / m.frames < 0.01, `hors cadre ${m.offscreen}`);
  }
});

test('la caméra suit la même courbe à 30, 60 et 144 images/s', () => {
  const at = (fps: number): Vector3 => {
    const c = new City();
    const rig = new CameraRig(c);
    const cam = new PerspectiveCamera(62, 1.78, 0.1, 100);
    const s = { pos: new Vector3(-65, 300, 0), vel: new Vector3(), mode: 'air' as const, anchor: new Vector3(), turnRate: 0, wallTime: 0, moveX: 0, moveY: 1 };
    rig.snap(s, 0);
    for (let f = 1; f <= fps * 2; f++) {
      const t = f / fps;
      s.vel.set(20 * Math.cos(t), 0, -30);
      s.pos.set(-65 + 20 * Math.sin(t), 300, -30 * t);
      rig.update(1 / fps, s, cam);
    }
    return cam.position.clone().sub(s.pos);
  };
  const ref = at(144);
  assert.ok(at(60).distanceTo(ref) < 0.12, `60 : ${at(60).distanceTo(ref)}`);
  assert.ok(at(30).distanceTo(ref) < 0.3, `30 : ${at(30).distanceTo(ref)}`);
});

test('saut, atterrissage et chute à l\'eau', () => {
  const c = new City();
  const p = new Player(c);
  const it = makeIntent();
  p.pos.set(-65, HALF + 0.01, 400);
  for (let i = 0; i < 30; i++) p.step(STEP, it);
  assert.equal(p.mode, 'ground');
  it.jump = true;
  p.step(STEP, it);
  let top = 0;
  for (let i = 0; i < 240; i++) { p.step(STEP, it); top = Math.max(top, p.pos.y - HALF); }
  assert.ok(top > 4 && top < 9, `saut de ${top} m`);
  assert.equal(p.mode, 'ground');
  p.pos.set(HALF_X + 60, 5, 0);
  p.events.length = 0;
  for (let i = 0; i < 240; i++) p.step(STEP, it);
  assert.ok(p.events.some((e) => e.type === 'splash'));
  assert.ok(c.onLand(p.pos.x, p.pos.z));
});

test('foncer dans une façade à pleine vitesse ne la traverse pas', () => {
  const c = new City();
  const b = c.block(4, 32).find((x) => x.kind === 'building' && x.y0 === 0)!;
  const p = new Player(c);
  const it = makeIntent();
  p.pos.set(b.x0 - 12, 14, (b.z0 + b.z1) / 2);
  p.vel.set(70, 0, 0);
  for (let i = 0; i < 60; i++) {
    p.step(STEP, it);
    assert.ok(p.pos.x <= b.x0 - RADIUS + 0.01);
  }
});

test('réglages : bornes, écarts et valeurs refusées', () => {
  setValue('swing', 'gravity', 9999);
  assert.equal(cfg.swing.gravity, 60);
  setValue('swing', 'gravity', Number.NaN);
  assert.equal(cfg.swing.gravity, 60);
  setValue('colors', 'rope', 'red; }');
  assert.deepEqual(configDiff(), { swing: { gravity: 60 } });
  resetConfig();
  assert.deepEqual(configDiff(), {});
  applyDiff({ camera: { fov: 80, inconnu: 3 }, absent: { x: 1 } });
  assert.deepEqual(configDiff(), { camera: { fov: 80 } });
  resetConfig();
});

test('stick : zone morte et course complète', () => {
  assert.deepEqual(stick(0.1, 0.05, 0.16, 1), [0, 0]);
  const [x] = stick(1, 0, 0.16, 1);
  assert.equal(x, 1);
});
