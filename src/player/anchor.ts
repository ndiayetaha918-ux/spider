/**
 * Visée assistée : choisit un point d'accroche réel sur les façades.
 *
 * 1. On imagine quelques points idéaux autour du héros (devant, en haut, à gauche et à droite).
 * 2. On les projette sur les volumes voisins.
 * 3. On lance un rayon vers les meilleurs : le point d'impact devient l'accroche.
 *    Elle est donc toujours visible depuis le héros et posée sur une surface.
 * 4. On note chaque accroche et on garde la meilleure.
 */
import { Vector3 } from 'three';
import { cfg } from '../config.ts';
import { DEG, bell, clamp } from '../core/math.ts';
import type { Box, City } from '../world/city.ts';

export interface AimQuery {
  pos: Vector3;
  /** Direction horizontale voulue, normalisée. */
  hx: number;
  hz: number;
  /** Regard de la caméra. */
  look: Vector3;
  eye: Vector3;
  /** Côté du câble précédent : -1 gauche, 1 droite, 0 aucun. */
  lastSide: number;
  speed: number;
  /** Note minimale acceptée : une accroche médiocre vaut moins qu'un quart de seconde d'attente. */
  threshold: number;
}

export interface Anchor {
  point: Vector3;
  normal: Vector3;
  side: number;
  score: number;
}

interface Candidate { x: number; y: number; z: number; pre: number }

const near: Box[] = [];
const pool: Candidate[] = Array.from({ length: 512 }, () => ({ x: 0, y: 0, z: 0, pre: 0 }));
const picked: Candidate[] = [];
const RAYS = 16;
/** Un obstacle à moins de CUT mètres de l'accroche ne coupe pas le câble (rebord, corniche). */
export const CUT = 5;
const a = new Vector3();
const p = new Vector3();

export function findAnchor(city: City, q: AimQuery, out: Anchor): boolean {
  const { pos } = q;
  const A = cfg.aim;
  const R = cfg.rope;
  const rx = -q.hz, rz = q.hx; // droite de la direction voulue
  const reach = Math.min(R.max, R.ideal * 1.5);
  city.collect(pos.x - reach, pos.z - reach, pos.x + reach, pos.z + reach, near);

  const lead = clamp(q.speed / 40, 0, 1);
  const L = R.ideal;
  let n = 0;
  for (const b of near) {
    if (b.y1 < pos.y + A.minRise) continue;
    for (let s = -1; s <= 1; s += 2) {
      for (let k = 0; k < 3; k++) {
        const ahead = L * (k === 0 ? 0.45 : k === 1 ? 0.66 : 0.88) * (0.9 + lead * 0.2);
        const up = L * (k === 0 ? 0.86 : k === 1 ? 0.72 : 0.48);
        const lat = L * 0.3 * s;
        const ix = pos.x + q.hx * ahead + rx * lat;
        const iy = pos.y + up;
        const iz = pos.z + q.hz * ahead + rz * lat;
        const x = clamp(ix, b.x0, b.x1);
        // Une accroche posée pile sous la corniche se lit mieux qu'un point au hasard.
        const y = clamp(iy, Math.max(b.y0, pos.y + A.minRise), b.y1 - 0.25);
        const z = clamp(iz, b.z0, b.z1);
        const pre = Math.abs(x - ix) + Math.abs(y - iy) * 0.7 + Math.abs(z - iz);
        if (n < pool.length) {
          const c = pool[n++];
          c.x = x; c.y = y; c.z = z; c.pre = pre;
        }
      }
    }
  }

  picked.length = 0;
  for (let i = 0; i < n; i++) {
    const c = pool[i];
    if (picked.length < RAYS) picked.push(c);
    else {
      let worst = 0;
      for (let j = 1; j < RAYS; j++) if (picked[j].pre > picked[worst].pre) worst = j;
      if (c.pre < picked[worst].pre) picked[worst] = c;
    }
  }

  out.score = -Infinity;
  for (const c of picked) {
    const dx = c.x - pos.x, dy = c.y - pos.y, dz = c.z - pos.z;
    const d = Math.hypot(dx, dy, dz);
    if (d < 1) continue;
    consider(city, q, dx / d, dy / d, dz / d, d + 1.5, 0, out);
  }

  // Visée volontaire : si le joueur regarde une façade en hauteur, elle est favorisée.
  if (q.look.y > 0.12) {
    const h = city.raycast(q.eye.x, q.eye.y, q.eye.z, q.look.x, q.look.y, q.look.z, R.max);
    if (h) {
      const dx = q.eye.x + q.look.x * h.t - pos.x;
      const dy = q.eye.y + q.look.y * h.t - pos.y;
      const dz = q.eye.z + q.look.z * h.t - pos.z;
      const d = Math.hypot(dx, dy, dz);
      if (d > 1) consider(city, q, dx / d, dy / d, dz / d, d + 1, 0.5, out);
    }
  }
  return out.score > q.threshold;
}

