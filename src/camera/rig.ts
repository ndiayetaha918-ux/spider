/**
 * Caméra à la troisième personne.
 *
 * Principes :
 * - l'orientation appartient au joueur ; le recentrage n'intervient que s'il ne touche à rien ;
 * - le suivi est un ressort critique qui connaît la vitesse du héros : aucun retard à vitesse
 *   constante, une souplesse visible seulement quand la trajectoire change ;
 * - tout est amorti par des lois exponentielles exactes, donc identique à 30 ou 144 images/s ;
 * - la caméra balaie une sphère du héros vers sa place : elle ne traverse jamais un volume.
 */
import { PerspectiveCamera, Vector3 } from 'three';
import { WORLD, cfg } from '../config.ts';
import { DEG, angleDelta, clamp, clamp01, damp, lerp, smooth } from '../core/math.ts';
import type { City } from '../world/city.ts';
import type { Mode } from '../player/player.ts';

export interface CameraSubject {
  pos: Vector3;
  vel: Vector3;
  mode: Mode;
  anchor: Vector3;
  turnRate: number;
  wallTime: number;
  /** Commande de déplacement relative à la caméra, -1 à 1. */
  moveX: number;
  moveY: number;
}

const PITCH_MIN = -78 * DEG;
const PITCH_MAX = 62 * DEG;
const WHISKERS = [-0.42, -0.2, 0.2, 0.42];

export class CameraRig {
  yaw = 0;
  pitch = -0.12;
  readonly forward = new Vector3(0, 0, -1);
  readonly right = new Vector3(1, 0, 0);
  /** Distance actuelle au pivot : sous 1,4 m, le héros devient transparent. */
  distance = 6;
  readonly focus = new Vector3();

  private readonly city: City;
  private readonly fv = new Vector3();
  private idle = 10;
  private follow = 0;
  private wanted = 6;
  private side = 0;
  private roll = 0;
  private fov = 62;
  private dip = 0;
  private dipV = 0;
  private punch = 0;
  private punchV = 0;
  private trauma = 0;
  private time = 0;
  private lead = 0;
  private readonly pivot = new Vector3();
  private readonly tmp = new Vector3();
  private readonly bend = new Vector3();

  constructor(city: City) {
    this.city = city;
  }

  snap(s: CameraSubject, yaw: number): void {
    this.yaw = yaw;
    this.pitch = -0.14;
    this.focus.copy(s.pos);
    this.fv.copy(s.vel);
    this.distance = this.wanted = cfg.camera.distGround;
    this.side = this.roll = this.dip = this.dipV = this.punch = this.punchV = this.trauma = this.lead = 0;
    this.fov = cfg.camera.fov;
    this.bend.set(0, 0, 0);
    this.idle = 10;
  }

  look(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.yaw -= dx;
    this.pitch = clamp(this.pitch - (cfg.comfort.invertY ? -dy : dy), PITCH_MIN, PITCH_MAX);
    this.idle = 0;
    this.follow = 0;
  }

  /** Atterrissage : la caméra plie les genoux avec le héros. */
  land(impact: number): void {
    const k = clamp01((impact - 6) / 40);
    this.dipV -= (1.5 + 7 * k) * (impact > 6 ? 1 : 0.3) * cfg.comfort.shake;
    this.trauma = Math.max(this.trauma, k * 0.7);
  }

  bump(impact: number): void {
    this.trauma = Math.max(this.trauma, clamp01(impact / 45) * 0.8);
  }

  /** Lâcher réussi : brève compression, puis ouverture. */
  kick(quality: number): void {
    this.punchV -= 5.5 * quality * cfg.comfort.fov;
  }

