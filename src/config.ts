/**
 * TOUS les réglages du jeu sont ici, et nulle part ailleurs.
 *
 * - `SCHEMA` décrit chaque réglage : valeur par défaut, bornes, pas, libellé.
 *   Le panneau de réglage en jeu (touche T) est généré à partir de ce schéma.
 * - `cfg` contient les valeurs vivantes, lues directement par la boucle de jeu.
 *
 * Pour changer une valeur par défaut : modifier le premier argument de `n(...)`.
 * Unités : mètres, secondes, radians sauf mention contraire.
 */

export interface NumParam {
  kind: 'num';
  v: number;
  min: number;
  max: number;
  step: number;
  label: string;
  unit: string;
}
export interface BoolParam {
  kind: 'bool';
  v: boolean;
  label: string;
}
export interface ColorParam {
  kind: 'color';
  v: string;
  label: string;
}
export type Param = NumParam | BoolParam | ColorParam;

const n = (v: number, min: number, max: number, step: number, label: string, unit = ''): NumParam => ({
  kind: 'num', v, min, max, step, label, unit,
});
const b = (v: boolean, label: string): BoolParam => ({ kind: 'bool', v, label });
const c = (v: string, label: string): ColorParam => ({ kind: 'color', v, label });

/** Constantes de génération : les changer modifie la ville elle-même. */
export const WORLD = {
  seed: 1947,
  /** Nombre de pâtés de maisons : est-ouest, nord-sud. */
  blocksX: 9,
  blocksZ: 48,
  /** Pas du damier, chaussée et trottoirs compris. */
  pitchX: 130,
  pitchZ: 78,
  avenueWidth: 32,
  streetWidth: 21,
  sidewalk: 4.5,
  /** Un bloc de chargement = chunkX x chunkZ pâtés de maisons. */
  chunkX: 2,
  chunkZ: 4,
  waterLevel: -4,
} as const;

/** Pas fixe de la physique. */
export const STEP = 1 / 120;

