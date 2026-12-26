/** Banc de mesure du balancement, sans navigateur : node tools/feel.ts */
import { STEP } from '../src/config.ts';
import { City } from '../src/world/city.ts';
import { Player } from '../src/player/player.ts';
import { Autopilot, type Policy } from '../src/player/autopilot.ts';

export function run(policy: Policy, seconds: number, seed = 7, trace = false) {
  const city = new City();
  const p = new Player(city);
  const bot = new Autopilot(seed);
  bot.policy = policy;
  bot.reset(p);
  const m = { policy, seconds, avg: 0, max: 0, swings: 0, ground: 0, swing: 0, air: 0, bumps: 0, hard: 0, avgSwing: 0,
    y: 0, ymax: 0, q: 0, manual: 0, auto: 0, misses: 0, splash: 0, inside: 0, dist: 0 };
  let last = p.vel.clone();
  let durs = 0, t0 = 0;
  const steps = Math.round(seconds / STEP);
  for (let i = 0; i < steps; i++) {
    const it = bot.update(STEP, p);
    p.step(STEP, it);
    m.avg += p.speed; m.max = Math.max(m.max, p.speed); m.y += p.pos.y; m.ymax = Math.max(m.ymax, p.pos.y);
    m[p.mode === 'ground' ? 'ground' : p.mode === 'swing' ? 'swing' : 'air'] += 1;
    for (const b of city.collect(p.pos.x, p.pos.z, p.pos.x, p.pos.z, [])) if (p.pos.y > b.y0 && p.pos.y < b.y1) m.inside++;
    for (const e of p.events) {
      if (e.type === 'attach') { m.swings++; t0 = i; }
      if (e.type === 'release') { durs += (i - t0) * STEP; if (e.auto) m.auto++; else { m.manual++; m.q += e.quality; } }
      if (e.type === 'bump') { m.bumps++; if (e.impact > 22) m.hard++; }
      if (e.type === 'miss') m.misses++;
      if (e.type === 'splash') m.splash++;
      if (trace) console.log((i * STEP).toFixed(2), e.type, 'v', p.speed.toFixed(1), 'vy', p.vel.y.toFixed(1), 'pos', p.pos.toArray().map((x) => x.toFixed(0)).join(','), 'L', p.ropeLen.toFixed(0), '>', p.ropeTarget.toFixed(0), JSON.stringify(e).slice(0, 80));
    }
    p.events.length = 0;
    m.dist += p.flatSpeed * STEP;
    last.copy(p.vel);
  }
  (m as any).cuts = p.cuts; m.avg /= steps; m.y /= steps; m.ground /= steps; m.swing /= steps; m.air /= steps;
  m.avgSwing = durs / Math.max(1, m.swings); m.q /= Math.max(1, m.manual);
  return m;
}
if (process.argv[1]?.endsWith('feel.ts')) {
  const tr = process.argv.includes('--trace');
  if (tr) run('timed', 25, 7, true);
  else {
    const rows = [];
    for (const pol of ['timed', 'hold', 'early'] as Policy[]) for (const s of [7, 21]) rows.push(run(pol, 180, s));
    console.table(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]))));
  }
}