  update(dt: number, s: CameraSubject, camera: PerspectiveCamera): void {
    const C = cfg.camera;
    this.time += dt;
    const speed = s.vel.length();
    const flat = Math.hypot(s.vel.x, s.vel.z);
    const airborne = s.mode !== 'ground';
    const fast = smooth((speed - 12) / 42);

    /* Orientation */
    this.idle += dt;
    if (this.idle > C.recenterDelay && flat > 5 && C.recenter > 0) {
      this.follow = damp(this.follow, 1, 0.5, dt);
      const heading = Math.atan2(-s.vel.x, -s.vel.z);
      const d = angleDelta(this.yaw, heading);
      // Poids nul quand le héros revient vers la caméra : elle ne fait pas demi-tour toute seule.
      const facing = clamp01((Math.cos(d) + 0.55) / 1.1);
      const w = this.follow * facing * clamp01((flat - 5) / 14) * (airborne ? 1 : 0.55 * Math.max(0, s.moveY));
      // La caméra ne suit la vitesse que si le joueur tourne ou ne commande rien. S'il va tout
      // droit, c'est la vitesse qui suit la caméra : sans cela, le câble ferait dériver les deux.
      const input = Math.hypot(s.moveX, s.moveY);
      const steering = input < 0.1 ? 1 : clamp01(Math.abs(s.moveX) / input / 0.6);
      this.yaw += d * (1 - Math.exp(-C.recenter * w * steering * dt));
      // Tout droit : alignement discret sur l'axe de la rue la plus proche.
      const quarter = Math.PI / 2;
      const axis = Math.round(this.yaw / quarter) * quarter - this.yaw;
      const near = 1 - smooth((Math.abs(axis) - 0.35) / 0.25);
      this.yaw += axis * (1 - Math.exp(-C.street * w * (1 - steering) * near * dt));
      const climb = clamp(s.vel.y / Math.max(speed, 14), -1, 1);
      const pitch = airborne ? -0.1 + climb * (climb < 0 ? 0.42 : 0.2) : -0.16;
      this.pitch += (pitch - this.pitch) * (1 - Math.exp(-C.recenter * 0.55 * w * dt));
    }
    if (this.yaw > Math.PI) this.yaw -= Math.PI * 2;
    if (this.yaw < -Math.PI) this.yaw += Math.PI * 2;

    /* Suivi : ressort critique résolu exactement, dans le repère mobile du héros. */
    const w = C.follow;
    const e = Math.exp(-w * dt);
    follow1(this.focus, this.fv, s.pos, s.vel, w, e, dt);
    this.tmp.copy(this.focus).sub(s.pos);
    const lag = this.tmp.length();
    if (lag > 2.6) this.focus.copy(s.pos).addScaledVector(this.tmp, 2.6 / lag);

    /* Impulsions verticales et de recul : ressorts amortis. */
    [this.dip, this.dipV] = spring(this.dip, this.dipV, 11, 0.62, dt);
    [this.punch, this.punchV] = spring(this.punch, this.punchV, 8.5, 0.55, dt);
    this.trauma = Math.max(0, this.trauma - dt * 1.9);

    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.forward.set(-Math.sin(this.yaw) * cp, sp, -Math.cos(this.yaw) * cp);
    this.right.set(Math.cos(this.yaw), 0, -Math.sin(this.yaw));

    /* Recul */
    const base = s.mode === 'swing' ? C.distSwing : s.mode === 'air' ? C.distAir : C.distGround;
    const target = base + C.distSpeed * fast;
    this.wanted = damp(this.wanted, target, target > this.wanted ? 0.32 : 0.55, dt);

    /* Décalage latéral, à l'opposé du câble */
    let side = 0;
    if (s.mode === 'swing') {
      const ax = s.anchor.x - s.pos.x, az = s.anchor.z - s.pos.z;
      const l = Math.hypot(ax, az, 8);
      side = -clamp(((ax * this.right.x + az * this.right.z) / l) * 1.8, -1, 1) * C.side;
    }
    this.side = damp(this.side, side, 0.42, dt);
    this.lead = damp(this.lead, airborne ? clamp(s.vel.y / 40, -1, 1) * 0.5 : 0, 0.3, dt);

    /* Pivot : au-dessus de l'épaule, ramené vers le héros si un mur est contre lui. */
    const hx = this.focus.x, hy = this.focus.y + 0.35, hz = this.focus.z;
    const r0 = this.clearance(s.pos.x, s.pos.y + 0.35, s.pos.z);
    // Le balayage part du héros lui-même, seul point garanti hors des murs.
    this.pivot.set(s.pos.x, s.pos.y + 0.35, s.pos.z);
    this.sweep(
      hx + this.right.x * this.side - s.pos.x,
      hy + C.height - 0.35 + this.dip + this.lead * 0.6 - (s.pos.y + 0.35),
      hz + this.right.z * this.side - s.pos.z,
      r0,
    );

    /* Distance libre derrière le pivot */
    const r1 = this.clearance(this.pivot.x, this.pivot.y, this.pivot.z);
    const desired = Math.max(1.2, this.wanted + this.punch);
    let fx = -this.forward.x, fy = -this.forward.y, fz = -this.forward.z;
    // Mur longé : au lieu de se coller au héros, la caméra glisse parallèlement à la façade.
    const graze = this.city.raycast(this.pivot.x, this.pivot.y, this.pivot.z, fx, fy, fz, desired, r1);
    this.tmp.set(0, 0, 0);
    if (graze) {
      const into = -(fx * graze.nx + fy * graze.ny + fz * graze.nz);
      const k = into * 1.02 * (1 - smooth((into - 0.3) / 0.3));
      this.tmp.set(graze.nx, graze.ny, graze.nz).multiplyScalar(k);
    }
    this.bend.lerp(this.tmp, 1 - Math.exp(-dt / (graze ? 0.07 : 0.3)));
    fx += this.bend.x; fy += this.bend.y; fz += this.bend.z;
    const fl = 1 / Math.hypot(fx, fy, fz);
    fx *= fl; fy *= fl; fz *= fl;
    const free = this.cast(fx, fy, fz, desired, r1);
    // Moustaches : des rayons de côté annoncent un mur avant qu'il ne coupe la vue.
    let soft = free;
    for (const a of WHISKERS) {
      const ca = Math.cos(a), sa = Math.sin(a);
      const d = this.cast(fx * ca - fz * sa, fy, fx * sa + fz * ca, desired, Math.min(r1, 0.2));
      if (d < desired) soft = Math.min(soft, lerp(d, desired, Math.abs(a) > 0.3 ? 0.65 : 0.35));
    }
    this.distance = damp(this.distance, soft, soft < this.distance ? 0.07 : 0.38, dt);
    this.distance = Math.min(this.distance, free);

    camera.position.set(
      this.pivot.x + fx * this.distance, this.pivot.y + fy * this.distance, this.pivot.z + fz * this.distance,
    );

    /* Inclinaison : on penche dans le virage, comme un oiseau. */
    let tilt = clamp(s.turnRate * 0.6, -1, 1) * clamp01((speed - 6) / 22);
    if (s.mode === 'swing') tilt += (-this.side / Math.max(0.1, C.side)) * -0.22;
    tilt = airborne ? clamp(tilt, -1, 1) : tilt * 0.35;
    this.roll = damp(this.roll, tilt * C.tilt * DEG * cfg.comfort.tilt, 0.24, dt);

    /* Champ de vision */
    const fov = C.fov + C.fovSpeed * fast * cfg.comfort.fov;
    this.fov = damp(this.fov, fov, fov > this.fov ? 0.28 : 0.5, dt);
    // Écran en hauteur : on ouvre davantage pour garder de la largeur.
    const tall = clamp01((1.15 - camera.aspect) / 0.7) * 14;
    const finalFov = clamp(this.fov + this.punch * -3.2 + tall, 35, 112);

    const shake = this.trauma * this.trauma * cfg.comfort.shake;
    const T = this.time * 21;
    camera.rotation.order = 'YXZ';
    camera.rotation.set(
      this.pitch + shake * 0.045 * wobble(T, 1.3),
      this.yaw + shake * 0.045 * wobble(T, 4.1),
      this.roll + shake * 0.06 * wobble(T, 7.7),
    );
    if (Math.abs(camera.fov - finalFov) > 0.01) {
      camera.fov = finalFov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld();
  }

  /** Rayon de sphère utilisable en un point : jamais plus que l'espace libre autour de lui. */
  private clearance(x: number, y: number, z: number): number {
    const R = cfg.camera.radius;
    let d = R;
    for (const b of this.city.collect(x - R, z - R, x + R, z + R, boxes)) {
      const dx = x - clamp(x, b.x0, b.x1), dy = y - clamp(y, b.y0, b.y1), dz = z - clamp(z, b.z0, b.z1);
      d = Math.min(d, Math.hypot(dx, dy, dz));
    }
    if (this.city.onLand(x, z)) d = Math.min(d, Math.max(0, y));
    return Math.max(0.05, d * 0.96);
  }

  /** Déplace le pivot d'un vecteur, en s'arrêtant au premier volume. */
  private sweep(dx: number, dy: number, dz: number, r: number): void {
    const l = Math.hypot(dx, dy, dz);
    if (l < 1e-4) return;
    const h = this.city.raycast(this.pivot.x, this.pivot.y, this.pivot.z, dx / l, dy / l, dz / l, l, r, true);
    const k = (h ? Math.max(0, h.t - 0.01) : l) / l;
    this.pivot.x += dx * k;
    this.pivot.y += dy * k;
    this.pivot.z += dz * k;
  }

  private cast(dx: number, dy: number, dz: number, max: number, r: number): number {
    const p = this.pivot;
    const h = this.city.raycast(p.x, p.y, p.z, dx, dy, dz, max, r, true);
    let d = h ? Math.max(0, h.t - 0.01) : max;
    // Hors de l'île, l'eau fait office de sol.
    if (dy < 0) d = Math.min(d, Math.max(0, (p.y - (WORLD.waterLevel + 0.5)) / -dy));
    return d;
  }
}

const boxes: import('../world/city.ts').Box[] = [];

/** Ressort critique vers une cible mobile : solution exacte, stable à tout pas de temps. */
function follow1(x: Vector3, v: Vector3, tx: Vector3, tv: Vector3, w: number, e: number, dt: number): void {
  for (const k of ['x', 'y', 'z'] as const) {
    // La cible a déjà avancé pendant dt : on revient au début du pas.
    const e0 = x[k] - (tx[k] - tv[k] * dt);
    const d0 = v[k] - tv[k];
    const c = d0 + w * e0;
    x[k] = tx[k] + (e0 + c * dt) * e;
    v[k] = tv[k] + (d0 - w * c * dt) * e;
  }
}

/** Ressort amorti vers zéro, intégré par petits pas. */
function spring(x: number, v: number, w: number, z: number, dt: number): [number, number] {
  const n = Math.max(1, Math.ceil(dt / 0.008));
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    v += (-w * w * x - 2 * z * w * v) * h;
    x += v * h;
  }
  return [x, v];
}

const wobble = (t: number, s: number): number =>
  Math.sin(t * 1.0 + s) * 0.55 + Math.sin(t * 1.93 + s * 2.1) * 0.3 + Math.sin(t * 3.1 + s * 0.7) * 0.15;
