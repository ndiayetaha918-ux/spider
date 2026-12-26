/**
 * Physique du héros : sol, air, balancement. Pas fixe, sans dépendance au rendu.
 *
 * Le balancement est un vrai pendule : le câble ne fait que retenir (il ne pousse pas),
 * la gravité fait le reste. Les aides (enroulement, virage, élan) agissent toujours dans le
 * plan tangent au câble, pour que la trajectoire reste lisible et prévisible.
 */
import { Vector3 } from 'three';
import { WORLD, cfg } from '../config.ts';
import { DEG, bell, clamp, clamp01, damp, lerp } from '../core/math.ts';
import { HALF_X, HALF_Z, type Box, type City } from '../world/city.ts';
import { CUT, findAnchor, makeAnchor, type Anchor } from './anchor.ts';

export type Mode = 'ground' | 'air' | 'swing';

/** Ce que veut le joueur, quelle que soit la commande utilisée. */
export interface Intent {
  /** Déplacement relatif à la caméra : x droite, y avant. Norme <= 1. */
  moveX: number;
  moveY: number;
  swing: boolean;
  jump: boolean;
  dive: boolean;
  yaw: number;
  look: Vector3;
  eye: Vector3;
}

export type PlayerEvent =
  | { type: 'attach'; side: number }
  | { type: 'release'; quality: number; boost: number; auto: boolean }
  | { type: 'jump' }
  | { type: 'kick' }
  | { type: 'land'; impact: number }
  | { type: 'bump'; impact: number }
  | { type: 'miss' }
  | { type: 'splash' };

export const RADIUS = 0.4;
export const HALF = 0.9;
const SEG = HALF - RADIUS;

const near: Box[] = [];
const n = new Vector3();
const t = new Vector3();

export class Player {
  mode: Mode = 'air';
  readonly pos = new Vector3();
  readonly prev = new Vector3();
  readonly vel = new Vector3();
  /** Cap du corps (rad), même convention que la caméra. */
  heading = 0;

  /* Câble */
  readonly anchor = new Vector3();
  readonly anchorNormal = new Vector3();
  ropeLen = 0;
  ropeTarget = 0;
  side = 0;
  swingTime = 0;
  /** Angle du câble dans le sens de la marche (deg) : négatif avant l'accroche, positif après. */
  swingAngle = -90;
  /** Nombre de câbles coupés par un obstacle (mesure). */
  cuts = 0;
  /** 0 à 1 : qualité d'un lâcher effectué maintenant. */
  releaseQuality = 0;
  /** Élan accumulé par les lâchers réussis, 0 à 1. */
  flow = 0;

  /* Aperçu de la prochaine accroche */
  readonly next: Anchor = makeAnchor();
  hasNext = false;

  /* Contacts */
  readonly wallNormal = new Vector3();
  wallTime = 0;
  groundTime = 0;
  airTime = 0;
  /** Virage courant (rad/s), pour la caméra et l'animation. */
  turnRate = 0;
  diving = false;

  readonly events: PlayerEvent[] = [];
  readonly safe = new Vector3();
  safeYaw = 0;

  private readonly city: City;
  private jumpWas = false;
  private swingWas = false;
  private jumpBuffer = 0;
  private coyote = 0;
  private retry = 0;
  private aimTimer = 0;
  private blocked = 0;
  private missed = false;
  private waiting = 0;
  private skim = 0;
  private wx = 0;
  private wz = 0;
  private wish = 0;
  private impactV = 0;
  /* Franchissement de rebord en cours */
  private vault = 0;
  private vaultTop = 0;
  private vaultX = 0;
  private vaultZ = 0;

  constructor(city: City) {
    this.city = city;
    this.respawn(true);
  }

  get speed(): number {
    return this.vel.length();
  }
  get flatSpeed(): number {
    return Math.hypot(this.vel.x, this.vel.z);
  }

  respawn(home = false): void {
    if (home) {
      const s = this.city.spawn();
      this.safe.set(s.x, s.y, s.z);
      this.safeYaw = s.yaw;
    }
    this.pos.copy(this.safe);
    this.prev.copy(this.safe);
    this.vel.set(0, 0, 0);
    this.heading = this.safeYaw;
    this.mode = 'air';
    this.flow = 0;
    this.retry = 0.3;
    this.airTime = 0;
    this.releaseQuality = 0;
  }

