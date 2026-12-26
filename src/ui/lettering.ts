/** Titre et emblème dessinés par le code : lettrage anguleux et fissure à huit branches. */
import { rng } from '../core/math.ts';

const GLYPHS: Record<string, [number, string]> = {
  B: [4, 'M0 6V0H3L4 1V2L3 3H0M3 3L4 4V5L3 6H0'],
  L: [3.4, 'M0 0V6H3.4'],
  A: [4, 'M0 6V1.6L2 0L4 1.6V6M0 4H4'],
  C: [3.8, 'M3.8 1L2.8 0H1L0 1V5L1 6H2.8L3.8 5'],
  K: [4, 'M0 0V6M4 0L0 3.6M1.5 2.3L4 6'],
  S: [3.8, 'M3.8 .9L2.9 0H1L0 .9V2.1L1 3H2.8L3.8 3.9V5.1L2.8 6H.9L0 5.1'],
  P: [3.8, 'M0 6V0H2.8L3.8 1V2.6L2.8 3.6H0'],
  I: [0, 'M0 0V6'],
  D: [4, 'M0 0H2.6L4 1.4V4.6L2.6 6H0Z'],
  E: [3.4, 'M3.4 0H0V6H3.4M0 3H2.7'],
  R: [3.9, 'M0 6V0H2.8L3.8 1V2.4L2.8 3.4H0M1.9 3.4L3.9 6'],
};

function word(text: string, y: number): { path: string; width: number } {
  let x = 0;
  let out = '';
  for (const ch of text) {
    const [w, d] = GLYPHS[ch];
    out += `<path d="${d}" transform="translate(${x.toFixed(2)} ${y})"/>`;
    x += w + 1.85;
  }
  return { path: out, width: x - 1.85 };
}

export function titleSvg(): string {
  const a = word('BLACK', 0);
  const b = word('SPIDER', 8.3);
  const w = Math.max(a.width, b.width) + 3.6;
  return `<svg class="lettering" viewBox="-1.2 -1 ${w.toFixed(1)} 16.4" role="img" aria-label="Black Spider">
    <g transform="skewX(-9) translate(2 0)" fill="none" stroke-width="1.28" stroke-linejoin="miter" stroke-miterlimit="3">
      <g class="l1">${a.path}</g><g class="l2">${b.path}</g>
    </g></svg>`;
}

/** Fissure à huit branches : éclats irréguliers, tirés d'une graine fixe. */
export function emblemPath(): string {
  const r = rng(812);
  let d = '';
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 - Math.PI / 2 + (r() - 0.5) * 0.22;
    const len = 34 + r() * 14;
    const kink = (r() - 0.5) * 0.5;
    const p = (rad: number, ang: number): string => `${(Math.cos(ang) * rad).toFixed(1)} ${(Math.sin(ang) * rad).toFixed(1)}`;
    d += `M${p(5, a - 0.6)}L${p(len * 0.5, a + kink - 0.09)}L${p(len, a + kink * 0.3)}L${p(len * 0.46, a + kink + 0.12)}L${p(5, a + 0.6)}Z`;
  }
  return d;
}
