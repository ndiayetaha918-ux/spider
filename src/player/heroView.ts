/**
 * Mannequin provisoire du héros (étape 2). Le vrai modèle et ses animations arrivent à l'étape 4 ;
 * celui-ci sert à juger les gestes, les proportions et la lisibilité de la silhouette.
 *
 * Convention : le héros regarde vers -z. Une rotation x positive lève un membre vers l'avant.
 */
import {
  CapsuleGeometry, Color, Group, Matrix4, Mesh, Quaternion, ShaderMaterial, SphereGeometry, Vector3,
  type BufferGeometry,
} from 'three';
import { cfg } from '../config.ts';
import { DEG, clamp, clamp01, damp, lerp, smooth } from '../core/math.ts';
import { shared } from '../render/shared.ts';
import type { Mode } from './player.ts';

export interface HeroState {
  pos: Vector3;
  vel: Vector3;
  mode: Mode;
  heading: number;
  anchor: Vector3;
  side: number;
  swingAngle: number;
  airTime: number;
  groundTime: number;
  turnRate: number;
  diving: boolean;
}

/** Angles des articulations, en degrés. */
interface Pose {
  y: number; lean: number; bank: number; chest: number; twist: number; head: number;
  armLx: number; armLz: number; foreL: number; armRx: number; armRz: number; foreR: number;
  legLx: number; legLz: number; shinL: number; legRx: number; legRz: number; shinR: number;
}

const REST: Pose = {
  y: 0, lean: 0, bank: 0, chest: -4, twist: 0, head: 4,
  armLx: 6, armLz: -9, foreL: 16, armRx: 6, armRz: 9, foreR: 16,
  legLx: 5, legLz: -4, shinL: -8, legRx: -3, legRz: 4, shinR: -6,
};
const KEYS = Object.keys(REST) as (keyof Pose)[];

