/**
 * Pilote automatique. Il sert à trois choses :
 * - animer l'écran titre ;
 * - mesurer les performances dans une situation reproductible (?bot) ;
 * - vérifier dans les tests que le balancement reste fluide et que bien lâcher rapporte.
 */
import { Vector3 } from 'three';
import { WORLD } from '../config.ts';
import { angleDelta, clamp, rng } from '../core/math.ts';
import { HALF_X, HALF_Z, PARK } from '../world/city.ts';
import type { Intent, Player } from './player.ts';

export type Policy = 'timed' | 'hold' | 'early';

export const makeIntent = (): Intent => ({
  moveX: 0, moveY: 0, swing: false, jump: false, dive: false, yaw: 0, look: new Vector3(0, 0, -1), eye: new Vector3(),
});

export class Autopilot {
  readonly intent = makeIntent();
  policy: Policy = 'timed';
  private ax = 4;
  private az = 30;
  private dir = 0; // 0 nord, 1 est, 2 sud, 3 ouest
  private legs = 0;
  private stuck = 0;
  private peak = 0;
  private readonly rand: () => number;
  /** Faux : suit toujours la même avenue, demi-tour aux extrémités. */
  wander = true;

  constructor(seed = 7) {
    this.rand = rng(seed);
  }

  private crossX(i: number): number { return -HALF_X + i * WORLD.pitchX; }
  private crossZ(j: number): number { return -HALF_Z + j * WORLD.pitchZ; }

  reset(p: Player): void {
    this.ax = clamp(Math.round((p.pos.x + HALF_X) / WORLD.pitchX), 1, WORLD.blocksX - 1);
    this.az = clamp(Math.round((p.pos.z + HALF_Z) / WORLD.pitchZ) - 1, 2, WORLD.blocksZ - 2);
    this.dir = 0;
    this.legs = 6;
    this.intent.yaw = p.heading;
  }

  private advance(): void {
    this.legs--;
    if (this.legs <= 0 && this.wander) {
      const turn = this.rand() < 0.5 ? 1 : 3;
      this.dir = (this.dir + turn) % 4;
      this.legs = this.dir % 2 === 0 ? 5 + Math.floor(this.rand() * 5) : 1 + Math.floor(this.rand() * 2);
    }
    for (let guard = 0; guard < 4; guard++) {
      const nx = this.ax + (this.dir === 1 ? 1 : this.dir === 3 ? -1 : 0);
      const nz = this.az + (this.dir === 0 ? -1 : this.dir === 2 ? 1 : 0);
      const inPark = nx > PARK.ix0 && nx <= PARK.ix1 && nz > PARK.iz0 && nz <= PARK.iz1;
      if (nx >= 1 && nx < WORLD.blocksX && nz >= 2 && nz <= WORLD.blocksZ - 2 && !inPark) {
        this.ax = nx;
        this.az = nz;
        return;
      }
      this.dir = this.wander ? (this.dir + (this.rand() < 0.5 ? 1 : 3)) % 4 : (this.dir + 2) % 4;
      this.legs = 4;
    }
  }

  update(dt: number, p: Player): Intent {
    const it = this.intent;
    let tx = this.crossX(this.ax), tz = this.crossZ(this.az);
    if (Math.hypot(tx - p.pos.x, tz - p.pos.z) < 26) {
      this.advance();
      tx = this.crossX(this.ax);
      tz = this.crossZ(this.az);
    }
    // Vise un point de l'axe de la rue un peu plus loin, pour rester centré.
    let gx = tx - p.pos.x, gz = tz - p.pos.z;
    if (this.dir % 2 === 0) { gx *= 1.6; } else { gz *= 1.6; }
    const want = Math.atan2(-gx, -gz);
    it.yaw += clamp(angleDelta(it.yaw, want), -2.2 * dt, 2.2 * dt);
    it.look.set(-Math.sin(it.yaw), 0.05, -Math.cos(it.yaw)).normalize();
    it.eye.copy(p.pos).addScaledVector(it.look, -7);
    it.eye.y += 1.5;
    it.moveX = 0;
    it.moveY = 1;
    it.jump = false;

    if (p.mode === 'ground') {
      it.swing = false;
      it.jump = p.groundTime > 0.15;
      this.peak = 0;
    } else if (p.mode === 'air') {
      this.peak = 0;
      it.swing = this.policy === 'hold' || (p.hasNext && p.airTime > 0.22 && p.vel.y < 9);
      if (p.wallTime > 0 && p.speed < 12) it.jump = true;
    } else {
      const q = p.releaseQuality;
      this.peak = Math.max(this.peak, q);
      if (this.policy === 'timed') it.swing = !(q > 0.93 || (this.peak > 0.3 && q < this.peak - 0.02));
      else if (this.policy === 'early') it.swing = p.swingTime < 0.75;
      else it.swing = true;
    }

    // Coincé : on saute et on change de cap.
    this.stuck = p.speed < 3 ? this.stuck + dt : 0;
    if (this.stuck > 1.5) {
      it.jump = true;
      it.yaw += 1.2;
      this.stuck = 0;
    }
    return it;
  }
}