export const SCHEMA = {
  swing: {
    label: 'Balancement',
    params: {
      gravity: n(27, 8, 60, 0.5, 'Gravité', 'm/s²'),
      gravityDown: n(1.12, 0.6, 2, 0.01, 'Gravité en descente', 'x'),
      gravityUp: n(0.84, 0.4, 1.5, 0.01, 'Gravité en montée', 'x'),
      pump: n(10, 0, 40, 0.5, "Élan donné par l'avant", 'm/s²'),
      turn: n(2.1, 0, 6, 0.1, 'Maniabilité en virage', 'rad/s'),
      cruise: n(34, 15, 90, 1, 'Vitesse de croisière', 'm/s'),
      maxSpeed: n(62, 30, 140, 1, 'Vitesse maximale', 'm/s'),
      drag: n(1.5, 0, 4, 0.05, 'Frein au-delà de la croisière', '1/s'),
      attachKeep: n(0.86, 0, 1, 0.01, "Vitesse gardée à l'accroche"),
      attachKick: n(5, 0, 20, 0.5, "Impulsion à l'accroche", 'm/s'),
      autoChain: b(true, 'Enchaîner si le câble reste maintenu'),
    },
  },
  rope: {
    label: 'Câble',
    params: {
      min: n(9, 4, 30, 1, 'Longueur minimale', 'm'),
      max: n(95, 30, 160, 1, 'Portée maximale', 'm'),
      ideal: n(50, 15, 90, 1, 'Longueur visée', 'm'),
      reel: n(17, 0, 50, 0.5, "Vitesse d'enroulement", 'm/s'),
      reelRatio: n(0.9, 0.5, 1, 0.01, "Part de longueur gardée"),
      groundClearance: n(4.5, 1, 20, 0.5, 'Marge au-dessus du sol', 'm'),
      retry: n(0.16, 0, 0.6, 0.01, 'Délai avant nouveau câble', 's'),
    },
  },
  release: {
    label: 'Lâcher',
    params: {
      bestAngle: n(36, 10, 80, 1, 'Angle idéal', '°'),
      window: n(24, 5, 60, 1, 'Tolérance', '°'),
      boost: n(9, 0, 30, 0.5, 'Gain de vitesse maximal', 'm/s'),
      lift: n(3, 0, 20, 0.5, 'Gain de hauteur', 'm/s'),
      jumpLift: n(6, 0, 20, 0.5, 'Saut au lâcher', 'm/s'),
      flowGain: n(0.25, 0, 1, 0.05, 'Élan gagné par lâcher réussi'),
      flowSpeed: n(15, 0, 50, 1, "Croisière en plus à plein élan", 'm/s'),
      flowDecay: n(0.045, 0, 1, 0.01, "Perte d'élan", '1/s'),
    },
  },
  aim: {
    label: 'Visée assistée',
    params: {
      ahead: n(1, 0, 3, 0.05, "Priorité à l'avant"),
      camera: n(0.7, 0, 3, 0.05, 'Priorité au regard'),
      alternate: n(0.22, 0, 1, 0.01, 'Alternance gauche, droite'),
      elevation: n(50, 20, 80, 1, 'Élévation idéale', '°'),
      lane: n(1, 0, 2, 0.05, 'Maintien dans la rue'),
      minRise: n(7, 2, 30, 0.5, "Hauteur mini de l'accroche", 'm'),
    },
  },
  move: {
    label: 'Sol et air',
    params: {
      run: n(12.5, 4, 30, 0.5, 'Vitesse de course', 'm/s'),
      accel: n(62, 10, 160, 1, 'Accélération au sol', 'm/s²'),
      brake: n(48, 10, 160, 1, 'Freinage au sol', 'm/s²'),
      slide: n(17, 2, 80, 1, "Freinage de l'élan à l'atterrissage", 'm/s²'),
      jump: n(16.5, 5, 40, 0.5, 'Impulsion de saut', 'm/s'),
      airGravityUp: n(0.82, 0.3, 1.5, 0.01, 'Gravité en montée (air)', 'x'),
      airAccel: n(17, 0, 60, 1, 'Contrôle en air', 'm/s²'),
      airTurn: n(1.5, 0, 6, 0.1, 'Virage en air', 'rad/s'),
      terminal: n(58, 20, 120, 1, 'Chute maximale', 'm/s'),
      dive: n(1.9, 1, 4, 0.05, 'Gravité en piqué', 'x'),
      coyote: n(0.13, 0, 0.4, 0.01, 'Tolérance de saut au bord', 's'),
      jumpBuffer: n(0.14, 0, 0.4, 0.01, 'Mémoire de saut', 's'),
    },
  },
  wall: {
    label: 'Façades (provisoire)',
    params: {
      avoidTime: n(0.55, 0, 1.5, 0.05, 'Anticipation des façades', 's'),
      avoidForce: n(1, 0, 3, 0.05, 'Force de déviation'),
      redirect: n(0.4, 0, 1, 0.05, 'Choc converti en montée'),
      kickOut: n(11, 0, 30, 0.5, 'Saut de façade : écart', 'm/s'),
      kickUp: n(15, 0, 30, 0.5, 'Saut de façade : hauteur', 'm/s'),
    },
  },
  camera: {
    label: 'Caméra',
    params: {
      distGround: n(5.6, 2, 15, 0.1, 'Recul au sol', 'm'),
      distAir: n(7.2, 2, 20, 0.1, 'Recul en air', 'm'),
      distSwing: n(8, 2, 20, 0.1, 'Recul en balancement', 'm'),
      distSpeed: n(3, 0, 12, 0.1, 'Recul ajouté par la vitesse', 'm'),
      height: n(0.95, -1, 4, 0.05, 'Hauteur du pivot', 'm'),
      fov: n(62, 40, 90, 1, 'Champ de vision', '°'),
      fovSpeed: n(25, 0, 50, 1, 'Ouverture par la vitesse', '°'),
      side: n(1.7, 0, 5, 0.1, 'Décalage opposé au câble', 'm'),
      tilt: n(6.5, 0, 20, 0.5, 'Inclinaison maximale', '°'),
      follow: n(10, 3, 30, 0.5, 'Raideur du suivi', '1/s'),
      recenter: n(1.5, 0, 5, 0.1, 'Recentrage automatique', '1/s'),
      street: n(0.8, 0, 4, 0.1, 'Alignement sur la rue', '1/s'),
      recenterDelay: n(0.9, 0, 4, 0.1, 'Délai avant recentrage', 's'),
      radius: n(0.42, 0.2, 1, 0.02, 'Marge avec les murs', 'm'),
    },
  },
  comfort: {
    label: 'Confort',
    params: {
      shake: n(1, 0, 1, 0.05, 'Tremblements'),
      tilt: n(1, 0, 1, 0.05, 'Inclinaison'),
      fov: n(1, 0, 1, 0.05, 'Effet de vitesse sur le champ'),
      streaks: n(1, 0, 1, 0.05, 'Traits de vitesse'),
      sensitivity: n(1, 0.2, 3, 0.05, 'Sensibilité du regard'),
      invertY: b(false, 'Inverser le regard vertical'),
      volume: n(0.6, 0, 1, 0.05, 'Volume'),
    },
  },
  colors: {
    label: 'Couleurs',
    params: {
      hero: c('#0d0e16', 'Combinaison'),
      visor: c('#6dff4a', 'Visière'),
      seam: c('#8a4dff', 'Coutures'),
      rope: c('#b18cff', 'Câble'),
      ropeReady: c('#7dff4f', 'Câble, bon moment'),
      wallLight: c('#8f95a6', 'Façades claires'),
      wallDark: c('#3a3e50', 'Façades sombres'),
      ink: c('#0b0c14', 'Contours'),
      skyTop: c('#141627', 'Ciel, haut'),
      haze: c('#6f7690', 'Brume'),
    },
  },
} satisfies Record<string, { label: string; params: Record<string, Param> }>;