  step(dt: number, it: Intent): void {
    this.prev.copy(this.pos);

    // Direction voulue dans le monde.
    const sy = Math.sin(it.yaw), cy = Math.cos(it.yaw);
    this.wx = -sy * it.moveY + cy * it.moveX;
    this.wz = -cy * it.moveY - sy * it.moveX;
    this.wish = Math.min(1, Math.hypot(this.wx, this.wz));
    if (this.wish > 0.05) {
      const l = Math.hypot(this.wx, this.wz);
      this.wx /= l;
      this.wz /= l;
    } else this.wish = 0;
    if (this.mode !== 'ground') this.keepLane();

    const jumpEdge = it.jump && !this.jumpWas;
    const swingEdge = it.swing && !this.swingWas;
    const swingDrop = !it.swing && this.swingWas;
    this.jumpWas = it.jump;
    this.swingWas = it.swing;
    if (jumpEdge) this.jumpBuffer = cfg.move.jumpBuffer;
    else this.jumpBuffer = Math.max(0, this.jumpBuffer - dt);
    if (swingEdge) this.missed = false;
    this.retry = Math.max(0, this.retry - dt);
    this.wallTime = Math.max(0, this.wallTime - dt);
    this.flow = Math.max(0, this.flow - cfg.release.flowDecay * dt * (this.mode === 'ground' ? 5 : 1));
    this.diving = it.dive && this.mode === 'air';

    const h0 = Math.atan2(-this.vel.x, -this.vel.z);
    const flat0 = this.flatSpeed;

    if (this.mode === 'swing') this.stepSwing(dt, it, jumpEdge, swingDrop);
    else if (this.mode === 'ground') this.stepGround(dt, it, swingEdge);
    else this.stepAir(dt, it);

    this.collide(dt);
    this.updateHeading(dt, h0, flat0);
    this.updateAim(dt, it);

    if (this.pos.y < WORLD.waterLevel + 0.6 && !this.city.onLand(this.pos.x, this.pos.z)) {
      this.events.push({ type: 'splash' });
      this.respawn();
    }
  }

  /**
   * Maintien dans la rue : quand le joueur file droit dans l'axe d'une rue, la direction voulue
   * est inclinée de quelques degrés vers son milieu. Le câble tire toujours un peu de côté ;
   * sans cette aide, on finit par racler les toits.
   */
  private keepLane(): void {
    if (this.wish === 0 || cfg.aim.lane <= 0) return;
    const alongZ = Math.abs(this.wz) > 0.97;
    if (!alongZ && Math.abs(this.wx) < 0.97) return;
    const pitch = alongZ ? WORLD.pitchX : WORLD.pitchZ;
    const half = alongZ ? HALF_X : HALF_Z;
    const at = (alongZ ? this.pos.x : this.pos.z) + half;
    const off = Math.round(at / pitch) * pitch - at;
    if (Math.abs(off) > 50) return;
    const push = clamp(off / 40, -1, 1) * 0.34 * cfg.aim.lane;
    if (alongZ) this.wx += push;
    else this.wz += push;
    const l = Math.hypot(this.wx, this.wz);
    this.wx /= l;
    this.wz /= l;
  }

  /* ------------------------------------------------------------------ sol */