function consider(
  city: City, q: AimQuery, dx: number, dy: number, dz: number, max: number, bonus: number, out: Anchor,
): void {
  const A = cfg.aim;
  const R = cfg.rope;
  const h = city.raycast(q.pos.x, q.pos.y, q.pos.z, dx, dy, dz, max);
  if (!h || h.ny > 0.5) return;
  const d = h.t;
  const rise = dy * d;
  if (d < R.min || d > R.max || rise < A.minRise) return;
  const flat = Math.hypot(dx, dz);
  const fx = flat > 1e-4 ? dx / flat : 0;
  const fz = flat > 1e-4 ? dz / flat : 0;
  const forward = fx * q.hx + fz * q.hz;
  const lateral = fx * -q.hz + fz * q.hx;
  if (forward < -0.25) return;
  const elev = Math.asin(clamp(dy, -1, 1));

  let s = 0.15 + bonus;
  s += bell(elev, A.elevation * DEG, 46 * DEG) * 1.0;
  s += bell(d, R.ideal, R.ideal * 0.95) * 0.7;
  s += A.ahead * clamp(forward, -0.3, 0.92) * 0.8;
  s += A.camera * Math.max(0, dx * q.look.x + dy * q.look.y + dz * q.look.z) * 0.5;
  // Une façade pile en face finit en choc : préférer les côtés.
  const faceOn = -(h.nx * q.hx + h.nz * q.hz);
  if (faceOn > 0.6) s -= 0.55;
  const side = Math.abs(lateral) < 0.08 ? 0 : Math.sign(lateral);
  if (side !== 0 && side === -q.lastSide) s += A.alternate;
  if (s <= out.score) return;
  // Le câble doit rester libre au point bas et à la remontée, sinon une corniche le coupe.
  const reach = flat * d * forward;
  const L = Math.min(d, q.pos.y + rise - R.groundClearance) * 0.95;
  const ax = q.pos.x + dx * d, ay = q.pos.y + dy * d, az = q.pos.z + dz * d;
  a.set(ax, ay, az);
  p.set(q.pos.x + q.hx * reach, ay - L, q.pos.z + q.hz * reach);
  if (!city.clear(p, a, CUT)) s -= 0.7;
  p.set(q.pos.x + q.hx * (reach + L * 0.6), ay - L * 0.8, q.pos.z + q.hz * (reach + L * 0.6));
  if (!city.clear(p, a, CUT)) s -= 0.4;
  if (s > out.score) {
    out.score = s;
    out.side = side;
    out.point.set(q.pos.x + dx * d, q.pos.y + dy * d, q.pos.z + dz * d);
    out.normal.set(h.nx, h.ny, h.nz);
  }
}

export const makeAnchor = (): Anchor => ({ point: new Vector3(), normal: new Vector3(), side: 0, score: 0 });
