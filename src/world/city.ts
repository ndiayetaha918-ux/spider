/**
 * Données de la ville : génération déterministe et requêtes de collision.
 * Aucun lien avec le rendu : ce module tourne aussi dans les tests, sans navigateur.
 *
 * Repère : x vers l'est, y vers le haut, z vers le sud (le nord est en -z).
 * Le damier suit celui de Manhattan : avenues larges nord-sud, rues étroites est-ouest,
 * pâtés de maisons plus longs dans le sens est-ouest.
 */
import type { Vector3 } from 'three';
import { WORLD } from '../config.ts';
import { clamp, hash3, lerp, rng } from '../core/math.ts';

export type BoxKind = 'building' | 'prop' | 'tank' | 'tree';

export interface Box {
  x0: number; y0: number; z0: number;
  x1: number; y1: number; z1: number;
  /** 0 = façade sombre, 1 = façade claire. */
  shade: number;
  /** Graine visuelle (rythme des fenêtres). */
  seed: number;
  kind: BoxKind;
}

export type District = 'uptown' | 'park' | 'upper' | 'midtown' | 'village' | 'downtown';

export interface Hit {
  t: number;
  nx: number; ny: number; nz: number;
  box: Box | null;
}

const { blocksX: NX, blocksZ: NZ, pitchX: PX, pitchZ: PZ } = WORLD;
export const HALF_X = (NX * PX) / 2;
export const HALF_Z = (NZ * PZ) / 2;
/** Le quai déborde un peu du damier. */
export const SHORE = 24;

export const PARK = { ix0: 3, ix1: 5, iz0: 8, iz1: 15 } as const;
export const TOWER = { ix: 4, iz: 26 } as const;

export const PARK_RECT = {
  x0: -HALF_X + PARK.ix0 * PX + WORLD.avenueWidth / 2,
  x1: -HALF_X + (PARK.ix1 + 1) * PX - WORLD.avenueWidth / 2,
  z0: -HALF_Z + PARK.iz0 * PZ + WORLD.streetWidth / 2,
  z1: -HALF_Z + (PARK.iz1 + 1) * PZ - WORLD.streetWidth / 2,
} as const;

const inPark = (ix: number, iz: number): boolean =>
  ix >= PARK.ix0 && ix <= PARK.ix1 && iz >= PARK.iz0 && iz <= PARK.iz1;

export function districtOf(ix: number, iz: number): District {
  if (inPark(ix, iz)) return 'park';
  if (iz < 8) return 'uptown';
  if (iz < 16) return 'upper';
  if (iz < 28) return 'midtown';
  if (iz < 38) return 'village';
  return 'downtown';
}

/** Hauteurs mini, typique, maxi des immeubles par quartier. */
const HEIGHTS: Record<Exclude<District, 'park'>, [number, number, number]> = {
  uptown: [28, 42, 74],
  upper: [38, 58, 105],
  midtown: [58, 98, 205],
  village: [30, 46, 88],
  downtown: [52, 90, 215],
};