  private stepGround(dt: number, it: Intent, swingEdge: boolean): void {
    const M = cfg.move;
    const v = this.vel;
    this.groundTime += dt;
    this.airTime = 0;
    this.coyote = M.coyote;

    const speed = this.flatSpeed;
    if (this.wish > 0) {
      const target = M.run * this.wish;
      if (speed > target + 0.5) {
        // Atterrissage lancé : on garde le cap et on perd l'élan en douceur.
        const s = Math.max(target, speed - M.slide * dt);
        const k = 1 - Math.exp(-dt * 7);
        const dx = v.x / speed + (this.wx - v.x / speed) * k;
        const dz = v.z / speed + (this.wz - v.z / speed) * k;
        const l = Math.hypot(dx, dz) || 1;
        v.x = (dx / l) * s;
        v.z = (dz / l) * s;
      } else {
        const ex = this.wx * target - v.x, ez = this.wz * target - v.z;
        const e = Math.hypot(ex, ez);
        const a = Math.min(e, M.accel * dt);
        if (e > 1e-5) { v.x += (ex / e) * a; v.z += (ez / e) * a; }
      }
    } else if (speed > 0) {
      const s = Math.max(0, speed - (speed > M.run + 1 ? M.slide * 1.6 : M.brake) * dt);
      v.x *= s / speed;
      v.z *= s / speed;
    }
    v.y = Math.min(v.y, 0) - 4 * dt;

    if (this.groundTime > 0.4 && this.city.onLand(this.pos.x, this.pos.z)) {
      this.safe.copy(this.pos);
      this.safe.y += 0.2;
      this.safeYaw = this.heading;
    }

    if (this.jumpBuffer > 0) this.jump();
    else if (swingEdge || (it.swing && this.hasNext && this.groundTime > 0.25)) {
      // Câble depuis le sol : le héros saute, puis s'accroche en montant.
      this.jump();
    }
  }

  private jump(): void {
    this.vel.y = cfg.move.jump;
    this.mode = 'air';
    this.airTime = 0;
    this.groundTime = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.retry = Math.max(this.retry, 0.12);
    this.events.push({ type: 'jump' });
  }

  /* ------------------------------------------------------------------ air */

  private stepAir(dt: number, it: Intent): void {
    const M = cfg.move;
    const v = this.vel;
    this.airTime += dt;
    this.coyote = Math.max(0, this.coyote - dt);

    const g = cfg.swing.gravity * (it.dive ? M.dive : v.y > 0 ? M.airGravityUp : 1);
    v.y -= g * dt;
    const maxFall = M.terminal * (it.dive ? 1.25 : 1);
    if (v.y < -maxFall) v.y = damp(v.y, -maxFall, 0.3, dt);

    this.steer(dt, M.airTurn, M.airAccel, M.run * 1.25);
    this.softCap(dt);
    this.avoidWalls(dt);

    if (this.jumpBuffer > 0) {
      if (this.coyote > 0) {
        this.jump();
        return;
      }
      if (this.wallTime > 0) {
        this.kick();
        return;
      }
    }
    // Plus on attend un câble, moins on est exigeant sur l'accroche.
    this.waiting = it.swing || v.y < -14 ? this.waiting + dt : 0;
    if (it.swing && this.retry <= 0) this.tryAttach(it);
  }

  /** Saut de façade : garde-fou pour ne jamais rester coincé contre un mur. */
  private kick(): void {
    const w = this.wallNormal;
    const vn = this.vel.x * w.x + this.vel.z * w.z;
    this.vel.x += w.x * (cfg.wall.kickOut - vn);
    this.vel.z += w.z * (cfg.wall.kickOut - vn);
    this.vel.y = Math.max(this.vel.y, 0) * 0.5 + cfg.wall.kickUp;
    this.wallTime = 0;
    this.jumpBuffer = 0;
    this.retry = Math.max(this.retry, 0.15);
    this.events.push({ type: 'kick' });
  }

  /** Contrôle latéral : tourne la vitesse sans la réduire, accélère seulement si l'on est lent. */
  private steer(dt: number, turn: number, accel: number, limit: number): void {
    if (this.wish === 0) return;
    const v = this.vel;
    const s = this.flatSpeed;
    if (s > 4) {
      const cos = (v.x * this.wx + v.z * this.wz) / s;
      const sin = (v.x * this.wz - v.z * this.wx) / s;
      const delta = Math.atan2(sin, cos);
      if (Math.abs(delta) < 2.4) {
        const a = clamp(delta, -turn * dt * this.wish, turn * dt * this.wish);
        const ca = Math.cos(a), sa = Math.sin(a);
        const nx = v.x * ca - v.z * sa;
        v.z = v.x * sa + v.z * ca;
        v.x = nx;
      }
    }
    const along = v.x * this.wx + v.z * this.wz;
    if (along < limit) {
      const a = Math.min(accel * this.wish * dt, limit - along);
      v.x += this.wx * a;
      v.z += this.wz * a;
    }
  }

