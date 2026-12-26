/**
 * Commandes tactiles : pouce gauche = manche flottant, pouce droit = regard et boutons.
 * Le doigt posé sur CÂBLE peut glisser pour tourner la caméra sans lâcher.
 */
import { cfg } from '../config.ts';
import type { Input } from './input.ts';

const REACH = 58;

export class TouchControls {
  readonly root: HTMLElement;
  private readonly base: HTMLElement;
  private readonly knob: HTMLElement;
  private readonly input: Input;
  private moveId = -1;
  private ox = 0;
  private oy = 0;
  private readonly looks = new Map<number, { x: number; y: number }>();

  constructor(input: Input, parent: HTMLElement) {
    this.input = input;
    this.root = document.createElement('div');
    this.root.className = 'touch';
    this.root.innerHTML = `
      <div class="stick" hidden><i></i></div>
      <button class="tb tb-swing" data-k="swing" aria-label="Câble (maintenir)"><b>Câble</b></button>
      <button class="tb tb-jump" data-k="jump" aria-label="Saut"><b>Saut</b></button>
      <button class="tb tb-dive" data-k="dive" aria-label="Piqué"><b>Piqué</b></button>`;
    parent.append(this.root);
    this.base = this.root.querySelector('.stick')!;
    this.knob = this.base.querySelector('i')!;

    this.root.addEventListener('pointerdown', (e) => this.start(e));
    this.root.addEventListener('pointermove', (e) => this.move(e));
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
      this.root.addEventListener(t, (e) => this.end(e));
    }
    this.root.addEventListener('contextmenu', (e) => e.preventDefault());
    // iOS : empêche le défilement élastique et le zoom pendant le jeu.
    this.root.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
  }

  private readonly held = new Map<number, 'swing' | 'jump' | 'dive'>();

  private start(e: PointerEvent): void {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    this.input.use('touch');
    this.root.setPointerCapture?.(e.pointerId);
    const btn = (e.target as HTMLElement).closest<HTMLElement>('.tb');
    if (btn) {
      const k = btn.dataset.k as 'swing' | 'jump' | 'dive';
      this.held.set(e.pointerId, k);
      btn.classList.add('on');
      this.input.touch[k] = true;
      if (k === 'swing') this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    if (e.clientX < innerWidth * 0.45 && this.moveId < 0) {
      this.moveId = e.pointerId;
      this.ox = e.clientX;
      this.oy = e.clientY;
      this.base.hidden = false;
      this.base.style.transform = `translate(${this.ox}px, ${this.oy}px)`;
      this.knob.style.transform = '';
    } else this.looks.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  private move(e: PointerEvent): void {
    if (e.pointerId === this.moveId) {
      let dx = e.clientX - this.ox, dy = e.clientY - this.oy;
      const l = Math.hypot(dx, dy);
      if (l > REACH) {
        // Le manche suit le pouce : on ne perd jamais le centre.
        this.ox += dx * (1 - REACH / l);
        this.oy += dy * (1 - REACH / l);
        dx *= REACH / l;
        dy *= REACH / l;
        this.base.style.transform = `translate(${this.ox}px, ${this.oy}px)`;
      }
      this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      const k = l < 7 ? 0 : 1 / REACH;
      this.input.touch.x = dx * k;
      this.input.touch.y = -dy * k;
      return;
    }
    const p = this.looks.get(e.pointerId);
    if (!p || !this.input.enabled) return;
    const k = 0.0052 * cfg.comfort.sensitivity;
    this.input.lookX += (e.clientX - p.x) * k;
    this.input.lookY += (e.clientY - p.y) * k;
    p.x = e.clientX;
    p.y = e.clientY;
  }

  private end(e: PointerEvent): void {
    if (e.pointerId === this.moveId) {
      this.moveId = -1;
      this.base.hidden = true;
      this.input.touch.x = this.input.touch.y = 0;
    }
    this.looks.delete(e.pointerId);
    const k = this.held.get(e.pointerId);
    if (k) {
      this.held.delete(e.pointerId);
      if (![...this.held.values()].includes(k)) {
        this.input.touch[k] = false;
        this.root.querySelector(`.tb-${k}`)?.classList.remove('on');
      }
    }
  }

  reset(): void {
    this.moveId = -1;
    this.looks.clear();
    this.held.clear();
    this.base.hidden = true;
    Object.assign(this.input.touch, { x: 0, y: 0, swing: false, jump: false, dive: false });
    this.root.querySelectorAll('.on').forEach((b) => b.classList.remove('on'));
  }
}
