/**
 * Joueur simulé avec la vraie caméra dans la boucle : il ne tient que « avancer » et le câble.
 * Mesure la dérive hors de l'avenue et la qualité de la caméra. node tools/ride.ts [--trace]
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { STEP } from '../src/config.ts';
import { CameraRig } from '../src/camera/rig.ts';
import { Autopilot, makeIntent } from '../src/player/autopilot.ts';
import { Player } from '../src/player/player.ts';
import { City, HALF_X } from '../src/world/city.ts';
import { WORLD } from '../src/config.ts';

export interface RideOptions { seconds: number; fps: number; timing: 'good' | 'hold'; bot?: boolean; seed?: number; trace?: boolean; stickX?: number }

export function ride(o: RideOptions) {
  const city = new City();
  const p = new Player(city);
  const cam = new PerspectiveCamera(62, 16 / 9, 0.1, 5000);
  const rig = new CameraRig(city);
  const it = makeIntent();
  const bot = new Autopilot(o.seed ?? 7);
  bot.reset(p);
  const s = { pos: new Vector3(), vel: p.vel, mode: p.mode, anchor: p.anchor, turnRate: 0, wallTime: 0, moveX: 0, moveY: 0 };
  s.pos.copy(p.pos);
  rig.snap(s, p.heading);
  const axis = -HALF_X + 4 * WORLD.pitchX;
  const m = { avg: 0, swings: 0, bumps: 0, drift: 0, endX: 0, endZ: 0, minDist: 99, close: 0, inWall: 0, hidden: 0, maxTurn: 0, maxJerk: 0, jumps: 0, offscreen: 0, frames: 0 };
  let acc = 0, peak = 0;
  const dt = 1 / o.fps;
  const rel = new Vector3(), prevRel = new Vector3(), prevVel = new Vector3(), v = new Vector3(), ndc = new Vector3();
  let py = rig.yaw;
  for (let f = 0; f < o.seconds * o.fps; f++) {
    acc += dt;
    while (acc >= STEP - 1e-9) {
      acc -= STEP;
      if (o.bot) p.step(STEP, bot.update(STEP, p));
      else {
        it.moveX = o.stickX ?? 0; it.moveY = 1; it.yaw = rig.yaw; it.look.copy(rig.forward); it.eye.copy(cam.position);
        it.jump = p.mode === 'ground' && p.groundTime > 0.3;
        if (p.mode === 'swing') {
          peak = Math.max(peak, p.releaseQuality);
          it.swing = o.timing === 'hold' || !(p.releaseQuality > 0.93 || (peak > 0.3 && p.releaseQuality < peak - 0.02));
        } else { peak = 0; it.swing = o.timing === 'hold' || (p.mode === 'air' && p.airTime > 0.3); }
        p.step(STEP, it);
      }
      m.avg += p.speed * STEP;
    }
    s.pos.lerpVectors(p.prev, p.pos, acc / STEP);
    s.mode = p.mode; s.turnRate = p.turnRate; s.wallTime = p.wallTime; s.moveX = o.bot ? 0 : it.moveX; s.moveY = o.bot ? 0 : 1;
    for (const e of p.events) {
      if (e.type === 'attach') m.swings++;
      if (e.type === 'bump') { m.bumps++; rig.bump(e.impact); }
      if (e.type === 'land') rig.land(e.impact);
      if (e.type === 'release' && e.quality > 0.7) rig.kick(e.quality);
      if (o.trace) console.log((f * dt).toFixed(1), e.type, 'v', p.speed.toFixed(0), 'pos', p.pos.toArray().map((x) => x.toFixed(0)).join(), 'yaw', rig.yaw.toFixed(2));
    }
    p.events.length = 0;
    rig.update(dt, s, cam);

    /* Qualité de la caméra */
    const c = cam.position;
    m.frames++;
    for (const b of city.collect(c.x, c.z, c.x, c.z, [])) if (c.y > b.y0 && c.y < b.y1) m.inWall++;
    if (!city.clear(s.pos, c, 0)) m.hidden++;
    m.minDist = Math.min(m.minDist, c.distanceTo(s.pos));
    if (c.distanceTo(s.pos) < 2.2) {
      m.close++;
      if (process.env.CLOSE && m.close % 8 === 1) console.log((f * dt).toFixed(2), p.mode, 'd', c.distanceTo(s.pos).toFixed(2), 'pos', s.pos.toArray().map((x) => x.toFixed(1)).join(), 'v', p.vel.toArray().map((x) => x.toFixed(0)).join(), 'yaw', rig.yaw.toFixed(2), 'pitch', rig.pitch.toFixed(2), 'wall', p.wallTime.toFixed(2), p.wallNormal.toArray().join(), 'dist', rig.distance.toFixed(2));
    }
    ndc.copy(s.pos).project(cam);
    if (Math.abs(ndc.x) > 0.85 || Math.abs(ndc.y) > 0.85) m.offscreen++;
    rel.copy(c).sub(s.pos);
    if (f > 1) {
      v.copy(rel).sub(prevRel).divideScalar(dt);
      const j = v.distanceTo(prevVel);
      m.maxJerk = Math.max(m.maxJerk, j);
      if (rel.distanceTo(prevRel) > 0.9 * (60 / o.fps)) m.jumps++;
      prevVel.copy(v);
      m.maxTurn = Math.max(m.maxTurn, Math.abs(rig.yaw - py) > 3 ? 0 : Math.abs(rig.yaw - py) / dt);
    }
    prevRel.copy(rel); py = rig.yaw;
    m.drift = Math.max(m.drift, Math.abs(s.pos.x - axis));
  }
  m.avg /= o.seconds; m.endX = p.pos.x - axis; m.endZ = p.pos.z;
  return m;
}

if (process.argv[1]?.endsWith('ride.ts')) {
  if (process.argv.includes('--trace')) ride({ seconds: 30, fps: 60, timing: 'good', trace: true });
  else {
    const rows: Record<string, unknown>[] = [];
    const add = (name: string, o: RideOptions): void => { const r = ride(o); rows.push({ name, ...Object.fromEntries(Object.entries(r).map(([k, x]) => [k, +x.toFixed(2)])) }); };
    add('avance, bon lâcher', { seconds: 40, fps: 60, timing: 'good' });
    add('avance, câble tenu', { seconds: 40, fps: 60, timing: 'hold' });
    add('avance, 30 i/s', { seconds: 40, fps: 30, timing: 'good' });
    add('courbe à droite', { seconds: 40, fps: 60, timing: 'good', stickX: 0.5 });
    add('pilote, 7', { seconds: 120, fps: 60, timing: 'good', bot: true, seed: 7 });
    add('pilote, 21', { seconds: 120, fps: 60, timing: 'good', bot: true, seed: 21 });
    console.table(rows);
  }
}