  private softCap(dt: number): void {
    const S = cfg.swing;
    const cap = S.cruise + this.flow * cfg.release.flowSpeed;
    const s = this.vel.length();
    if (s > cap) {
      let k = cap + (s - cap) * Math.exp(-S.drag * dt);
      if (k > S.maxSpeed) k = S.maxSpeed;
      this.vel.multiplyScalar(k / s);
    }
  }

  /** Dévie la trajectoire des façades prises de biais, sauf si le joueur vise le mur. */
  private avoidWalls(dt: number): void {
    const W = cfg.wall;
    if (W.avoidForce <= 0 || W.avoidTime <= 0) return;
    const v = this.vel;
    const s = v.length();
    if (s < 12) return;
    const look = s * W.avoidTime;
    const h = this.city.raycast(this.pos.x, this.pos.y, this.pos.z, v.x / s, v.y / s, v.z / s, look, RADIUS + 0.5);
    if (!h || Math.abs(h.ny) > 0.5) return;
    const into = -(v.x * h.nx + v.z * h.nz);
    const flat = this.flatSpeed;
    if (into <= 0 || into / flat > 0.8) return;
    if (this.wish > 0 && -(this.wx * h.nx + this.wz * h.nz) > 0.85) return;
    const time = Math.max(0.08, h.t / s);
    const dv = Math.min(into, (into / time) * 1.3 * W.avoidForce * dt);
    v.x += h.nx * dv;
    v.z += h.nz * dv;
    // La vitesse perdue vers le mur est rendue le long du mur.
    const f = this.flatSpeed;
    if (f > 1) { v.x *= flat / f; v.z *= flat / f; }
  }

  /* ---------------------------------------------------------- balancement */

  private aimQuery(it: Intent): boolean {
    const s = this.flatSpeed;
    let hx: number, hz: number;
    if (this.wish > 0) { hx = this.wx; hz = this.wz; }
    else if (s > 7) { hx = this.vel.x / s; hz = this.vel.z / s; }
    else { hx = -Math.sin(it.yaw); hz = -Math.cos(it.yaw); }
    return findAnchor(this.city, {
      pos: this.pos, hx, hz, look: it.look, eye: it.eye, lastSide: this.side, speed: this.speed,
      threshold: lerp(1.35, 0.3, clamp01(this.waiting / 0.9)),
    }, this.next);
  }

  /** Aperçu de l'accroche, rafraîchi 20 fois par seconde. */
  private updateAim(dt: number, it: Intent): void {
    this.aimTimer -= dt;
    if (this.aimTimer > 0) return;
    this.aimTimer = 0.05;
    this.hasNext = this.aimQuery(it);
  }

  private tryAttach(it: Intent): void {
    // La recherche est relancée au plus 30 fois par seconde tant que la touche est tenue.
    this.retry = 1 / 30;
    this.hasNext = this.aimQuery(it);
    if (this.hasNext) this.attach(this.next);
    else if (!this.missed && this.waiting > 0.35) {
      this.missed = true;
      this.events.push({ type: 'miss' });
    }
  }