type Schema = typeof SCHEMA;
type ValueOf<P> = P extends NumParam ? number : P extends BoolParam ? boolean : string;
export type Config = {
  -readonly [G in keyof Schema]: {
    -readonly [K in keyof Schema[G]['params']]: ValueOf<Schema[G]['params'][K]>;
  };
};

function defaults(): Config {
  const out: Record<string, Record<string, unknown>> = {};
  for (const [g, group] of Object.entries(SCHEMA)) {
    const target: Record<string, unknown> = (out[g] = {});
    for (const [k, p] of Object.entries(group.params as Record<string, Param>)) target[k] = p.v;
  }
  return out as unknown as Config;
}

export const cfg: Config = defaults();

/* Accès générique, utilisé par le panneau de réglage. */

export type ConfigValue = number | boolean | string;
const STORE = 'blackspider.reglages.v1';
const listeners = new Set<() => void>();
const live = cfg as unknown as Record<string, Record<string, ConfigValue>>;

export function paramOf(group: string, key: string): Param | undefined {
  const g = (SCHEMA as Record<string, { params: Record<string, Param> }>)[group];
  return g?.params[key];
}

export function getValue(group: string, key: string): ConfigValue {
  return live[group][key];
}

export function setValue(group: string, key: string, value: ConfigValue): void {
  const p = paramOf(group, key);
  if (!p || typeof value !== typeof p.v) return;
  if (p.kind === 'num') {
    if (!Number.isFinite(value as number)) return;
    value = Math.min(p.max, Math.max(p.min, value as number));
  }
  if (p.kind === 'color' && !/^#[0-9a-f]{6}$/i.test(value as string)) return;
  live[group][key] = value;
  for (const l of listeners) l();
}

/** Seuls les écarts aux valeurs par défaut sont retenus. */
export function configDiff(): Record<string, Record<string, ConfigValue>> {
  const out: Record<string, Record<string, ConfigValue>> = {};
  for (const [g, group] of Object.entries(SCHEMA)) {
    for (const [k, p] of Object.entries(group.params as Record<string, Param>)) {
      if (live[g][k] !== p.v) (out[g] ??= {})[k] = live[g][k];
    }
  }
  return out;
}

export function applyDiff(diff: unknown): void {
  if (!diff || typeof diff !== 'object') return;
  for (const [g, values] of Object.entries(diff as Record<string, unknown>)) {
    if (!values || typeof values !== 'object') continue;
    for (const [k, v] of Object.entries(values as Record<string, ConfigValue>)) setValue(g, k, v);
  }
}

export function resetConfig(): void {
  const d = defaults() as unknown as Record<string, Record<string, ConfigValue>>;
  for (const g of Object.keys(d)) Object.assign(live[g], d[g]);
  for (const l of listeners) l();
}

export function onConfigChange(fn: () => void): void {
  listeners.add(fn);
}

export function saveConfig(): void {
  writeStore(STORE, JSON.stringify(configDiff()));
}

export function loadConfig(): void {
  const raw = readStore(STORE);
  if (!raw) return;
  try {
    applyDiff(JSON.parse(raw));
  } catch {
    /* Réglages illisibles : on garde les valeurs par défaut. */
  }
}

/* Le stockage local peut être absent ou refusé (navigation privée, page intégrée). */
export function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
export function writeStore(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Sans stockage, les réglages durent le temps de la partie. */
  }
}
