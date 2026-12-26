/**
 * Entrées : clavier et souris, manette, tactile. Tout converge vers le même état.
 * Le clavier est lu par position physique (event.code) : ZQSD et WASD marchent sans réglage.
 */
import { cfg } from '../config.ts';
import { clamp } from '../core/math.ts';

export type Device = 'keyboard' | 'gamepad' | 'touch';
export type Action = 'menu' | 'panel' | 'fps' | 'respawn' | 'mute';

const KEYS = {
  forward: ['KeyW', 'ArrowUp'],
  back: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  jump: ['Space'],
  swing: ['ShiftLeft', 'ShiftRight'],
  dive: ['KeyC'],
} as const;

const ACTIONS: Record<string, Action> = {
  KeyP: 'menu', Escape: 'menu', KeyT: 'panel', KeyF: 'fps', KeyR: 'respawn', KeyM: 'mute',
};

export class Input {
  device: Device = 'keyboard';
  moveX = 0;
  moveY = 0;
  swing = false;
  jump = false;
  dive = false;
  /** Rotation de caméra demandée depuis la dernière lecture (rad). */
  lookX = 0;
  lookY = 0;
  /** Faux : les commandes de jeu sont ignorées (menus). */
  enabled = false;

  onAction: (a: Action) => void = () => {};
  onDevice: (d: Device) => void = () => {};
  onLockLost: () => void = () => {};

  /* État tactile, écrit par TouchControls */
  readonly touch = { x: 0, y: 0, swing: false, jump: false, dive: false };

  private readonly down = new Set<string>();
  private readonly buttons = new Set<number>();
  private readonly canvas: HTMLElement;
  private dragging = false;
  private padStart = false;
  /** Le verrouillage du pointeur a été refusé (page intégrée) : on tourne en glissant. */
  lockRefused = false;
  private lockPromise = false;