  private attach(a: Anchor): void {
    const S = cfg.swing;
    const R = cfg.rope;
    const v = this.vel;
    this.anchor.copy(a.point);
    this.anchorNormal.copy(a.normal);
    this.side = a.side || -this.side || 1;
    n.copy(this.pos).sub(this.anchor);
    const d = n.length();
    n.divideScalar(d);

    // Longueur finale : assez courte pour passer au-dessus de ce qui se trouve sur l'arc.
    const flat = Math.hypot(n.x, n.z);
    const fx = flat > 0.01 ? -n.x / flat : 0, fz = flat > 0.01 ? -n.z / flat : 0;
    let floor = 0;
    for (let i = 0; i <= 3; i++) {
      const k = d * flat * (0.4 + i * 0.4);
      const h = this.city.heightAt(this.pos.x + fx * k, this.pos.z + fz * k, this.pos.y);
      if (h < this.anchor.y - R.min - R.groundClearance) floor = Math.max(floor, h);
    }
    this.ropeLen = d;
    const overRoofs = Math.max(this.anchor.y - floor - R.groundClearance, d * 0.6);
    const overStreet = this.anchor.y - R.groundClearance;
    this.ropeTarget = clamp(Math.min(d * R.reelRatio, overRoofs, overStreet), R.min, R.max);

    // La vitesse qui s'éloigne de l'accroche est redirigée le long de l'arc, pas perdue.
    const out = v.dot(n);
    const before = v.length();
    if (out > 0) {
      v.addScaledVector(n, -out);
      const after = v.length();
      const wanted = after + (before - after) * S.attachKeep;
      if (after > 1) v.multiplyScalar(wanted / after);
      else v.set(fx, 0, fz).addScaledVector(n, -(fx * n.x + fz * n.z)).normalize().multiplyScalar(wanted);
    }
    // Petite impulsion vers l'avant, surtout utile au premier câble.
    const gain = S.attachKick * clamp01(1 - before / S.cruise);
    let kx = fx, kz = fz;
    if (this.wish > 0) { kx = this.wx; kz = this.wz; }
    t.set(kx, 0, kz).addScaledVector(n, -(kx * n.x + kz * n.z));
    if (t.lengthSq() > 1e-4) v.addScaledVector(t.normalize(), gain);

    this.mode = 'swing';
    this.swingTime = 0;
    this.blocked = 0;
    this.skim = 0;
    this.releaseQuality = 0;
    this.airTime = 0;
    this.missed = false;
    this.waiting = 0;
    this.events.push({ type: 'attach', side: this.side });
  }

  private stepSwing(dt: number, it: Intent, jumpEdge: boolean, swingDrop: boolean): void {
    const S = cfg.swing;
    const R = cfg.rope;
    const v = this.vel;
    this.swingTime += dt;

    v.y -= S.gravity * (v.y > 0 ? S.gravityUp : S.gravityDown) * dt;

    n.copy(this.pos).sub(this.anchor);
    let d = n.length() || 1e-3;
    n.divideScalar(d);

    // Virage : la vitesse horizontale tourne vers la direction voulue.
    this.steer(dt, S.turn, 0, 0);
    // Élan : accélération tangente, qui s'éteint en approchant de la croisière.
    if (this.wish > 0 && S.pump > 0) {
      t.set(this.wx, 0, this.wz).addScaledVector(n, -(this.wx * n.x + this.wz * n.z));
      const cap = S.cruise + this.flow * cfg.release.flowSpeed;
      const room = clamp01((cap - v.length()) / 12);
      v.addScaledVector(t, S.pump * this.wish * room * dt);
    }
    this.softCap(dt);
    this.avoidWalls(dt);

    // Enroulement.
    let reel = 0;
    if (this.ropeLen > this.ropeTarget) {
      const before = this.ropeLen;
      this.ropeLen = Math.max(this.ropeTarget, before - R.reel * dt);
      reel = (before - this.ropeLen) / dt;
    }

    // Contrainte : le câble retient, il ne pousse jamais.
    t.copy(this.pos).addScaledVector(v, dt).sub(this.anchor);
    d = t.length() || 1e-3;
    if (d > this.ropeLen) {
      const s0 = v.length();
      n.copy(t).divideScalar(d);
      const vr = v.dot(n);
      if (vr > -reel) v.addScaledVector(n, -(vr + reel));
      // Correction de la dérive numérique : un pendule parfait garde sa vitesse.
      const s1 = v.length();
      if (reel === 0 && s1 > 0.5 && s1 < s0) v.multiplyScalar(1 + (s0 / s1 - 1) * 0.5);
      // Enrouler lance un héros lent, mais ne doit pas être un moteur gratuit à pleine vitesse.
      else if (reel > 0 && s1 > s0 && s0 > S.cruise * 0.8) v.multiplyScalar(s0 / s1);
      // Recalage de position absorbé par la vitesse apparente au pas suivant.
      this.pos.addScaledVector(n, Math.max(-0.6, this.ropeLen - d) * 0.5);
    }

    // Qualité du lâcher : en montée, une fois l'accroche dépassée, autour de l'angle idéal.
    const rise = (this.anchor.y - this.pos.y) / Math.max(1e-3, this.pos.distanceTo(this.anchor));
    const flat = this.flatSpeed;
    const along = flat > 0.5
      ? ((this.pos.x - this.anchor.x) * v.x + (this.pos.z - this.anchor.z) * v.z) / flat
      : 0;
    this.swingAngle = Math.atan2(along, this.anchor.y - this.pos.y) / DEG;
    this.releaseQuality = v.y > 1 && this.swingTime > 0.25
      ? bell(this.swingAngle, cfg.release.bestAngle, cfg.release.window * 1.5) * clamp01((v.length() - 8) / 10)
      : 0;

    if (swingDrop || !it.swing) this.release(false, false);
    else if (jumpEdge) this.release(true, false);
    else {
      this.blocked = this.city.clear(this.pos, this.anchor, CUT) ? 0 : this.blocked + dt;
      // Fin d'arc : l'élan est épuisé au-delà de l'accroche, on enchaîne au lieu de repartir en arrière.
      const beyond = (this.pos.x - this.anchor.x) * this.wx + (this.pos.z - this.anchor.z) * this.wz;
      const spent = this.wish > 0 && S.autoChain && this.swingTime > 0.5 && v.y < 1.5
        && (beyond > this.ropeLen * 0.24 || this.swingTime > 3.2);
      if (this.blocked > 0.12) this.cuts++;
      if (this.blocked > 0.12 || rise < 0.02 || spent) this.release(false, true);
    }
  }

