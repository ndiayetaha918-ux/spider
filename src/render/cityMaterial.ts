import { DoubleSide, ShaderMaterial } from 'three';
import { WORLD } from '../config.ts';
import { HALF_X, HALF_Z, PARK_RECT, SHORE } from '../world/city.ts';
import { ATMOSPHERE, shared } from './shared.ts';

/**
 * Façades : boîtes instanciées. Contours encrés, étages et fenêtres sont calculés
 * dans le shader à partir des dimensions réelles : aucun trait ni texture à stocker.
 */
export function facadeMaterial(fogScale = 1): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...shared, uFogScale: { value: fogScale } },
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec3 iSize;
      attribute vec3 iTone;
      varying vec3 vLocal;
      varying vec3 vWorld;
      flat varying vec3 vSize;
      flat varying vec3 vN;
      flat varying vec3 vTone;
      void main() {
        vec3 p = position * iSize;
        vLocal = p;
        vSize = iSize;
        vN = normal;
        vTone = iTone;
        vWorld = p + iPos;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE}
      uniform vec3 uInk;
      uniform vec3 uLight;
      uniform vec3 uDark;
      uniform float uFogScale;
      varying vec3 vLocal;
      varying vec3 vWorld;
      flat varying vec3 vSize;
      flat varying vec3 vN;
      flat varying vec3 vTone; // teinte, graine, genre (0 immeuble, 1 autre)

      float hash(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }
      // Créneau filtré : se fond dans sa moyenne au loin au lieu de scintiller.
      float slot(float x, float a, float b, float w) {
        return smoothstep(a - w, a + w, x) - smoothstep(b - w, b + w, x);
      }

      void main() {
        vec2 uv; vec2 dim; float tone;
        if (vN.y > 0.5) { uv = vLocal.xz; dim = vSize.xz; tone = 1.16; }
        else if (abs(vN.x) > 0.5) { uv = vLocal.zy; dim = vSize.zy; tone = vN.x > 0.0 ? 0.78 : 0.58; }
        else { uv = vLocal.xy; dim = vSize.xy; tone = vN.z > 0.0 ? 0.98 : 0.68; }

        vec2 fw = fwidth(uv);
        float dist = distance(vWorld, uCam);
        vec3 base = mix(uDark, uLight, vTone.x) * tone;

        if (vTone.z < 0.5 && vN.y < 0.5) {
          // Travées entières : une façade ne coupe jamais une fenêtre.
          float bays = max(1.0, floor(dim.x / 3.3));
          vec2 cell = vec2(dim.x / bays, 3.6);
          vec2 g = uv / cell;
          vec2 id = floor(g);
          vec2 f = fract(g);
          vec2 w = max(fw / cell, vec2(0.012));
          float win = slot(f.x, 0.24, 0.76, w.x) * slot(f.y, 0.26, 0.8, w.y);
          float detail = 1.0 - smoothstep(0.25, 0.75, max(w.x, w.y));
          float r = hash(id + vTone.y * 91.7);
          float pane = r > 0.93 ? 1.22 : mix(0.6, 0.76, r);
          float avg = 0.9;
          float slab = slot(f.y, 0.94, 1.0, w.y) * 0.14;
          float k = mix(1.0, pane, win) - slab * (1.0 - win);
          base *= mix(avg, k, detail);
          // Le bas des rues est plus sombre : la hauteur se lit d'un coup d'oeil.
          base *= mix(0.66, 1.0, smoothstep(0.0, 46.0, vWorld.y));
        }

        // Contour encré, d'épaisseur réelle de près et d'au moins un pixel au loin.
        vec2 e = min(uv, dim - uv);
        vec2 w = max(vec2(0.13), fw * 1.1);
        vec2 l = 1.0 - smoothstep(w, w + fw * 1.2 + 0.01, e);
        float ink = max(l.x, l.y) * mix(1.0, 0.3, smoothstep(120.0, 620.0, dist));
        base = mix(base, uInk, ink);

        gl_FragColor = vec4(atmosphere(base, vWorld, uFogScale), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

/** Citernes : volume tourné, trois tons francs. */
export function tankMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...shared },
    side: DoubleSide,
    vertexShader: /* glsl */ `
      attribute vec3 iPos;
      attribute vec3 iSize;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec3 vN;
      void main() {
        vLocal = position;
        vN = normal;
        vWorld = position * iSize + iPos;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE}
      uniform vec3 uInk;
      uniform vec3 uDark;
      varying vec3 vWorld;
      varying vec3 vLocal;
      varying vec3 vN;
      void main() {
        vec3 n = normalize(vN);
        float l = dot(n, normalize(vec3(0.45, 0.35, 0.8)));
        float t = l > 0.45 ? 1.15 : l > -0.1 ? 0.8 : 0.5;
        vec3 c = uDark * t;
        float w = fwidth(vLocal.y);
        float band = min(abs(vLocal.y - 0.28), min(abs(vLocal.y - 0.72), abs(vLocal.y - 0.5)));
        c = mix(uInk, c, smoothstep(0.012, 0.012 + w * 1.5, band));
        gl_FragColor = vec4(atmosphere(c, vWorld, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

const f = (x: number): string => x.toFixed(4);

/** Sol de l'île : chaussées, marquages, trottoirs et parc, peints d'après le damier. */
export function groundMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      varying vec3 vN;
      void main() {
        vN = normal;
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE}
      uniform vec3 uInk;
      uniform vec3 uLight;
      uniform vec3 uDark;
      varying vec3 vWorld;
      varying vec3 vN;

      const vec2 HALF = vec2(${f(HALF_X)}, ${f(HALF_Z)});
      const vec2 PITCH = vec2(${f(WORLD.pitchX)}, ${f(WORLD.pitchZ)});
      const vec2 ROAD = vec2(${f(WORLD.avenueWidth / 2)}, ${f(WORLD.streetWidth / 2)});
      const vec4 PARK = vec4(${f(PARK_RECT.x0)}, ${f(PARK_RECT.z0)}, ${f(PARK_RECT.x1)}, ${f(PARK_RECT.z1)});

      float line(float d, float w, float fw) {
        return 1.0 - smoothstep(w, w + fw * 1.3 + 0.005, abs(d));
      }

      void main() {
        if (vN.y < 0.5) {
          vec3 c = mix(uDark, uInk, 0.55);
          gl_FragColor = vec4(atmosphere(c, vWorld, 1.0), 1.0);
          #include <colorspace_fragment>
          return;
        }
        vec2 p = vWorld.xz;
        vec2 fw = fwidth(p);
        float fade = 1.0 - smoothstep(0.35, 1.6, max(fw.x, fw.y));
        vec3 asphalt = uDark * 0.52;
        vec3 walk = mix(uDark, uLight, 0.3) * 0.82;
        vec3 paint = uLight * 0.95;

        vec2 cell = mod(p + HALF, PITCH);
        vec2 a = min(cell, PITCH - cell);     // distance aux axes : x = avenue, y = rue
        vec2 onRoad = step(a, ROAD);
        vec3 c;

        vec2 q = min(p - PARK.xy, PARK.zw - p);
        float park = min(q.x, q.y);
        vec2 shore = HALF + ${f(SHORE)} - abs(p);
        float rim = min(shore.x, shore.y);

        if (park > 0.0) {
          float patches = step(0.5, fract(floor(p.x / 26.0) * 0.5 + floor(p.y / 26.0) * 0.5));
          c = mix(uDark, uLight, 0.16) * mix(0.8, 0.9, patches);
          c = mix(c, walk, step(park, 4.0));
          c = mix(c, uInk, line(park - 4.0, 0.12, max(fw.x, fw.y)) * fade);
        } else if (onRoad.x + onRoad.y > 0.0) {
          c = asphalt;
          float inter = onRoad.x * onRoad.y;
          float dashes = step(0.45, fract(p.y / 9.0));
          float lanes = max(line(a.x - 5.4, 0.12, fw.x), line(a.x - 10.8, 0.12, fw.x)) * dashes;
          float mid = line(a.x - 0.3, 0.09, fw.x);
          lanes = max(lanes, mid) * onRoad.x * (1.0 - inter) * step(ROAD.y + 6.5, a.y);
          float zebraA = onRoad.x * (1.0 - inter) * step(ROAD.y + 1.0, a.y) * step(a.y, ROAD.y + 4.6) * step(0.5, fract(p.x / 1.5));
          float zebraS = onRoad.y * (1.0 - inter) * step(ROAD.x + 1.0, a.x) * step(a.x, ROAD.x + 4.6) * step(0.5, fract(p.y / 1.5));
          c = mix(c, paint, lanes * 0.55 * fade);
          c = mix(c, paint, max(zebraA, zebraS) * mix(0.25, 0.6, fade));
        } else {
          c = walk;
          vec2 g = abs(fract(p / 2.25) - 0.5);
          float joints = 1.0 - smoothstep(0.0, 0.03 + fw.x, 0.5 - max(g.x, g.y));
          c *= 1.0 - joints * 0.18 * fade;
          vec2 curb = a - ROAD;
          c = mix(c, uInk, max(line(curb.x, 0.16, fw.x), line(curb.y, 0.16, fw.y)) * mix(0.3, 1.0, fade));
        }
        if (rim < 7.0) c = mix(walk, uInk, line(rim - 6.6, 0.2, fw.x));
        gl_FragColor = vec4(atmosphere(c, vWorld, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

export function waterMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      ${ATMOSPHERE}
      uniform vec3 uInk;
      uniform vec3 uDark;
      uniform float uTime;
      varying vec3 vWorld;
      void main() {
        vec2 p = vWorld.xz;
        float w = sin(p.x * 0.09 + uTime * 0.5 + sin(p.y * 0.05) * 2.0) * sin(p.y * 0.13 - uTime * 0.4);
        vec3 c = mix(uInk, uDark, smoothstep(0.55, 0.62, w) * 0.5 + 0.2);
        gl_FragColor = vec4(atmosphere(c, vWorld, 1.0), 1.0);
        #include <colorspace_fragment>
      }`,
  });
}
