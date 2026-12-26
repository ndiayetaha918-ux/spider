/** Uniformes et morceaux de shader communs à tout le décor. */
import { Color, Vector3 } from 'three';
import { cfg } from '../config.ts';

export const shared = {
  uCam: { value: new Vector3() },
  uSky: { value: new Color() },
  uHaze: { value: new Color() },
  uInk: { value: new Color() },
  uLight: { value: new Color() },
  uDark: { value: new Color() },
  uFog: { value: 1 / 420 },
  uTime: { value: 0 },
  /** Taille d'un pixel à 1 m de distance : garde les traits lisibles à toute résolution. */
  uPixel: { value: 0.002 },
};

export function syncColors(): void {
  const c = cfg.colors;
  shared.uSky.value.set(c.skyTop);
  shared.uHaze.value.set(c.haze);
  shared.uInk.value.set(c.ink);
  shared.uLight.value.set(c.wallLight);
  shared.uDark.value.set(c.wallDark);
}

export const ATMOSPHERE = /* glsl */ `
uniform vec3 uCam;
uniform vec3 uSky;
uniform vec3 uHaze;
uniform float uFog;

vec3 skyColor(vec3 dir) {
  float h = clamp(dir.y, 0.0, 1.0);
  return mix(uHaze, uSky, pow(smoothstep(-0.02, 0.6, h), 0.75));
}

// La brume prend la couleur du ciel derrière elle : aucun raccord visible à l'horizon.
vec3 atmosphere(vec3 color, vec3 world, float scale) {
  vec3 v = world - uCam;
  float d = length(v);
  float k = d * uFog * scale;
  float f = 1.0 - exp(-k * k);
  float low = (1.0 - exp(-d * uFog * 0.9)) * exp(-max(world.y, 0.0) / 26.0) * 0.45;
  return mix(color, skyColor(v / max(d, 0.001)), clamp(max(f, low), 0.0, 1.0));
}
`;
