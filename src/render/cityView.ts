/**
 * Affichage de la ville : chargement par blocs autour de la caméra, instancing, niveaux de détail.
 *
 * Un bloc = un appel de dessin pour les volumes, plus un pour les citernes s'il est proche.
 * Les accessoires de toit ne sont dessinés qu'à courte distance.
 */
import {
  BoxGeometry, BufferAttribute, ConeGeometry, CylinderGeometry, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, PlaneGeometry, Sphere, Vector3, type BufferGeometry, type ShaderMaterial,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { WORLD } from '../config.ts';
import { HALF_X, HALF_Z, SHORE, TOWER, type Box, type City } from '../world/city.ts';
import { facadeMaterial, groundMaterial, tankMaterial, waterMaterial } from './cityMaterial.ts';

interface Chunk {
  key: number;
  center: Vector3;
  radius: number;
  main: Mesh;
  props: Mesh | null;
  tanks: Mesh | null;
}

const CW = WORLD.chunkX * WORLD.pitchX;
const CD = WORLD.chunkZ * WORLD.pitchZ;
const NCX = Math.ceil(WORLD.blocksX / WORLD.chunkX);
const NCZ = Math.ceil(WORLD.blocksZ / WORLD.chunkZ);

export class CityView {
  readonly group = new Group();
  viewDistance = 760;
  detailDistance = 260;
  private readonly city: City;
  private readonly chunks = new Map<number, Chunk>();
  private readonly box = unitBox();
  private readonly tank = unitTank();
  private readonly facade: ShaderMaterial = facadeMaterial();
  private readonly tankMat = tankMaterial();
  private readonly wanted: { key: number; d: number }[] = [];

  constructor(city: City) {
    this.city = city;

    const w = (HALF_X + SHORE) * 2, d = (HALF_Z + SHORE) * 2;
    const island = new Mesh(new BoxGeometry(w, 12, d), groundMaterial());
    island.position.y = -6;
    island.frustumCulled = false;
    const sea = new Mesh(new PlaneGeometry(9000, 11000).rotateX(-Math.PI / 2), waterMaterial());
    sea.position.y = WORLD.waterLevel;
    sea.frustumCulled = false;

    // Le grand repère reste visible à travers la brume, quel que soit le chargement.
    const tower = this.instanced(this.box, city.block(TOWER.ix, TOWER.iz), facadeMaterial(0.42));
    this.group.add(tower, island, sea);
  }

  get loaded(): number {
    return this.chunks.size;
  }

  /** `budget` : nombre maximal de blocs construits pendant cette image. */
  update(eye: Vector3, budget: number): void {
    const R = this.viewDistance;
    this.wanted.length = 0;
    for (let j = 0; j < NCZ; j++) {
      for (let i = 0; i < NCX; i++) {
        const x0 = -HALF_X + i * CW, z0 = -HALF_Z + j * CD;
        const dx = Math.max(x0 - eye.x, 0, eye.x - (x0 + CW));
        const dz = Math.max(z0 - eye.z, 0, eye.z - (z0 + CD));
        const d = Math.hypot(dx, dz);
        const key = j * NCX + i;
        const c = this.chunks.get(key);
        if (c) {
          if (d > R * 1.2) this.drop(c);
          else {
            const near = d < this.detailDistance;
            if (c.props) c.props.visible = near;
            if (c.tanks) c.tanks.visible = near;
          }
        } else if (d < R) this.wanted.push({ key, d });
      }
    }
    if (this.wanted.length === 0) return;
    this.wanted.sort((a, b) => a.d - b.d);
    for (let k = 0; k < Math.min(budget, this.wanted.length); k++) this.build(this.wanted[k].key);
  }

  private build(key: number): void {
    const ci = key % NCX, cj = Math.floor(key / NCX);
    const main: Box[] = [], props: Box[] = [], tanks: Box[] = [];
    for (let j = 0; j < WORLD.chunkZ; j++) {
      for (let i = 0; i < WORLD.chunkX; i++) {
        const ix = ci * WORLD.chunkX + i, iz = cj * WORLD.chunkZ + j;
        if (ix === TOWER.ix && iz === TOWER.iz) continue;
        for (const b of this.city.block(ix, iz)) {
          (b.kind === 'tank' ? tanks : b.kind === 'prop' ? props : main).push(b);
        }
      }
    }
    const mesh = this.instanced(this.box, main, this.facade);
    const s = mesh.geometry.boundingSphere!;
    const chunk: Chunk = {
      key,
      center: s.center,
      radius: s.radius,
      main: mesh,
      props: props.length ? this.instanced(this.box, props, this.facade) : null,
      tanks: tanks.length ? this.instanced(this.tank, tanks, this.tankMat) : null,
    };
    this.group.add(mesh);
    if (chunk.props) this.group.add(chunk.props);
    if (chunk.tanks) this.group.add(chunk.tanks);
    this.chunks.set(key, chunk);
  }

  private drop(c: Chunk): void {
    for (const m of [c.main, c.props, c.tanks]) {
      if (!m) continue;
      this.group.remove(m);
      // La géométrie de base est partagée : on la détache pour ne libérer que les instances.
      m.geometry.setIndex(null);
      m.geometry.deleteAttribute('position');
      m.geometry.deleteAttribute('normal');
      m.geometry.dispose();
    }
    this.chunks.delete(c.key);
  }

  private instanced(base: BufferGeometry, boxes: Box[], material: ShaderMaterial): Mesh {
    const g = new InstancedBufferGeometry();
    g.setIndex(base.index);
    g.setAttribute('position', base.getAttribute('position'));
    g.setAttribute('normal', base.getAttribute('normal'));
    const n = boxes.length;
    const pos = new Float32Array(n * 3), size = new Float32Array(n * 3), tone = new Float32Array(n * 3);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    boxes.forEach((b, i) => {
      // Les citernes descendent jusqu'au toit : leurs pieds sont dans la géométrie.
      const y = b.kind === 'tank' ? b.y0 - (b.y1 - b.y0) * TANK_LEGS : b.y0;
      pos.set([b.x0, y, b.z0], i * 3);
      size.set([b.x1 - b.x0, b.y1 - y, b.z1 - b.z0], i * 3);
      tone.set([b.shade, b.seed, b.kind === 'building' ? 0 : 1], i * 3);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, y); z0 = Math.min(z0, b.z0);
      x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1); z1 = Math.max(z1, b.z1);
    });
    g.setAttribute('iPos', new InstancedBufferAttribute(pos, 3));
    g.setAttribute('iSize', new InstancedBufferAttribute(size, 3));
    g.setAttribute('iTone', new InstancedBufferAttribute(tone, 3));
    g.instanceCount = n;
    g.boundingSphere = n
      ? new Sphere(new Vector3((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2)
      : new Sphere(new Vector3(), 0);
    const m = new Mesh(g, material);
    m.matrixAutoUpdate = false;
    return m;
  }
}

/** Part de la hauteur de cuve ajoutée dessous pour les pieds. */
const TANK_LEGS = 0.6;

/** Cube unité [0,1], sans face inférieure (jamais visible). */
function unitBox(): BufferGeometry {
  const g = new BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
  const idx = Array.from(g.index!.array);
  // BoxGeometry range ses faces +x, -x, +y, -y, +z, -z : six indices chacune.
  idx.splice(18, 6);
  g.setIndex(idx);
  g.deleteAttribute('uv');
  return g;
}

/** Citerne unité : cuve, toit conique, quatre pieds. */
function unitTank(): BufferGeometry {
  const legs = TANK_LEGS / (1 + TANK_LEGS);
  const roof = 0.18;
  const tub = 1 - legs - roof;
  const parts: BufferGeometry[] = [
    new CylinderGeometry(0.46, 0.46, tub, 12, 1, true).translate(0.5, legs + tub / 2, 0.5),
    new ConeGeometry(0.5, roof, 12, 1, true).translate(0.5, 1 - roof / 2, 0.5),
  ];
  for (const [x, z] of [[0.24, 0.24], [0.76, 0.24], [0.24, 0.76], [0.76, 0.76]]) {
    parts.push(new BoxGeometry(0.07, legs, 0.07).translate(x, legs / 2, z));
  }
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
  g.deleteAttribute('uv');
  const n = g.getAttribute('position').count;
  g.setIndex(new BufferAttribute(new Uint16Array(n).map((_, i) => i), 1));
  return g;
}