  private release(jump: boolean, auto: boolean): void {
    const L = cfg.release;
    const v = this.vel;
    const q = auto ? this.releaseQuality * 0.25 : this.releaseQuality;
    const s = v.length();
    const flat = this.flatSpeed;
    // Le gain part vers l'avant plutôt que le long de la montée : on file, on ne décolle pas.
    const boost = Math.max(0, Math.min(L.boost * q, cfg.swing.maxSpeed - s));
    if (flat > 1) {
      v.x *= (flat + boost) / flat;
      v.z *= (flat + boost) / flat;
    }
    v.y += L.lift * q;
    if (jump) v.y += L.jumpLift;
    if (!auto && q > 0.7) this.flow = Math.min(1, this.flow + L.flowGain);
    this.mode = 'air';
    this.airTime = 0;
    this.coyote = 0;
    this.jumpBuffer = 0;
    this.retry = cfg.rope.retry;
    this.releaseQuality = 0;
    this.events.push({ type: 'release', quality: q, boost, auto });
  }

  /* ---------------------------------------------------------- collisions */

  private collide(dt: number): void {
    const p = this.pos;
    const v = this.vel;
    p.addScaledVector(v, dt);
    let grounded = false;
    this.impactV = 0;

    for (let pass = 0; pass < 3; pass++) {
      let touched = false;
      this.city.collect(p.x - RADIUS, p.z - RADIUS, p.x + RADIUS, p.z + RADIUS, near);
      for (const b of near) {
        const lo = p.y - SEG, hi = p.y + SEG;
        if (lo - RADIUS > b.y1 || hi + RADIUS < b.y0) continue;
        const cx = clamp(p.x, b.x0, b.x1), cz = clamp(p.z, b.z0, b.z1);
        let dx = p.x - cx, dz = p.z - cz;
        let dy = lo > b.y1 ? lo - b.y1 : hi < b.y0 ? hi - b.y0 : 0;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 >= RADIUS * RADIUS) continue;
        let push: number;
        if (d2 > 1e-10) {
          const d = Math.sqrt(d2);
          push = RADIUS - d;
          dx /= d; dy /= d; dz /= d;
        } else {
          // Centre dans le volume : sortie par la face la plus proche.
          const up = b.y1 - (p.y - HALF);
          const m = [p.x - b.x0, b.x1 - p.x, p.z - b.z0, b.z1 - p.z];
          let k = 0;
          for (let i = 1; i < 4; i++) if (m[i] < m[k]) k = i;
          if (up < m[k] + RADIUS && v.y <= 0) { dx = 0; dy = 1; dz = 0; push = up; }
          else {
            dx = k === 0 ? -1 : k === 1 ? 1 : 0;
            dy = 0;
            dz = k === 2 ? -1 : k === 3 ? 1 : 0;
            push = m[k] + RADIUS;
          }
        }
        p.x += dx * push; p.y += dy * push; p.z += dz * push;
        touched = true;
        if (this.contact(dx, dy, dz, b)) grounded = true;
      }
      if (p.y - HALF < 0 && p.y > -2 && this.city.onLand(p.x, p.z)) {
        p.y = HALF;
        touched = true;
        if (this.contact(0, 1, 0, null)) grounded = true;
      }
      if (!touched) break;
    }
    this.settle(grounded, dt);
  }

  /** Réponse à un contact. Retourne vrai si la surface porte le héros. */
  private contact(nx: number, ny: number, nz: number, b: Box | null): boolean {
    const v = this.vel;
    const vn = v.x * nx + v.y * ny + v.z * nz;
    const floor = ny > 0.7;
    if (vn < 0) {
      if (floor) this.impactV = Math.max(this.impactV, -vn);
      v.x -= nx * vn; v.y -= ny * vn; v.z -= nz * vn;
      if (Math.abs(ny) < 0.3 && this.mode !== 'ground') {
        const lost = -vn;
        const top = b ? b.y1 - (this.pos.y - HALF) : 99;
        if (top < 2.4 && top > 0 && v.y > -9) {
          // Presque sur le toit : on enjambe le rebord au lieu de buter dessus.
          v.y = Math.max(v.y, Math.sqrt(2 * cfg.swing.gravity * (top + 0.35)));
          if (this.vault <= 0) {
            const keep = Math.max(3, lost * 0.6);
            this.vaultX = -nx * keep;
            this.vaultZ = -nz * keep;
          }
          this.vaultTop = b ? b.y1 : 0;
          this.vault = 0.45;
        } else if (lost > 5) {
          v.y += lost * cfg.wall.redirect;
        }
        if (lost > 9) this.events.push({ type: 'bump', impact: lost });
      }
    }
    if (Math.abs(ny) < 0.3) {
      this.wallNormal.set(nx, 0, nz).normalize();
      this.wallTime = 0.18;
    }
    return floor;
  }

  private settle(grounded: boolean, dt: number): void {
    const v = this.vel;
    if (this.vault > 0) {
      this.vault -= dt;
      if (this.pos.y - HALF > this.vaultTop) {
        // Le rebord est franchi : on rend la vitesse horizontale.
        v.x += this.vaultX; v.z += this.vaultZ;
        this.vault = 0;
      }
    }
    if (this.mode === 'swing') {
      // Frôler le sol ne casse pas l'élan ; y rester posé, si.
      this.skim = grounded ? this.skim + dt : 0;
      if (this.skim > 0.3 && this.flatSpeed < 6) {
        this.release(false, true);
        this.land(0);
      }
      return;
    }
    if (grounded && v.y <= 0.5) {
      if (this.mode === 'air') this.land(this.impactV);
    } else if (this.mode === 'ground') {
      this.mode = 'air';
      this.airTime = 0;
      this.groundTime = 0;
      if (v.y < 0) v.y = 0;
    }
  }

  private land(impact: number): void {
    this.mode = 'ground';
    this.groundTime = 0;
    this.events.push({ type: 'land', impact });
  }

  private updateHeading(dt: number, h0: number, flat0: number): void {
    const flat = this.flatSpeed;
    let turn = 0;
    if (flat > 3 && flat0 > 3) {
      const h1 = Math.atan2(-this.vel.x, -this.vel.z);
      let d = h1 - h0;
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      turn = clamp(d / dt, -4, 4);
    }
    this.turnRate = damp(this.turnRate, turn, 0.09, dt);
    if (flat > 0.8) {
      const target = Math.atan2(-this.vel.x, -this.vel.z);
      let d = target - this.heading;
      d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
      this.heading += d * (1 - Math.exp(-dt / (this.mode === 'ground' ? 0.06 : 0.12)));
    }
  }
}
