import ms from 'milsymbol';
import type { Affiliation } from '@bse/shared';
import type { IconCategory, IconEntry } from './catalog';

/*
 * Symboles ajoutés au catalogue fourni (D89, demande du propriétaire) : les
 * symboles OTAN qui manquent dans assets/icons, dessinés par milsymbol (APP-6 /
 * 2525, déjà utilisé pour les joueurs), et les tâches tactiques (missions),
 * tracées au canvas d'après leur forme réglementaire. Rien n'est inventé : chaque
 * symbole OTAN vient de son code SIDC normalisé.
 *
 * Un fichier généré s'écrit « gen:<clé>:<affiliation> » ; iconUrl le résout en
 * PNG (data:) à la première demande. Un PNG et non un SVG : un SVG dessiné dans
 * un canvas peut le « salir » sur Safari, et la carte relit les pixels.
 */

const AFFILIATIONS: Affiliation[] = ['friend', 'hostile', 'neutral', 'unknown'];

interface NatoDef {
  key: string;
  category: IconCategory;
  /** Code SIDC de l'ami ; l'affiliation y est remplacée. */
  sidc: string;
  label: string;
}

/** Symboles OTAN absents des fichiers fournis (vérifiés un par un au rendu). */
export const NATO_SYMBOLS: readonly NatoDef[] = [
  { key: 'nato-airborne', category: 'units', sidc: 'SFGPUCIA---', label: 'Airborne' },
  { key: 'nato-air-assault', category: 'units', sidc: 'SFGPUCIS---', label: 'Air assault' },
  { key: 'nato-armored-reco', category: 'units', sidc: 'SFGPUCRVA--', label: 'Armored reconnaissance' },
  { key: 'nato-armor', category: 'units', sidc: 'SFGPUCA----', label: 'Armor' },
  { key: 'nato-sof', category: 'units', sidc: 'SFFP-------', label: 'Special operations forces' },
  { key: 'nato-eod', category: 'units', sidc: '10031000001408000000', label: 'Explosive ordnance disposal' },
  { key: 'nato-artillery', category: 'units', sidc: 'SFGPUCF----', label: 'Field artillery' },
  { key: 'nato-artillery-observer', category: 'units', sidc: '10031000001304000000', label: 'Artillery observer' },
  { key: 'nato-air-defense', category: 'units', sidc: 'SFGPUCD----', label: 'Air defense' },
  { key: 'nato-aviation', category: 'units', sidc: 'SFGPUCV----', label: 'Aviation' },
  { key: 'nato-tank', category: 'vehicles', sidc: 'SFGPEVAT---', label: 'Tank' },
  { key: 'nato-apc', category: 'vehicles', sidc: 'SFGPEVAA---', label: 'Armored personnel carrier' },
  { key: 'nato-ifv', category: 'vehicles', sidc: 'SFGPEVAI---', label: 'Infantry fighting vehicle' },
  { key: 'nato-utility-vehicle', category: 'vehicles', sidc: 'SFGPEVU----', label: 'Utility vehicle' },
  { key: 'nato-truck', category: 'vehicles', sidc: 'SFGPEVUL---', label: 'Truck' },
  { key: 'nato-ambulance', category: 'vehicles', sidc: 'SFGPEVUA---', label: 'Ambulance' },
  { key: 'nato-engineer-vehicle', category: 'vehicles', sidc: 'SFGPEVE----', label: 'Engineer vehicle' },
  { key: 'nato-helicopter', category: 'vehicles', sidc: 'SFAPMH-----', label: 'Helicopter' },
  { key: 'nato-heavy-mg', category: 'equipment', sidc: 'SFGPEWRH---', label: 'Heavy machine gun' },
  { key: 'nato-light-mg', category: 'equipment', sidc: 'SFGPEWRL---', label: 'Light machine gun' },
  { key: 'nato-grenade-launcher', category: 'equipment', sidc: 'SFGPEWZL---', label: 'Grenade launcher' },
  { key: 'nato-rocket-launcher', category: 'equipment', sidc: 'SFGPEWTL---', label: 'Antitank rocket launcher' },
  { key: 'nato-at-missile', category: 'equipment', sidc: 'SFGPEWMAT--', label: 'Antitank missile' },
  { key: 'nato-at-gun', category: 'equipment', sidc: 'SFGPEWGL---', label: 'Antitank gun' },
  { key: 'nato-mortar-tube', category: 'equipment', sidc: 'SFGPEWOL---', label: 'Mortar' },
  { key: 'nato-howitzer', category: 'equipment', sidc: 'SFGPEWHL---', label: 'Howitzer' },
  { key: 'nato-mlrs', category: 'equipment', sidc: 'SFGPEWXL---', label: 'Multiple rocket launcher' },
  { key: 'nato-sam', category: 'equipment', sidc: 'SFGPEWMS---', label: 'Surface-to-air missile' },
  { key: 'nato-flamethrower', category: 'equipment', sidc: 'SFGPEWDL---', label: 'Flame thrower' },
  { key: 'nato-mine', category: 'equipment', sidc: 'SFGPEXM----', label: 'Mine' },
  { key: 'nato-ied', category: 'equipment', sidc: 'SFGPEXI----', label: 'IED' },
];

