/** Câble, éclat d'accroche, repère de visée, ombre au sol et traits de vitesse. */
import {
  BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, InstancedBufferAttribute,
  InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, Vector3,
} from 'three';
import { cfg } from '../config.ts';
import { clamp01, damp, rng, smooth } from '../core/math.ts';
import { ATMOSPHERE, shared } from './shared.ts';

const SEGMENTS = 14;

/** Ruban toujours face à la caméra, d'au moins un pixel et demi de large. */
class Rope {
  readonly mesh: Mesh;
  private readonly u;
  private life = 0;
  private held = false;

  constructor(geometry: BufferGeometry) {
    this.u = {
      ...shared,
      uA: { value: new Vector3() }, uB: { value: new Vector3() },
      uColor: { value: new Color() }, uGrow: { value: 1 }, uWave: { value: 0 }, uAlpha: { value: 1 }, uSag: { value: 0 },
    };
    this.mesh = new Mesh(geometry, new ShaderMaterial({
      uniforms: this.u,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        uniform vec3 uA;
        uniform vec3 uB;
        uniform vec3 uCam;
        uniform float uGrow;
        uniform float uWave;
        uniform float uSag;
        uniform float uPixel;
        varying float vSide;
        varying vec3 vWorld;
        void main() {
          float t = position.x * uGrow;
          vec3 dir = normalize(uB - uA);
          vec3 p = mix(uA, uB, t);
          vec3 s1 = normalize(cross(dir, vec3(0.13, 0.99, 0.07)));
          p += s1 * sin(t * 26.0) * uWave * t * (1.0 - t) * 4.0;
          p.y -= uSag * t * (1.0 - t) * 4.0;
          vec3 toCam = uCam - p;
          float d = length(toCam);
          vec3 off = normalize(cross(dir, toCam));
          p += off * position.y * max(0.028, uPixel * d * 1.1);
          vSide = position.y;
          vWorld = p;
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${ATMOSPHERE}
        uniform vec3 uColor;
        uniform vec3 uInk;
        uniform float uAlpha;
        varying float vSide;
        varying vec3 vWorld;
        void main() {
          // Filet lumineux bordé d'encre : lisible sur façade claire comme sur ciel sombre.
          vec3 c = mix(uColor, uInk, smoothstep(0.45, 0.75, abs(vSide)));
          gl_FragColor = vec4(atmosphere(c, vWorld, 0.5), uAlpha);
          #include <colorspace_fragment>
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 5;
  }

  shoot(b: Vector3): void {
    this.u.uB.value.copy(b);
    this.held = true;
    this.life = 0;
    this.mesh.visible = true;
  }
  drop(): void {
    if (!this.held) return;
    this.held = false;
    this.life = 0;
  }
  hide(): void {
    this.held = false;
    this.mesh.visible = false;
  }
  get active(): boolean {
    return this.held;
  }

  update(dt: number, hand: Vector3, ready: number): void {
    if (!this.mesh.visible) return;
    this.life += dt;
    const c = cfg.colors;
    if (this.held) {
      this.u.uA.value.copy(hand);
      this.u.uGrow.value = smooth(this.life / 0.07);
      this.u.uWave.value = 0.55 * Math.exp(-this.life * 9);
      this.u.uAlpha.value = 1;
      this.u.uSag.value = 0;
      this.u.uColor.value.set(c.rope).lerp(tmpColor.set(c.ropeReady), smooth((ready - 0.35) / 0.4));
    } else {
      // Lâché : le câble se détend, retombe et s'efface.
      const k = this.life / 0.45;
      this.u.uA.value.y -= dt * (6 + this.life * 40);
      this.u.uSag.value += dt * 9;
      this.u.uWave.value = 0.9 * k;
      this.u.uAlpha.value = clamp01(1 - k);
      if (k >= 1) this.mesh.visible = false;
    }
  }
}

const tmpColor = new Color();

export class Effects {
  readonly group = new Group();
  private readonly ropes: Rope[];
  private current: Rope;
  private readonly splat: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly marker: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly blob: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly streaks: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private splatLife = 9;
  private markerAlpha = 0;
  private readonly markerPos = new Vector3();
  private streakAlpha = 0;

  constructor() {
    const strip = ropeStrip();
    this.ropes = [new Rope(strip), new Rope(strip), new Rope(strip)];
    this.current = this.ropes[0];
    this.group.add(...this.ropes.map((r) => r.mesh));

    this.splat = quad(/* glsl */ `
      // Emblème d'accroche : une fissure à huit branches.
      float a = atan(vUv.y, vUv.x);
      float r = length(vUv);
      float k = floor(a / 0.7853982 + 0.5);
      float len = 0.62 + 0.36 * fract(sin(k * 12.9898) * 43758.5453);
      float bend = 0.16 * sin(r * 15.0 + k * 2.1);
      float d = abs(sin((a - k * 0.7853982) + bend * r)) * r;
      float w = 0.075 * (1.0 - r / len);
      float s = 1.0 - smoothstep(w, w + 0.03, d);
      alpha = max(s * step(r, len), 1.0 - smoothstep(0.1, 0.14, r));
    `);
    this.splat.renderOrder = 4;

    this.marker = quad(/* glsl */ `
      // Repère de visée : losange ouvert aux angles.
      float d = abs(vUv.x) + abs(vUv.y);
      float ring = smoothstep(0.62, 0.66, d) * (1.0 - smoothstep(0.86, 0.9, d));
      float gap = step(0.16, min(abs(vUv.x), abs(vUv.y)));
      float dot_ = 1.0 - smoothstep(0.12, 0.17, d);
      float halo = (smoothstep(0.52, 0.56, d) * (1.0 - smoothstep(0.96, 1.0, d))) * gap;
      alpha = max(ring * gap, dot_);
      color = mix(uInk, color, max(ring * gap, dot_));
      alpha = max(alpha, halo * 0.8);
    `, true);
    this.marker.renderOrder = 9;

    this.blob = quad(/* glsl */ `
      float r = length(vUv);
      alpha = (1.0 - smoothstep(0.5, 0.56, r)) * 0.62;
      float ring = smoothstep(0.84, 0.88, r) * (1.0 - smoothstep(0.94, 0.98, r));
      alpha = max(alpha, ring * 0.85);
      color = mix(uInk, color, ring);
    `);
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.renderOrder = 3;

    this.streaks = makeStreaks();
    this.group.add(this.splat, this.marker, this.blob, this.streaks);
  }

  attach(point: Vector3, normal: Vector3): void {
    this.current.drop();
    this.current = this.ropes.find((r) => !r.mesh.visible) ?? this.ropes[0];
    this.current.shoot(point);
    this.splat.position.copy(point).addScaledVector(normal, 0.06);
    this.splat.lookAt(look.copy(point).add(normal));
    this.splatLife = 0;
  }

  release(): void {
    this.current.drop();
  }

  /** Nouvelle partie ou retour au départ : plus aucun câble à l'écran. */
  clear(): void {
    for (const r of this.ropes) r.hide();
    this.splatLife = 99;
    this.markerAlpha = this.streakAlpha = 0;
  }

  update(dt: number, o: {
    hand: Vector3; ready: number; swinging: boolean; next: Vector3 | null; pos: Vector3; vel: Vector3;
    floor: number; eye: Vector3; focalPixel: number;
  }): void {
    for (const r of this.ropes) r.update(dt, o.hand, o.ready);

    this.splatLife += dt;
    const keep = this.current.active ? 1 : clamp01(1.4 - this.splatLife * 0.4);
    this.splat.visible = keep > 0.01 && this.splatLife < 12;
    this.splat.scale.setScalar(1.25 * smooth(this.splatLife / 0.09) + 0.01);
    this.splat.material.uniforms.uAlpha.value = keep;
    this.splat.material.uniforms.uColor.value.set(cfg.colors.rope);

    /* Repère : taille constante à l'écran, glisse vers sa nouvelle place. */
    const show = !!o.next && !o.swinging;
    this.markerAlpha = damp(this.markerAlpha, show ? 1 : 0, 0.05, dt);
    if (o.next) {
      if (this.markerAlpha < 0.1) this.markerPos.copy(o.next);
      else this.markerPos.lerp(o.next, 1 - Math.exp(-dt / 0.045));
    }
    this.marker.visible = this.markerAlpha > 0.02;
    this.marker.position.copy(this.markerPos);
    this.marker.scale.setScalar(this.markerPos.distanceTo(o.eye) * o.focalPixel * 13);
    this.marker.material.uniforms.uAlpha.value = this.markerAlpha;
    this.marker.material.uniforms.uColor.value.set(cfg.colors.ropeReady);

    /* Ombre : position d'atterrissage à la verticale du héros. */
    const h = o.pos.y - 0.9 - o.floor;
    this.blob.visible = h > -0.5 && h < 140;
    this.blob.position.set(o.pos.x, o.floor + 0.05, o.pos.z);
    this.blob.scale.setScalar(0.62 + Math.min(2.6, Math.max(0, h) * 0.035));
    this.blob.material.uniforms.uAlpha.value = 1 - 0.45 * clamp01(h / 60);
    this.blob.material.uniforms.uColor.value.set(cfg.colors.rope);

    const s = o.vel.length();
    this.streakAlpha = damp(this.streakAlpha, clamp01((s - 27) / 26) * cfg.comfort.streaks, 0.25, dt);
    this.streaks.visible = this.streakAlpha > 0.01;
    this.streaks.material.uniforms.uVel.value.copy(o.vel);
    this.streaks.material.uniforms.uAlpha.value = this.streakAlpha;
  }
}

const look = new Vector3();

function ropeStrip(): BufferGeometry {
  const p: number[] = [], idx: number[] = [];
  for (let i = 0; i <= SEGMENTS; i++) {
    p.push(i / SEGMENTS, -1, 0, i / SEGMENTS, 1, 0);
    if (i < SEGMENTS) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
  g.setIndex(idx);
  return g;
}

/** Carré dont le dessin est calculé dans le shader. `billboard` : face à la caméra, sans profondeur. */
function quad(body: string, billboard = false): Mesh<PlaneGeometry, ShaderMaterial> {
  const m = new Mesh(new PlaneGeometry(2, 2), new ShaderMaterial({
    uniforms: { uInk: shared.uInk, uColor: { value: new Color() }, uAlpha: { value: 1 } },
    transparent: true,
    depthWrite: false,
    depthTest: !billboard,
    side: 2,
    vertexShader: billboard
      ? /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = position.xy;
          float s = length(modelMatrix[0].xyz);
          vec4 c = viewMatrix * vec4(modelMatrix[3].xyz, 1.0);
          c.xy += position.xy * s;
          gl_Position = projectionMatrix * c;
        }`
      : /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = position.xy;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uInk;
      uniform vec3 uColor;
      uniform float uAlpha;
      varying vec2 vUv;
      void main() {
        vec3 color = uColor;
        float alpha = 0.0;
        ${body}
        if (alpha * uAlpha < 0.01) discard;
        gl_FragColor = vec4(color, alpha * uAlpha);
        #include <colorspace_fragment>
      }`,
  }));
  m.frustumCulled = false;
  return m;
}

/** Traits de vent, fixes dans le monde et étirés par la vitesse : un seul appel de dessin. */
function makeStreaks(): Mesh<InstancedBufferGeometry, ShaderMaterial> {
  const N = 70;
  const rand = rng(99);
  const g = new InstancedBufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array([0, -1, 0, 0, 1, 0, 1, -1, 0, 1, 1, 0]), 3));
  g.setIndex([0, 1, 2, 1, 3, 2]);
  const seeds = new InstancedBufferAttribute(new Float32Array(N * 3).map(() => rand()), 3);
  seeds.setUsage(DynamicDrawUsage);
  g.setAttribute('iSeed', seeds);
  g.instanceCount = N;
  const m = new Mesh(g, new ShaderMaterial({
    uniforms: { uCam: shared.uCam, uPixel: shared.uPixel, uLight: shared.uLight, uVel: { value: new Vector3() }, uAlpha: { value: 0 } },
    transparent: true,
    depthWrite: false,
    vertexShader: /* glsl */ `
      attribute vec3 iSeed;
      uniform vec3 uCam;
      uniform vec3 uVel;
      uniform float uPixel;
      varying float vA;
      const float S = 46.0;
      void main() {
        vec3 c = mod(iSeed * S - uCam, S) - S * 0.5;
        float sp = length(uVel);
        vec3 dir = uVel / max(sp, 0.001);
        vec3 p = c + dir * (position.x - 0.5) * sp * 0.075;
        float d = length(p);
        vec3 off = normalize(cross(dir, p));
        // Rien au centre de l'écran : le héros et la trajectoire restent dégagés.
        float axis = length(c - dir * dot(c, dir));
        vA = smoothstep(4.5, 9.0, axis) * (1.0 - smoothstep(S * 0.34, S * 0.5, d));
        p += off * position.y * max(0.012, uPixel * d * 0.6);
        gl_Position = projectionMatrix * viewMatrix * vec4(p + uCam, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uLight;
      uniform float uAlpha;
      varying float vA;
      void main() {
        float a = vA * uAlpha * 0.55;
        if (a < 0.01) discard;
        gl_FragColor = vec4(uLight * 1.25, a);
        #include <colorspace_fragment>
      }`,
  }));
  m.frustumCulled = false;
  m.renderOrder = 6;
  return m;
}
