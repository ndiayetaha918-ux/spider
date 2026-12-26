import assert from 'node:assert/strict';
import test from 'node:test';
import { FrameMeter } from '../src/quality.ts';

const run = (m: FrameMeter, seconds: number, ms: (scale: number) => number): void => {
  for (let t = 0; t < seconds * 1000; ) { const d = ms(m.scale); m.tick(d, true); t += d; }
};

test('résolution adaptative : baisse si la carte graphique peine', () => {
  const m = new FrameMeter();
  run(m, 20, (s) => 8 + 16 * s * s);
  assert.ok(m.scale < 0.9 && m.fps > 50, `échelle ${m.scale}, ${m.fps} i/s`);
});

test('résolution adaptative : ne sacrifie pas la netteté sur un écran bridé à 30 Hz', () => {
  const m = new FrameMeter();
  run(m, 40, () => 33.3);
  assert.ok(m.scale > 0.95, `échelle ${m.scale}`);
});

test('résolution adaptative : pleine résolution à 60 images/s', () => {
  const m = new FrameMeter();
  run(m, 20, () => 16.7);
  assert.equal(m.scale, 1);
});