function heroMaterial(glow = false): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: {
      uCam: shared.uCam,
      uBody: { value: new Color() },
      uSeam: { value: new Color() },
      uVisor: { value: new Color() },
      uGlow: { value: glow ? 1 : 0 },
      uFade: { value: 1 },
    },
    vertexShader: /* glsl */ `
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        vN = normalize(mat3(modelMatrix) * normal);
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uCam;
      uniform vec3 uBody;
      uniform vec3 uSeam;
      uniform vec3 uVisor;
      uniform float uGlow;
      uniform float uFade;
      varying vec3 vN;
      varying vec3 vW;
      void main() {
        // Fondu tramé quand la caméra est collée au héros : pas de tri ni de transparence.
        vec2 g = mod(gl_FragCoord.xy, 4.0);
        float th = (mod(g.x * 5.0 + g.y * 9.0, 16.0) + 0.5) / 16.0;
        if (th > uFade) discard;
        vec3 n = normalize(vN);
        vec3 v = normalize(uCam - vW);
        float l = dot(n, normalize(vec3(0.35, 0.75, 0.55)));
        vec3 c = uBody * (l > 0.5 ? 3.2 : l > 0.0 ? 1.7 : 1.0);
        // Liseré franc : la silhouette noire se détache toujours du décor.
        float rim = 1.0 - max(dot(n, v), 0.0);
        vec3 edge = mix(uSeam, uVisor, smoothstep(-0.2, 0.6, n.y + n.x * 0.5));
        c = mix(c, edge, step(0.66, rim) * 0.85);
        c = mix(c, uVisor * 1.15, uGlow);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

const limb = (r: number, len: number): BufferGeometry =>
  new CapsuleGeometry(r, len - r, 3, 9).translate(0, -len / 2, 0);

export class HeroView {
  readonly group = new Group();
  readonly hand = new Vector3();
  private readonly body = heroMaterial();
  private readonly glow = heroMaterial(true);
  private readonly pose: Pose = { ...REST };
  private readonly goal: Pose = { ...REST };
  private phase = 0;
  private squash = 0;
  private readonly tilt = new Group();
  private readonly pelvis = new Group();
  private readonly chest = new Group();
  private readonly head = new Group();
  private readonly armL: Joint;
  private readonly armR: Joint;
  private readonly legL: Joint;
  private readonly legR: Joint;
  private readonly q = new Quaternion();
  private readonly qRope = new Quaternion();
  private readonly m = new Matrix4();

  constructor() {
    const add = (parent: Group, g: BufferGeometry, m = this.body): Mesh => {
      const mesh = new Mesh(g, m);
      mesh.frustumCulled = false;
      parent.add(mesh);
      return mesh;
    };
    this.group.add(this.tilt);
    this.tilt.add(this.pelvis);
    add(this.pelvis, new CapsuleGeometry(0.125, 0.09, 3, 10).rotateZ(Math.PI / 2));
    this.pelvis.add(this.chest);
    this.chest.position.y = 0.06;
    const torso = new CapsuleGeometry(0.155, 0.26, 4, 12).scale(1.18, 1, 0.78).translate(0, 0.26, 0);
    add(this.chest, torso);
    this.chest.add(this.head);
    this.head.position.y = 0.55;
    // Tête et capuche courte, visière asymétrique : l'oeil droit descend plus bas que le gauche.
    add(this.head, new SphereGeometry(0.128, 14, 10).scale(0.92, 1.12, 1.02).translate(0, 0.11, 0));
    add(this.head, new SphereGeometry(0.142, 12, 8, 0, Math.PI * 2, 0, 1.75).scale(1, 1.08, 1.08).rotateX(-0.75).translate(0, 0.115, 0.022));
    const eyeR = new SphereGeometry(0.05, 10, 6).scale(1.15, 0.62, 0.4).rotateZ(0.42).translate(0.052, 0.115, -0.112);
    const eyeL = new SphereGeometry(0.036, 10, 6).scale(1.25, 0.42, 0.4).rotateZ(-0.3).translate(-0.05, 0.13, -0.114);
    add(this.head, eyeR, this.glow);
    add(this.head, eyeL, this.glow);

    this.armL = new Joint(this.chest, -0.215, 0.44, 0.3, limb(0.06, 0.3), limb(0.05, 0.31), add);
    this.armR = new Joint(this.chest, 0.215, 0.44, 0.3, limb(0.06, 0.3), limb(0.05, 0.31), add);
    this.legL = new Joint(this.pelvis, -0.095, -0.03, 0.43, limb(0.085, 0.44), limb(0.066, 0.44), add);
    this.legR = new Joint(this.pelvis, 0.095, -0.03, 0.43, limb(0.085, 0.44), limb(0.066, 0.44), add);
  }

  syncColors(): void {
    for (const m of [this.body, this.glow]) {
      m.uniforms.uBody.value.set(cfg.colors.hero);
      m.uniforms.uSeam.value.set(cfg.colors.seam);
      m.uniforms.uVisor.value.set(cfg.colors.visor);
    }
  }

  land(impact: number): void {
    this.squash = Math.max(this.squash, clamp01(impact / 30));
  }

  update(dt: number, s: HeroState, cameraDistance: number): void {
    const speed = s.vel.length();
    const flat = Math.hypot(s.vel.x, s.vel.z);
    const g = this.goal;
    Object.assign(g, REST);
    let tau = 0.09;

    if (s.mode === 'ground') {
      const run = clamp01(flat / 5);
      this.phase += flat * dt * 0.78;
      const a = Math.sin(this.phase), b = Math.cos(this.phase);
      const amp = lerp(0, 1, run) * lerp(0.8, 1.15, clamp01(flat / 14));
      g.lean = -(6 + 13 * clamp01(flat / 13)) * run;
      g.y = -0.03 * run + Math.abs(b) * 0.05 * run;
      g.legLx = lerp(REST.legLx, a * 56 + 12, amp);
      g.legRx = lerp(REST.legRx, -a * 56 + 12, amp);
      g.shinL = lerp(REST.shinL, -34 - b * 52, amp);
      g.shinR = lerp(REST.shinR, -34 + b * 52, amp);
      g.armLx = lerp(REST.armLx, -a * 52, amp);
      g.armRx = lerp(REST.armRx, a * 52, amp);
      g.foreL = g.foreR = lerp(16, 84, amp);
      g.twist = a * 9 * amp;
      if (run < 0.1) {
        const t = performance.now() / 1000;
        g.chest += Math.sin(t * 1.7) * 1.5;
        g.y += Math.sin(t * 1.7) * 0.006;
      }
      // Atterrissage amorti : les jambes absorbent, une main frôle le sol.
      const k = smooth(this.squash);
      g.y -= 0.42 * k;
      g.lean -= 26 * k;
      g.legLx += 78 * k; g.shinL -= 96 * k;
      g.legRx += 46 * k; g.shinR -= 104 * k;
      g.armRz += 34 * k; g.armLx += 34 * k;
      g.head += 24 * k;
      tau = this.squash > 0.02 ? 0.04 : 0.055;
      this.squash = Math.max(0, this.squash - dt * 2.6);
    } else if (s.mode === 'air') {
      const up = clamp(s.vel.y / 16, -1, 1);
      const rise = clamp01(up), fall = clamp01(-up);
      g.lean = -14 - 10 * clamp01(flat / 30) * rise - 22 * fall * clamp01(flat / 22);
      g.legLx = 62 * rise + 28 * fall + 8; g.shinL = -84 * rise - 46 * fall;
      g.legRx = 6 * rise - 12 * fall; g.shinR = -40 * rise - 30 * fall;
      g.armLx = 34 * rise + 24 * fall; g.armRx = -20 * rise + 40 * fall;
      g.armLz = -34 - 52 * fall; g.armRz = 34 + 52 * fall;
      g.foreL = g.foreR = 26;
      g.head = 16 + 10 * fall;
      if (s.diving) {
        g.lean = -128; g.chest = 0; g.head = 34;
        g.legLx = -2; g.legRx = 4; g.shinL = -8; g.shinR = -14;
        g.armLx = -14; g.armRx = -14; g.armLz = -14; g.armRz = 14; g.foreL = g.foreR = 6;
        tau = 0.12;
      }
      this.squash = 0;
    } else {
      // Balancement : un bras tendu vers le câble, jambes groupées en bas, lancées à la remontée.
      const k = clamp(s.swingAngle / 45, -1.4, 1.4);
      const kick = clamp01(k), tuck = 1 - clamp01(Math.abs(k) * 0.9);
      const rope = s.side < 0 ? 'L' : 'R';
      g.lean = 0;
      g.chest = -6 - 12 * kick;
      g.legLx = 24 + 34 * tuck + 40 * kick; g.shinL = -40 - 42 * tuck + 22 * kick;
      g.legRx = -8 + 44 * tuck + 62 * kick; g.shinR = -30 - 56 * tuck + 10 * kick;
      g.head = 14;
      if (rope === 'L') { g.armLx = 176; g.armLz = -5; g.foreL = 4; g.armRx = -28 + 50 * kick; g.armRz = 42; g.foreR = 30; }
      else { g.armRx = 176; g.armRz = 5; g.foreR = 4; g.armLx = -28 + 50 * kick; g.armLz = -42; g.foreL = 30; }
      tau = 0.075;
      this.squash = 0;
    }
    g.bank = clamp(s.turnRate * 14, -26, 26) * clamp01(speed / 16);

    const p = this.pose;
    for (const k of KEYS) p[k] = damp(p[k], g[k], tau, dt);

    /* Orientation du corps */
    this.group.position.copy(s.pos);
    if (s.mode === 'swing') {
      // L'axe du corps suit le câble, le visage suit la marche.
      up.copy(s.anchor).sub(s.pos).normalize();
      fwd.set(-Math.sin(s.heading), 0, -Math.cos(s.heading));
      if (flat > 4) fwd.set(s.vel.x, s.vel.y * 0.4, s.vel.z);
      side.crossVectors(fwd, up);
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();
      fwd.crossVectors(up, side);
      this.m.makeBasis(side, up, fwd.negate());
      this.qRope.setFromRotationMatrix(this.m);
      this.q.copy(this.qRope);
    } else this.q.setFromAxisAngle(Y, s.heading);
    this.group.quaternion.slerp(this.q, 1 - Math.exp(-dt / (s.mode === 'swing' ? 0.09 : 0.075)));

    this.tilt.position.y = p.y;
    this.tilt.rotation.set(p.lean * DEG, 0, p.bank * DEG);
    this.chest.rotation.set(p.chest * DEG, p.twist * DEG, 0);
    this.head.rotation.set(p.head * DEG - p.lean * DEG * 0.35, -p.twist * DEG, 0);
    this.armL.set(p.armLx, p.armLz, p.foreL);
    this.armR.set(p.armRx, p.armRz, p.foreR);
    this.legL.set(p.legLx, p.legLz, p.shinL);
    this.legR.set(p.legRx, p.legRz, p.shinR);
    this.group.updateMatrixWorld(true);
    (s.side < 0 ? this.armL : this.armR).tip.getWorldPosition(this.hand);

    const fade = smooth((cameraDistance - 0.7) / 0.9);
    this.body.uniforms.uFade.value = fade;
    this.glow.uniforms.uFade.value = fade;
  }
}

const Y = new Vector3(0, 1, 0);
const up = new Vector3();
const fwd = new Vector3();
const side = new Vector3();

class Joint {
  readonly root = new Group();
  readonly mid = new Group();
  readonly tip = new Group();
  constructor(
    parent: Group, x: number, y: number, len: number,
    a: BufferGeometry, b: BufferGeometry, add: (p: Group, g: BufferGeometry) => Mesh,
  ) {
    parent.add(this.root);
    this.root.position.set(x, y, 0);
    add(this.root, a);
    this.root.add(this.mid);
    this.mid.position.y = -len;
    add(this.mid, b);
    this.mid.add(this.tip);
    this.tip.position.y = -len;
  }
  set(x: number, z: number, bend: number): void {
    this.root.rotation.set(x * DEG, 0, z * DEG);
    this.mid.rotation.x = bend * DEG;
  }
}