/** SIDC pour une affiliation : lettre 2 (2525C) ou chiffre 4 (APP-6D, 20 chiffres). */
export function sidcFor(sidc: string, affiliation: Affiliation): string {
  if (/^\d{20}$/.test(sidc)) {
    const d = { friend: '3', hostile: '6', neutral: '4', unknown: '1' }[affiliation];
    return sidc.slice(0, 3) + d + sidc.slice(4);
  }
  const c = { friend: 'F', hostile: 'H', neutral: 'N', unknown: 'U' }[affiliation];
  return sidc[0] + c + sidc.slice(2);
}

/* ---------- Tâches tactiques (missions) ---------- */

type Ctx = CanvasRenderingContext2D;
const W = 120;
const H = 80;

const line = (c: Ctx, pts: Array<[number, number]>, dash: number[] = []) => {
  c.setLineDash(dash);
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.stroke();
  c.setLineDash([]);
};
/** Pointe de flèche au bout (x, y), orientée selon l'angle a. */
const head = (c: Ctx, x: number, y: number, a: number, s = 9) => {
  line(c, [
    [x - s * Math.cos(a - 0.5), y - s * Math.sin(a - 0.5)],
    [x, y],
    [x - s * Math.cos(a + 0.5), y - s * Math.sin(a + 0.5)],
  ]);
};
/** Lettre de la tâche, sur un fond qui coupe le trait. */
const letter = (c: Ctx, t: string, x: number, y: number) => {
  c.save();
  c.font = 'bold 15px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.globalCompositeOperation = 'destination-out';
  c.fillRect(x - 7, y - 8, 14, 16);
  c.restore();
  c.save();
  c.font = 'bold 15px sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillStyle = c.strokeStyle;
  c.fillText(t, x, y + 1);
  c.restore();
};
/** Arc de cercle autour du centre, de a0 à a1 (sens horaire). */
const arc = (c: Ctx, a0: number, a1: number, r = 28) => {
  c.beginPath();
  c.arc(60, 40, r, a0, a1);
  c.stroke();
};
const at = (a: number, r = 28): [number, number] => [60 + r * Math.cos(a), 40 + r * Math.sin(a)];