function buildBlock(ix: number, iz: number): Box[] {
  const boxes: Box[] = [];
  const rand = rng(hash3(WORLD.seed, ix, iz));
  const between = (a: number, b: number): number => a + rand() * (b - a);
  const cx0 = -HALF_X + ix * PX;
  const cz0 = -HALF_Z + iz * PZ;
  const x0 = cx0 + WORLD.avenueWidth / 2 + WORLD.sidewalk;
  const x1 = cx0 + PX - WORLD.avenueWidth / 2 - WORLD.sidewalk;
  const z0 = cz0 + WORLD.streetWidth / 2 + WORLD.sidewalk;
  const z1 = cz0 + PZ - WORLD.streetWidth / 2 - WORLD.sidewalk;

  const add = (
    ax: number, ay: number, az: number, bx: number, by: number, bz: number,
    shade: number, kind: BoxKind = 'building',
  ): void => {
    boxes.push({ x0: ax, y0: ay, z0: az, x1: bx, y1: by, z1: bz, shade, seed: rand(), kind });
  };

  const district = districtOf(ix, iz);

  if (district === 'park') {
    // Arbres en bosquets : cimes assez hautes pour servir d'accroches basses.
    for (let i = 0; i < 15; i++) {
      const tx = between(cx0 + 8, cx0 + PX - 8);
      const tz = between(cz0 + 6, cz0 + PZ - 6);
      if (tx < PARK_RECT.x0 + 9 || tx > PARK_RECT.x1 - 9 || tz < PARK_RECT.z0 + 9 || tz > PARK_RECT.z1 - 9) continue;
      const w = between(3, 5.5);
      const h = between(13, 24);
      const s = between(0.1, 0.35);
      add(tx - w, h * 0.38, tz - w, tx + w, h * 0.8, tz + w, s, 'tree');
      add(tx - w * 0.6, h * 0.8, tz - w * 0.6, tx + w * 0.6, h, tz + w * 0.6, s + 0.08, 'tree');
    }
    return boxes;
  }

  if (ix === TOWER.ix && iz === TOWER.iz) {
    // Repère de la ville : gratte-ciel à gradins couronné d'une flèche.
    const mx = (x0 + x1) / 2;
    const mz = (z0 + z1) / 2;
    const tier = (hw: number, hd: number, a: number, h: number, s: number): void =>
      add(mx - hw, a, mz - hd, mx + hw, h, mz + hd, s);
    tier((x1 - x0) / 2, (z1 - z0) / 2, 0, 26, 0.55);
    tier(33, 20, 26, 96, 0.68);
    tier(25, 16.5, 96, 232, 0.8);
    tier(18, 13, 232, 286, 0.88);
    tier(10, 8.5, 286, 318, 0.95);
    tier(4, 4, 318, 340, 1);
    tier(1.2, 1.2, 340, 384, 1);
    return boxes;
  }

  const [hMin, hMid, hMax] = HEIGHTS[district];
  const edge = ix === 0 || ix === NX - 1 ? 0.72 : 1;
  // Une même rue garde une hauteur cohérente, avec des accidents.
  const blockBias = 0.8 + rand() * 0.45;
  const height = (boost: number): number => {
    const r = rand();
    const h = r < 0.72 ? lerp(hMin, hMid, rand()) : r < 0.94 ? lerp(hMid, hMid * 1.35, rand()) : lerp(hMid * 1.3, hMax, rand());
    return clamp(h * blockBias * edge * boost, 24, hMax);
  };

  const roof = (ax: number, az: number, bx: number, bz: number, y: number, shade: number): void => {
    const w = bx - ax;
    const d = bz - az;
    if (w < 9 || d < 9) return;
    if (rand() < 0.62) {
      const pw = between(3, Math.min(6, w * 0.4));
      const pd = between(3, Math.min(5, d * 0.4));
      const px = between(ax + 1.5, bx - pw - 1.5);
      const pz = between(az + 1.5, bz - pd - 1.5);
      add(px, y, pz, px + pw, y + between(2.6, 3.8), pz + pd, shade * 0.8, 'prop');
    }
    if (y < 120 && rand() < 0.5) {
      const r = between(1.5, 2.1);
      const px = between(ax + r + 1, bx - r - 1);
      const pz = between(az + r + 1, bz - r - 1);
      const base = y + between(2.2, 3.4);
      add(px - r, base, pz - r, px + r, base + r * 2.3, pz + r, 0.3, 'tank');
    }
  };

  const building = (ax: number, az: number, bx: number, bz: number, h: number): void => {
    const shade = between(0.12, 0.95);
    const w = bx - ax;
    const d = bz - az;
    if (h > 74 && w > 17 && d > 15) {
      // Gradins new-yorkais : socle, fût, parfois un attique.
      const h1 = h * between(0.34, 0.52);
      const inset = between(2, Math.min(w, d) * 0.16);
      add(ax, 0, az, bx, h1, bz, shade);
      const ax2 = ax + inset, bx2 = bx - inset, az2 = az + inset, bz2 = bz - inset;
      if (h > 120 && rand() < 0.65 && bx2 - ax2 > 13 && bz2 - az2 > 13) {
        const h2 = h * between(0.72, 0.86);
        const i2 = between(1.6, 3.2);
        add(ax2, h1, az2, bx2, h2, bz2, shade);
        add(ax2 + i2, h2, az2 + i2, bx2 - i2, h, bz2 - i2, Math.min(1, shade + 0.08));
        roof(ax2 + i2, az2 + i2, bx2 - i2, bz2 - i2, h, shade);
      } else {
        add(ax2, h1, az2, bx2, h, bz2, shade);
        roof(ax2, az2, bx2, bz2, h, shade);
      }
    } else {
      add(ax, 0, az, bx, h, bz, shade);
      roof(ax, az, bx, bz, h, shade);
    }
  };

  const tall = district === 'midtown' || district === 'downtown';

  // Tour isolée au milieu d'une esplanade.
  if (tall && rand() < 0.16) {
    const mx = between(x0 + 34, x1 - 34);
    building(mx - 24, z0 + 5, mx + 24, z1 - 5, clamp(hMid * between(1.25, 1.9), 90, hMax));
    if (mx - 24 - x0 > 20) building(x0, z0, mx - 31, z1, height(0.6));
    if (x1 - mx - 24 > 20) building(mx + 31, z0, x1, z1, height(0.6));
    return boxes;
  }

  // Pâté dense : deux rangées dos à dos, séparées ou non par une ruelle.
  const alley = rand() < 0.6 ? between(4.5, 6.5) : 0;
  const mid = (z0 + z1) / 2 + between(-2, 2);
  const rows: [number, number][] = [
    [z0, mid - alley / 2],
    [mid + alley / 2, z1],
  ];
  for (const [ra, rb] of rows) {
    let x = x0;
    while (x < x1 - 0.5) {
      let w = between(tall ? 20 : 15, tall ? 34 : 28);
      if (x1 - (x + w) < 14) w = x1 - x;
      const onAvenue = x === x0 || x + w >= x1 - 0.5;
      building(x, ra, x + w, rb, height(onAvenue ? 1.14 : 1));
      x += w;
      // Venelle traversante, rare.
      if (x < x1 - 30 && rand() < 0.12) x += between(4, 6);
    }
  }
  return boxes;
}

