/** Interface : écran titre, commandes, pause, affichage de jeu et panneau de réglage. */
import {
  SCHEMA, cfg, configDiff, getValue, resetConfig, saveConfig, setValue, type ConfigValue, type Param,
} from '../config.ts';
import type { Device } from '../input/input.ts';
import { clamp01 } from '../core/math.ts';
import { QUALITIES, type DisplayPrefs, type QualityName } from '../quality.ts';
import { emblemPath, titleSvg } from './lettering.ts';
import './style.css';

export type Screen = 'title' | 'play' | 'pause';

export interface UiHooks {
  play(): void;
  resume(): void;
  restart(): void;
  quit(): void;
  prefs(p: DisplayPrefs): void;
  panel(open: boolean): void;
}

const CONTROLS: Record<Device, { name: string; rows: [string, string][] }> = {
  keyboard: {
    name: 'Clavier et souris',
    rows: [
      ['{move}', 'Se déplacer'],
      ['Souris', 'Regarder'],
      ['Clic ou Maj, maintenu', "S'accrocher. Relâcher pour partir"],
      ['Espace', 'Sauter, ou lâcher en sautant'],
      ['C, maintenu', 'Piquer'],
      ['P · T · F · R · M', 'Pause · Réglages · Images/s · Départ · Son'],
    ],
  },
  gamepad: {
    name: 'Manette',
    rows: [
      ['Stick gauche', 'Se déplacer'],
      ['Stick droit', 'Regarder'],
      ['RT ou RB, maintenu', "S'accrocher. Relâcher pour partir"],
      ['A', 'Sauter, ou lâcher en sautant'],
      ['B ou LT, maintenu', 'Piquer'],
      ['Start', 'Pause'],
    ],
  },
  touch: {
    name: 'Tactile',
    rows: [
      ['Pouce gauche', 'Se déplacer'],
      ['Glisser à droite', 'Regarder'],
      ['Câble, maintenu', "S'accrocher. Relâcher pour partir"],
      ['Saut', 'Sauter, ou lâcher en sautant'],
      ['Piqué, maintenu', 'Piquer'],
    ],
  },
};

const el = <T extends HTMLElement = HTMLElement>(root: ParentNode, q: string): T => root.querySelector<T>(q)!;

export class Ui {
  screen: Screen = 'title';
  panelOpen = false;
  private readonly root: HTMLElement;
  private readonly hooks: UiHooks;
  private readonly prefs: DisplayPrefs;
  private moveKeys = navigator.language?.startsWith('fr') ? 'Z Q S D' : 'W A S D';
  private device: Device;
  private readonly speed: HTMLElement;
  private readonly flow: HTMLElement;
  private readonly arc: SVGElement;
  private readonly needle: SVGElement;
  private readonly zone: SVGPathElement;
  private readonly fps: HTMLElement;
  private readonly hint: HTMLElement;
  private shownSpeed = -1;
  private hintTimer = 0;
  private zoneKey = '';
  private saveTimer = 0;

