import { readStore, writeStore } from './config.ts';

export type QualityName = 'low' | 'medium' | 'high';

export interface Quality {
  label: string;
  pixelRatio: number;
  viewDistance: number;
  detailDistance: number;
}

export const QUALITIES: Record<QualityName, Quality> = {
  low: { label: 'Bas', pixelRatio: 1.25, viewDistance: 460, detailDistance: 130 },
  medium: { label: 'Moyen', pixelRatio: 1.5, viewDistance: 760, detailDistance: 260 },
  high: { label: 'Haut', pixelRatio: 2, viewDistance: 1150, detailDistance: 420 },
};

const KEY = 'blackspider.affichage.v1';

export interface DisplayPrefs {
  quality: QualityName;
  adaptive: boolean;
  fps: boolean;
  seenControls: boolean;
}

export function loadPrefs(): DisplayPrefs {
  const prefs: DisplayPrefs = { quality: 'medium', adaptive: true, fps: false, seenControls: false };
  try {
    const saved = JSON.parse(readStore(KEY) ?? '{}') as Partial<DisplayPrefs>;
    if (saved.quality && saved.quality in QUALITIES) prefs.quality = saved.quality;
    if (typeof saved.adaptive === 'boolean') prefs.adaptive = saved.adaptive;
    if (typeof saved.fps === 'boolean') prefs.fps = saved.fps;
    prefs.seenControls = saved.seenControls === true;
  } catch {
    /* Préférences illisibles : valeurs par défaut. */
  }
  return prefs;
}

export function savePrefs(p: DisplayPrefs): void {
  writeStore(KEY, JSON.stringify(p));
}

/** Mesure des images/s et résolution adaptative. */
export class FrameMeter {
  fps = 0;
  /** Durée d'image dépassée par 1 % des images, en ms. */
  worst = 0;
  scale = 1;
  private readonly times = new Float32Array(240);
  private i = 0;
  private n = 0;
  private acc = 0;
  private slow = 0;
  private quick = 0;
  /** Images/s juste avant la dernière baisse de résolution, 0 si aucune à juger. */
  private before = 0;
  private hold = 0;

  /** Retourne vrai si l'échelle de rendu vient de changer. */
  tick(ms: number, adaptive: boolean): boolean {
    this.times[this.i] = ms;
    this.i = (this.i + 1) % this.times.length;
    this.n = Math.min(this.n + 1, this.times.length);
    this.acc += ms;
    if (this.acc < 500) return false;
    this.acc = 0;
    const t = Array.from(this.times.subarray(0, this.n));
    const mean = t.reduce((a, b) => a + b, 0) / t.length;
    this.fps = 1000 / mean;
    t.sort((a, b) => b - a);
    this.worst = t[Math.floor(t.length * 0.01)];
    if (!adaptive) {
      const changed = this.scale !== 1;
      this.scale = 1;
      return changed;
    }
    const recent = 1000 / this.recent();
    if (this.hold > 0) {
      this.hold--;
      return false;
    }
    this.slow = recent < 52 ? this.slow + 1 : 0;
    this.quick = recent > 58 ? this.quick + 1 : 0;
    if (this.slow >= 3 && this.scale > 0.55) {
      this.slow = 0;
      if (this.before > 0 && recent < this.before * 1.05) {
        // Baisser n'a rien changé : la limite est ailleurs (écran à 30 Hz, économie d'énergie,
        // processeur). On rend la netteté et on n'y touche plus pendant une minute.
        this.scale = Math.min(1, this.scale + 0.15);
        this.before = 0;
        this.hold = 120;
        return true;
      }
      this.before = recent;
      this.scale = Math.max(0.55, this.scale - 0.15);
      return true;
    }
    if (recent >= 52) this.before = 0;
    // Remontée prudente : une seule marche toutes les six secondes.
    if (this.quick >= 12 && this.scale < 1) {
      this.scale = Math.min(1, this.scale + 0.08);
      this.quick = 0;
      return true;
    }
    return false;
  }

  private recent(): number {
    let s = 0;
    const k = Math.min(30, this.n);
    for (let j = 1; j <= k; j++) s += this.times[(this.i - j + this.times.length) % this.times.length];
    return s / k;
  }
}
