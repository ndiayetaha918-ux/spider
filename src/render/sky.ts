import { BackSide, Mesh, ShaderMaterial, SphereGeometry } from 'three';
import { ATMOSPHERE, shared } from './shared.ts';

export function makeSky(): Mesh {
  const m = new Mesh(
    new SphereGeometry(1, 24, 12),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      depthTest: false,
      uniforms: { ...shared },
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 10.0, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        ${ATMOSPHERE}
        varying vec3 vDir;
        void main() {
          gl_FragColor = vec4(skyColor(normalize(vDir)), 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  m.frustumCulled = false;
  m.renderOrder = -10;
  return m;
}