  constructor(root: HTMLElement, prefs: DisplayPrefs, hooks: UiHooks) {
    this.root = root;
    this.hooks = hooks;
    this.prefs = prefs;
    this.device = matchMedia('(pointer: coarse)').matches ? 'touch' : 'keyboard';
    root.innerHTML = `
      <div class="hud" aria-hidden="true">
        <div class="speed"><b>0</b><span>km/h</span><i class="flow"><u></u></i></div>
        <svg class="arc" viewBox="-60 -8 120 62">
          <path class="track" d="${arcPath(-62, 62, 44)}"/>
          <path class="zone" d=""/>
          <path class="needle" d="M0 36L3.4 50H-3.4Z"/>
        </svg>
        <p class="hint"></p>
      </div>
      <output class="fps" hidden></output>
      <div class="corner">
        <button data-act="panel" aria-label="Panneau de réglage">Réglages</button>
        <button data-act="pause" aria-label="Pause">Pause</button>
      </div>
      <section class="title">
        <div class="slab">
          <svg class="emblem" viewBox="-52 -52 104 104" aria-hidden="true"><path d="${emblemPath()}"/></svg>
          <h1>${titleSvg()}</h1>
          <p class="stage">Prototype, étape 2 : balancement et caméra dans une ville en blocs gris.</p>
          <div class="controls"></div>
          <button class="go" data-act="play">Jouer</button>
        </div>
      </section>
      <section class="pause" hidden>
        <div class="slab">
          <h2>Pause</h2>
          <button class="go" data-act="resume">Reprendre</button>
          <fieldset><legend>Qualité</legend><div class="seg" id="quality"></div></fieldset>
          <label class="check"><input type="checkbox" id="adaptive"> Résolution adaptative</label>
          <label class="check"><input type="checkbox" id="fps"> Compteur d'images/s</label>
          <div class="sliders" id="comfort"></div>
          <details><summary>Commandes</summary><div class="controls"></div></details>
          <div class="row">
            <button data-act="panel">Tous les réglages</button>
            <button data-act="restart">Retour au départ</button>
            <button data-act="quit">Écran titre</button>
          </div>
        </div>
      </section>
      <aside class="panel" hidden aria-label="Panneau de réglage">
        <header><h2>Réglages</h2><button data-act="panel" aria-label="Fermer">Fermer</button></header>
        <p>Les changements s'appliquent tout de suite. Double-clic sur un nom : valeur d'origine.</p>
        <div class="groups"></div>
        <footer><button data-act="copy">Copier les valeurs modifiées</button><button data-act="reset">Tout remettre à zéro</button></footer>
      </aside>`;

    this.speed = el(root, '.speed b');
    this.flow = el(root, '.flow u');
    this.arc = root.querySelector<SVGElement>('.arc')!;
    this.needle = root.querySelector<SVGElement>('.needle')!;
    this.zone = root.querySelector<SVGPathElement>('.zone')!;
    this.fps = el(root, '.fps');
    this.hint = el(root, '.hint');

    root.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
      if (!b) return;
      b.blur();
      this.act(b.dataset.act!);
    });

    el(root, '#quality').innerHTML = (Object.keys(QUALITIES) as QualityName[])
      .map((q) => `<label><input type="radio" name="quality" value="${q}"><span>${QUALITIES[q].label}</span></label>`).join('');
    root.querySelectorAll<HTMLInputElement>('[name=quality]').forEach((r) => {
      r.checked = r.value === prefs.quality;
      r.addEventListener('change', () => {
        prefs.quality = r.value as QualityName;
        hooks.prefs(prefs);
      });
    });
    this.bindCheck('#adaptive', 'adaptive');
    this.bindCheck('#fps', 'fps');
    this.fps.hidden = !prefs.fps;

    this.buildPanel();
    this.buildComfort();
    this.renderControls();
    void this.detectLayout();
    this.show('title');
  }

  /* ---------------------------------------------------------------- écrans */

  private act(a: string): void {
    if (a === 'play') this.hooks.play();
    else if (a === 'resume') this.hooks.resume();
    else if (a === 'pause') this.hooks.panel(false);
    else if (a === 'restart') this.hooks.restart();
    else if (a === 'quit') this.hooks.quit();
    else if (a === 'panel') this.togglePanel();
    else if (a === 'reset') {
      resetConfig();
      saveConfig();
      this.refreshInputs();
    } else if (a === 'copy') void this.copy();
    if (a === 'pause') this.onPause();
  }

  onPause: () => void = () => {};

  show(s: Screen): void {
    this.screen = s;
    this.root.dataset.screen = s;
    el(this.root, '.title').hidden = s !== 'title';
    el(this.root, '.pause').hidden = s !== 'pause';
    if (s === 'pause') {
      this.togglePanel(false);
      this.refreshInputs();
    }
    if (s === 'pause') el<HTMLButtonElement>(this.root, '.pause .go').focus({ preventScroll: true });
  }

  togglePanel(open = !this.panelOpen): void {
    if (open === this.panelOpen) return;
    this.panelOpen = open;
    el(this.root, '.panel').hidden = !open;
    this.root.classList.toggle('with-panel', open);
    if (open) this.refreshInputs();
    this.hooks.panel(open);
  }

  toggleFps(): void {
    this.prefs.fps = !this.prefs.fps;
    this.fps.hidden = !this.prefs.fps;
    el<HTMLInputElement>(this.root, '#fps').checked = this.prefs.fps;
    this.hooks.prefs(this.prefs);
  }

  setDevice(d: Device): void {
    this.device = d;
    this.root.dataset.device = d;
    this.renderControls();
  }

  private async detectLayout(): Promise<void> {
    try {
      const kb = (navigator as unknown as { keyboard?: { getLayoutMap(): Promise<Map<string, string>> } }).keyboard;
      const map = await kb?.getLayoutMap();
      if (map?.get('KeyW')) {
        this.moveKeys = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((c) => (map.get(c) ?? '').toUpperCase()).join(' ');
        this.renderControls();
      }
    } catch {
      /* Disposition inconnue : on garde celle déduite de la langue. */
    }
  }

  private renderControls(): void {
    this.root.dataset.device = this.device;
    const c = CONTROLS[this.device];
    const html = `<h3>${c.name}</h3><dl>${c.rows
      .map(([k, v]) => `<div><dt>${k.replace('{move}', this.moveKeys)}</dt><dd>${v}</dd></div>`).join('')}</dl>
      ${this.device === 'keyboard' ? '<p>Une manette branchée est reconnue dès que vous touchez un bouton.</p>' : ''}`;
    this.root.querySelectorAll('.controls').forEach((n) => (n.innerHTML = html));
  }

  /* ------------------------------------------------------------------- jeu */

  hud(dt: number, o: { speed: number; flow: number; swinging: boolean; angle: number; quality: number }): void {
    const kmh = Math.round(o.speed * 3.6);
    if (kmh !== this.shownSpeed) {
      this.shownSpeed = kmh;
      this.speed.textContent = String(kmh);
    }
    this.flow.style.transform = `scaleX(${o.flow.toFixed(3)})`;
    this.arc.classList.toggle('on', o.swinging);
    if (o.swinging) {
      const key = `${cfg.release.bestAngle}|${cfg.release.window}`;
      if (key !== this.zoneKey) {
        this.zoneKey = key;
        const a = cfg.release.bestAngle, w = cfg.release.window * 0.62;
        this.zone.setAttribute('d', arcPath(a - w, Math.min(62, a + w), 44));
      }
      const a = Math.max(-62, Math.min(62, o.angle));
      this.needle.setAttribute('transform', `rotate(${(-a).toFixed(1)})`);
      this.arc.classList.toggle('good', o.quality > 0.7);
    }
    if (this.hintTimer > 0) {
      this.hintTimer -= dt;
      if (this.hintTimer <= 0) this.hint.classList.remove('on');
    }
  }

  praise(): void {
    const n = this.speed.parentElement!;
    n.classList.remove('hit');
    void n.offsetWidth;
    n.classList.add('hit');
  }

  say(text: string, seconds = 3.5): void {
    this.hint.textContent = text;
    this.hint.classList.add('on');
    this.hintTimer = seconds;
  }

  stats(text: string): void {
    if (!this.fps.hidden) this.fps.textContent = text;
  }

  /* -------------------------------------------------------------- réglages */

  private bindCheck(q: string, key: 'adaptive' | 'fps'): void {
    const i = el<HTMLInputElement>(this.root, q);
    i.checked = this.prefs[key];
    i.addEventListener('change', () => {
      this.prefs[key] = i.checked;
      this.fps.hidden = !this.prefs.fps;
      this.hooks.prefs(this.prefs);
    });
  }

  private buildPanel(): void {
    const groups = el(this.root, '.groups');
    groups.innerHTML = Object.entries(SCHEMA).map(([g, group], i) => `
      <details ${i === 0 ? 'open' : ''}><summary>${group.label}</summary>
      ${Object.entries(group.params as Record<string, Param>).map(([k, p]) => field(g, k, p, 'p')).join('')}
      </details>`).join('');
    this.bindFields(groups);
  }

  private buildComfort(): void {
    const box = el(this.root, '#comfort');
    box.innerHTML = Object.entries(SCHEMA.comfort.params as Record<string, Param>).map(([k, p]) => field('comfort', k, p, 'c')).join('');
    this.bindFields(box);
  }

  private bindFields(box: HTMLElement): void {
    box.addEventListener('input', (e) => {
      const i = e.target as HTMLInputElement;
      const [g, k] = (i.dataset.path ?? '').split('.');
      if (!k) return;
      const v: ConfigValue = i.type === 'checkbox' ? i.checked : i.type === 'range' ? Number(i.value) : i.value;
      setValue(g, k, v);
      this.refreshOne(g, k);
      clearTimeout(this.saveTimer);
      this.saveTimer = window.setTimeout(saveConfig, 300);
    });
    box.addEventListener('dblclick', (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('.f');
      const i = row?.querySelector<HTMLInputElement>('input');
      if (!i || e.target === i) return;
      const [g, k] = i.dataset.path!.split('.');
      setValue(g, k, (SCHEMA as Record<string, { params: Record<string, Param> }>)[g].params[k].v);
      this.refreshOne(g, k);
      saveConfig();
    });
  }

  private refreshInputs(): void {
    const seen = new Set<string>();
    this.root.querySelectorAll<HTMLInputElement>('[data-path]').forEach((i) => {
      if (seen.has(i.dataset.path!)) return;
      seen.add(i.dataset.path!);
      const [g, k] = i.dataset.path!.split('.');
      this.refreshOne(g, k);
    });
  }

  private refreshOne(g: string, k: string): void {
    const v = getValue(g, k);
    const p = (SCHEMA as Record<string, { params: Record<string, Param> }>)[g].params[k];
    this.root.querySelectorAll<HTMLInputElement>(`[data-path="${g}.${k}"]`).forEach((i) => {
      if (i.type === 'checkbox') i.checked = v as boolean;
      else i.value = String(v);
      const row = i.closest('.f')!;
      row.classList.toggle('changed', v !== p.v);
      const out = row.querySelector('output');
      if (out && p.kind === 'num') {
        out.textContent = format(v as number, p.step) + (p.unit ? ` ${p.unit}` : '');
        i.style.setProperty('--k', `${clamp01(((v as number) - p.min) / (p.max - p.min)) * 100}%`);
      }
    });
  }

  private async copy(): Promise<void> {
    const text = JSON.stringify(configDiff(), null, 2);
    const b = el(this.root, '[data-act=copy]');
    let ok = false;
    try {
      await navigator.clipboard.writeText(text);
      ok = true;
    } catch {
      /* Presse-papiers refusé : on affiche les valeurs à copier à la main. */
    }
    if (!ok) {
      let t = this.root.querySelector<HTMLTextAreaElement>('.panel textarea');
      if (!t) {
        t = document.createElement('textarea');
        t.readOnly = true;
        t.rows = 6;
        t.setAttribute('aria-label', 'Valeurs modifiées');
        b.parentElement!.before(t);
      }
      t.value = text;
      t.select();
    }
    const old = 'Copier les valeurs modifiées';
    b.textContent = ok ? 'Copié' : 'À copier ci-dessus';
    setTimeout(() => (b.textContent = old), 1600);
  }
}

function field(g: string, k: string, p: Param, prefix: string): string {
  const id = `${prefix}-${g}-${k}`;
  const attr = `id="${id}" data-path="${g}.${k}"`;
  if (p.kind === 'bool') return `<div class="f bool"><label for="${id}">${p.label}</label><input type="checkbox" ${attr}></div>`;
  if (p.kind === 'color') return `<div class="f color"><label for="${id}">${p.label}</label><input type="color" ${attr}></div>`;
  return `<div class="f"><label for="${id}">${p.label}</label><output></output>
    <input type="range" ${attr} min="${p.min}" max="${p.max}" step="${p.step}"></div>`;
}

const format = (v: number, step: number): string =>
  v.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: step < 0.1 ? 2 : step < 1 ? 1 : 0 });

/** Arc de cercle centré en haut : 0° = bas, positif = vers la droite (sens de la marche). */
function arcPath(a: number, b: number, r: number): string {
  const p = (deg: number): string => {
    const t = (deg * Math.PI) / 180;
    return `${(Math.sin(t) * r).toFixed(2)} ${(Math.cos(t) * r).toFixed(2)}`;
  };
  return `M${p(a)}A${r} ${r} 0 0 0 ${p(b)}`;
}