  constructor(canvas: HTMLElement) {
    this.canvas = canvas;

    addEventListener('keydown', (e) => {
      if (isTyping(e)) return;
      const act = ACTIONS[e.code];
      if (act && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        this.onAction(act);
        return;
      }
      if (!this.enabled) return;
      if (isGameKey(e.code)) {
        e.preventDefault();
        this.down.add(e.code);
        this.use('keyboard');
      }
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.clear());
    document.addEventListener('visibilitychange', () => document.hidden && this.clear());

    canvas.addEventListener('mousedown', (e) => {
      if (!this.enabled) return;
      e.preventDefault();
      this.use('keyboard');
      if (!this.locked && !this.lockRefused) this.lock();
      this.buttons.add(e.button);
      this.dragging = true;
    });
    addEventListener('mouseup', (e) => {
      this.buttons.delete(e.button);
      if (this.buttons.size === 0) this.dragging = false;
    });
    addEventListener('mousemove', (e) => {
      if (!this.enabled) return;
      if (!this.locked && !this.dragging && !this.lockRefused) return;
      // Certains navigateurs envoient un saut aberrant à la prise du pointeur.
      const mx = clamp(e.movementX, -250, 250), my = clamp(e.movementY, -250, 250);
      const k = 0.0023 * cfg.comfort.sensitivity;
      this.lookX += mx * k;
      this.lookY += my * k;
    });
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    document.addEventListener('pointerlockchange', () => {
      if (!this.locked && this.enabled) this.onLockLost();
    });
    // Navigateurs dont requestPointerLock ne renvoie pas de promesse.
    document.addEventListener('pointerlockerror', () => {
      if (!this.lockPromise) this.lockRefused = true;
    });
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  lock(): void {
    if (this.device === 'touch' || this.lockRefused || this.locked) return;
    try {
      const r = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
      this.lockPromise = !!r?.catch;
      r?.catch?.((err: DOMException) => {
        // Refus temporaire juste après Échap : on réessaiera au prochain clic.
        if (/exited/i.test(err?.message ?? '')) return;
        if (['NotAllowedError', 'NotSupportedError', 'SecurityError'].includes(err?.name)) this.lockRefused = true;
      });
    } catch {
      this.lockRefused = true;
    }
  }

  unlock(): void {
    if (this.locked) document.exitPointerLock();
  }

  use(d: Device): void {
    if (this.device === d) return;
    this.device = d;
    this.onDevice(d);
  }

  clear(): void {
    this.down.clear();
    this.buttons.clear();
    this.dragging = false;
    this.lookX = this.lookY = 0;
  }

  /** À appeler une fois par image, avant la physique. */
  poll(dt: number): void {
    const has = (k: keyof typeof KEYS): boolean => KEYS[k].some((c) => this.down.has(c));
    let x = (has('right') ? 1 : 0) - (has('left') ? 1 : 0);
    let y = (has('forward') ? 1 : 0) - (has('back') ? 1 : 0);
    let swing = has('swing') || this.buttons.has(2) || (this.buttons.has(0) && this.device === 'keyboard');
    let jump = has('jump');
    let dive = has('dive');

    x += this.touch.x;
    y += this.touch.y;
    swing ||= this.touch.swing;
    jump ||= this.touch.jump;
    dive ||= this.touch.dive;

    const pad = this.pad();
    if (pad) {
      const [lx, ly] = stick(pad.axes[0], pad.axes[1], 0.16, 1);
      const [rx, ry] = stick(pad.axes[2], pad.axes[3], 0.12, 1.7);
      const pressed = (i: number): boolean => !!pad.buttons[i] && (pad.buttons[i].pressed || pad.buttons[i].value > 0.35);
      const gSwing = pressed(7) || pressed(5);
      const gJump = pressed(0);
      const gDive = pressed(1) || pressed(6);
      if (lx || ly || rx || ry || gSwing || gJump || gDive || pressed(9)) this.use('gamepad');
      x += lx;
      y -= ly;
      swing ||= gSwing;
      jump ||= gJump;
      dive ||= gDive;
      const k = cfg.comfort.sensitivity * dt;
      if (this.enabled) {
        this.lookX += rx * 3.4 * k;
        this.lookY += ry * 2.3 * k;
      }
      const start = pressed(9);
      if (start && !this.padStart) this.onAction('menu');
      this.padStart = start;
    }

    const l = Math.hypot(x, y);
    if (l > 1) { x /= l; y /= l; }
    const on = this.enabled;
    this.moveX = on ? x : 0;
    this.moveY = on ? y : 0;
    this.swing = on && swing;
    this.jump = on && jump;
    this.dive = on && dive;
  }

  takeLook(): [number, number] {
    const r: [number, number] = this.enabled ? [this.lookX, this.lookY] : [0, 0];
    this.lookX = this.lookY = 0;
    return r;
  }

  private pad(): Gamepad | null {
    try {
      for (const p of navigator.getGamepads?.() ?? []) if (p?.connected && p.axes.length >= 4) return p;
    } catch {
      /* Manettes interdites par la page hôte. */
    }
    return null;
  }
}

const isTyping = (e: KeyboardEvent): boolean => {
  const t = e.target as HTMLElement | null;
  if (!t || !t.tagName) return false;
  return t.tagName === 'TEXTAREA' || (t.tagName === 'INPUT' && (t as HTMLInputElement).type === 'text');
};

const isGameKey = (code: string): boolean => Object.values(KEYS).some((l) => (l as readonly string[]).includes(code));

/** Zone morte radiale et courbe de réponse : précis au centre, vif au bord. */
export function stick(x = 0, y = 0, dead: number, power: number): [number, number] {
  const l = Math.hypot(x, y);
  if (l < dead) return [0, 0];
  const k = Math.pow(Math.min(1, (l - dead) / (0.96 - dead)), power) / l;
  return [x * k, y * k];
}