export class City {
  private readonly blocks: (Box[] | undefined)[] = new Array(NX * NZ);

  block(ix: number, iz: number): Box[] {
    if (ix < 0 || iz < 0 || ix >= NX || iz >= NZ) return EMPTY;
    const k = iz * NX + ix;
    return (this.blocks[k] ??= buildBlock(ix, iz));
  }

  /** L'île : à l'intérieur, sol à y = 0 ; au-delà, l'eau. */
  onLand(x: number, z: number): boolean {
    return Math.abs(x) <= HALF_X + SHORE && Math.abs(z) <= HALF_Z + SHORE;
  }

  /** Ajoute à `out` les volumes des pâtés de maisons touchés par la zone. */
  collect(x0: number, z0: number, x1: number, z1: number, out: Box[]): Box[] {
    out.length = 0;
    const i0 = Math.max(0, Math.floor((x0 + HALF_X) / PX));
    const i1 = Math.min(NX - 1, Math.floor((x1 + HALF_X) / PX));
    const j0 = Math.max(0, Math.floor((z0 + HALF_Z) / PZ));
    const j1 = Math.min(NZ - 1, Math.floor((z1 + HALF_Z) / PZ));
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        for (const b of this.block(i, j)) {
          if (b.x1 >= x0 && b.x0 <= x1 && b.z1 >= z0 && b.z0 <= z1) out.push(b);
        }
      }
    }
    return out;
  }

  /**
   * Rayon contre les volumes, gonflés de `radius` (balayage de sphère prudent).
   * Retourne le premier impact, ou null. `ground` inclut le sol de l'île.
   */
  raycast(
    ox: number, oy: number, oz: number,
    dx: number, dy: number, dz: number,
    max: number, radius = 0, ground = false,
  ): Hit | null {
    const ex = ox + dx * max;
    const ez = oz + dz * max;
    const list = this.collect(
      Math.min(ox, ex) - radius, Math.min(oz, ez) - radius,
      Math.max(ox, ex) + radius, Math.max(oz, ez) + radius, scratch,
    );
    const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
    let best = max;
    let found = false;
    hit.box = null;
    for (const b of list) {
      let t0 = -Infinity, t1 = Infinity, axis = 0;
      if (dx !== 0) {
        const a = (b.x0 - radius - ox) * ix, c = (b.x1 + radius - ox) * ix;
        const lo = a < c ? a : c, hi = a < c ? c : a;
        if (lo > t0) { t0 = lo; axis = 0; }
        if (hi < t1) t1 = hi;
      } else if (ox < b.x0 - radius || ox > b.x1 + radius) continue;
      if (dy !== 0) {
        const a = (b.y0 - radius - oy) * iy, c = (b.y1 + radius - oy) * iy;
        const lo = a < c ? a : c, hi = a < c ? c : a;
        if (lo > t0) { t0 = lo; axis = 1; }
        if (hi < t1) t1 = hi;
      } else if (oy < b.y0 - radius || oy > b.y1 + radius) continue;
      if (dz !== 0) {
        const a = (b.z0 - radius - oz) * iz, c = (b.z1 + radius - oz) * iz;
        const lo = a < c ? a : c, hi = a < c ? c : a;
        if (lo > t0) { t0 = lo; axis = 2; }
        if (hi < t1) t1 = hi;
      } else if (oz < b.z0 - radius || oz > b.z1 + radius) continue;
      if (t1 < t0 || t1 < 0) continue;
      // Départ dans le volume gonflé : on ignore si l'on en sort.
      if (t0 < 0) {
        if (radius === 0) continue;
        const inside = ox > b.x0 && ox < b.x1 && oy > b.y0 && oy < b.y1 && oz > b.z0 && oz < b.z1;
        if (!inside) {
          const cx = clamp(ox, b.x0, b.x1), cy = clamp(oy, b.y0, b.y1), cz = clamp(oz, b.z0, b.z1);
          if ((ox - cx) * dx + (oy - cy) * dy + (oz - cz) * dz >= -1e-6) continue;
        }
        t0 = 0;
      }
      if (t0 < best) {
        best = t0;
        found = true;
        hit.box = b;
        hit.nx = axis === 0 ? -Math.sign(dx) : 0;
        hit.ny = axis === 1 ? -Math.sign(dy) : 0;
        hit.nz = axis === 2 ? -Math.sign(dz) : 0;
      }
    }
    if (ground && dy < 0 && oy > radius) {
      const t = (radius - oy) * iy;
      if (t < best && this.onLand(ox + dx * t, oz + dz * t)) {
        best = t;
        found = true;
        hit.box = null;
        hit.nx = 0; hit.ny = 1; hit.nz = 0;
      }
    }
    if (!found) return null;
    hit.t = best;
    return hit;
  }

  /** Vrai si le segment est libre. Les extrémités posées sur une façade sont tolérées. */
  clear(a: Vector3, b: Vector3, slack = 0.4): boolean {
    const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
    const d = Math.hypot(dx, dy, dz);
    if (d <= slack) return true;
    return this.raycast(a.x, a.y, a.z, dx / d, dy / d, dz / d, d - slack) === null;
  }

  /** Hauteur du toit (ou du sol) sous un point, en ne regardant que ce qui est sous `below`. */
  heightAt(x: number, z: number, below = Infinity): number {
    let h = this.onLand(x, z) ? 0 : WORLD.waterLevel;
    const i = Math.floor((x + HALF_X) / PX);
    const j = Math.floor((z + HALF_Z) / PZ);
    for (const b of this.block(i, j)) {
      if (x >= b.x0 && x <= b.x1 && z >= b.z0 && z <= b.z1 && b.y1 > h && b.y1 <= below) h = b.y1;
    }
    return h;
  }

  /** Point de départ : le bord d'un toit de Midtown, face au nord, au-dessus d'une avenue. */
  spawn(): { x: number; y: number; z: number; yaw: number } {
    const axis = -HALF_X + 4 * PX;
    let best: Box | null = null;
    let score = Infinity;
    for (let iz = 30; iz <= 34; iz++) {
      for (const b of this.block(4, iz)) {
        if (b.kind !== 'building' || b.y0 > 0 || b.x0 - axis > 24) continue;
        const s = Math.abs(b.y1 - 52) + Math.abs(iz - 32) * 3;
        if (s < score) { score = s; best = b; }
      }
    }
    if (!best) return { x: axis, y: 1, z: 700, yaw: 0 };
    return { x: best.x0 + 1.6, y: best.y1 + 1, z: (best.z0 + best.z1) / 2, yaw: 0.34 };
  }
}

const EMPTY: Box[] = [];
const scratch: Box[] = [];
const hit: Hit = { t: 0, nx: 0, ny: 0, nz: 0, box: null };