/** Forme de chaque tâche (APP-6, symboles de tâches tactiques). */
const MISSIONS: Record<string, { label: string; draw: (c: Ctx) => void }> = {
  'task-seize': {
    label: 'Seize',
    draw: (c) => {
      c.beginPath();
      c.arc(16, 18, 6, 0, 2 * Math.PI);
      c.stroke();
      c.beginPath();
      c.moveTo(22, 20);
      c.quadraticCurveTo(80, 18, 96, 64);
      c.stroke();
      head(c, 96, 64, Math.atan2(64 - 18, 96 - 80));
      letter(c, 'S', 66, 28);
    },
  },
  'task-secure': {
    label: 'Secure',
    draw: (c) => {
      const a0 = -0.9;
      const a1 = a0 + 2 * Math.PI - 0.7;
      arc(c, a0, a1);
      const [x, y] = at(a1);
      head(c, x, y, a1 + Math.PI / 2);
      letter(c, 'S', ...at(0.5));
    },
  },
  'task-occupy': {
    label: 'Occupy',
    draw: (c) => {
      const a0 = -0.9;
      const a1 = a0 + 2 * Math.PI - 0.7;
      arc(c, a0, a1);
      const [x, y] = at(a1);
      line(c, [[x - 6, y - 6], [x + 6, y + 6]]);
      line(c, [[x - 6, y + 6], [x + 6, y - 6]]);
      letter(c, 'O', ...at(0.5));
    },
  },
  'task-clear': {
    label: 'Clear',
    draw: (c) => {
      line(c, [[102, 10], [102, 70]]);
      for (const y of [18, 40, 62]) {
        line(c, [[16, y], [100, y]]);
        head(c, 100, y, 0, 8);
      }
      letter(c, 'C', 58, 40);
    },
  },
  'task-destroy': {
    label: 'Destroy',
    draw: (c) => {
      line(c, [[14, 14], [106, 66]]);
      line(c, [[14, 66], [106, 14]]);
      letter(c, 'D', 60, 40);
    },
  },
  'task-neutralize': {
    label: 'Neutralize',
    draw: (c) => {
      line(c, [[14, 14], [106, 66]]);
      line(c, [[14, 66], [106, 14]], [8, 6]);
      letter(c, 'N', 60, 40);
    },
  },
  'task-block': {
    label: 'Block',
    draw: (c) => {
      line(c, [[14, 40], [96, 40]]);
      line(c, [[96, 12], [96, 68]]);
      letter(c, 'B', 55, 40);
    },
  },
  'task-fix': {
    label: 'Fix',
    draw: (c) => {
      const pts: Array<[number, number]> = [[22, 40], [32, 40]];
      for (let i = 0; i < 8; i++) pts.push([36 + i * 7, i % 2 ? 50 : 30]);
      pts.push([92, 40], [104, 40]);
      line(c, pts);
      head(c, 104, 40, 0, 8);
      letter(c, 'F', 12, 40);
    },
  },
  'task-isolate': {
    label: 'Isolate',
    draw: (c) => {
      const a0 = 0.35;
      const a1 = a0 + 2 * Math.PI - 0.7;
      arc(c, a0, a1);
      const [x, y] = at(a1);
      head(c, x, y, a1 + Math.PI / 2);
      // Petits triangles tournés vers l'intérieur.
      for (let k = 1; k < 7; k++) {
        const a = a0 + (k * (a1 - a0)) / 7;
        line(c, [at(a - 0.14), at(a, 20), at(a + 0.14)]);
      }
      letter(c, 'I', ...at(0, 28));
    },
  },
  'task-breach': {
    label: 'Breach',
    draw: (c) => {
      line(c, [[104, 14], [22, 14], [22, 66], [104, 66]]);
      line(c, [[104, 14], [110, 20]]);
      line(c, [[104, 66], [110, 60]]);
      letter(c, 'B', 22, 40);
    },
  },
  'task-bypass': {
    label: 'Bypass',
    draw: (c) => {
      line(c, [[104, 14], [22, 14], [22, 66], [104, 66]]);
      head(c, 106, 14, 0, 8);
      head(c, 106, 66, 0, 8);
      letter(c, 'B', 22, 40);
    },
  },
  'task-support-by-fire': {
    label: 'Support by fire',
    draw: (c) => {
      line(c, [[16, 66], [30, 52], [90, 52], [104, 66]]);
      line(c, [[30, 52], [24, 16]]);
      head(c, 24, 16, Math.atan2(-36, -6), 8);
      line(c, [[90, 52], [96, 16]]);
      head(c, 96, 16, Math.atan2(-36, 6), 8);
    },
  },
  'task-attack-by-fire': {
    label: 'Attack by fire',
    draw: (c) => {
      line(c, [[16, 66], [30, 52], [90, 52], [104, 66]]);
      line(c, [[60, 52], [60, 14]]);
      head(c, 60, 14, -Math.PI / 2, 8);
    },
  },
};

export const MISSION_KEYS = Object.keys(MISSIONS);

/** Entrées générées du catalogue (sans rien dessiner : les images viennent à la demande). */
export function generatedEntries(): IconEntry[] {
  const nato = NATO_SYMBOLS.map((d) => ({
    key: d.key,
    label: d.label,
    kind: 'unit' as const,
    category: d.category,
    files: Object.fromEntries(AFFILIATIONS.map((a) => [a, `gen:${d.key}:${a}`])),
  }));
  const missions = Object.entries(MISSIONS).map(([key, m]) => ({ key, label: m.label, kind: 'mission' as const, category: 'missions' as const, files: { friend: `gen:${key}:friend` } }));
  return [...nato, ...missions];
}

const cache = new Map<string, string>();

/** Image (PNG en data:) d'un fichier « gen:… » ; chaîne vide si l'appareil ne sait pas dessiner. */
export function generatedUrl(file: string): string {
  const hit = cache.get(file);
  if (hit !== undefined) return hit;
  const [, key, aff] = file.split(':') as [string, string, Affiliation];
  let url = '';
  try {
    const nato = NATO_SYMBOLS.find((d) => d.key === key);
    if (nato) {
      url = new ms.Symbol(sidcFor(nato.sidc, aff), { size: 60 }).asCanvas().toDataURL('image/png');
    } else if (MISSIONS[key]) {
      const canvas = document.createElement('canvas');
      canvas.width = W * 2;
      canvas.height = H * 2;
      const c = canvas.getContext('2d');
      if (c) {
        c.scale(2, 2);
        c.lineWidth = 4;
        c.lineCap = 'round';
        c.lineJoin = 'round';
        c.strokeStyle = '#111111';
        MISSIONS[key].draw(c);
        url = canvas.toDataURL('image/png');
      }
    }
  } catch {
    url = '';
  }
  cache.set(file, url);
  return url;
}
