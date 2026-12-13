import type { Affiliation } from '@bse/shared';
import { generatedUrl } from './generated';

/**
 * Catalogue des icônes de marqueurs (§4.5, §6), déduit des noms des fichiers
 * fournis dans assets/icons (DECISIONS D9) :
 *   « infantry.png »           → infanterie, ami
 *   « infantry hostile.png »   → infanterie, hostile
 *   « infantry  inconnu.png »  → infanterie, inconnu
 * Une icône sans aucune variante (rally point, checkpoint…) est une mesure de
 * coordination : elle n'a pas d'affiliation. « structure … » range l'icône
 * parmi les structures ; « dessin … » n'est pas un marqueur mais le modèle d'un
 * motif de trait (barbelés, fortification : map/patterns.ts).
 */
/** Onglets du choix de symbole (D89). */
export const ICON_CATEGORIES = ['units', 'vehicles', 'equipment', 'bases', 'points', 'missions'] as const;
export type IconCategory = (typeof ICON_CATEGORIES)[number];

export interface IconEntry {
  key: string;
  label: string;
  /** Fichier par affiliation. Pour une mesure de coordination : `friend` seul. */
  files: Partial<Record<Affiliation, string>>;
  /** `mission` : tâche tactique, sans affiliation, couleur libre comme une mesure de coordination. */
  kind: 'unit' | 'control' | 'structure' | 'pattern' | 'mission';
  /** Onglet où la ranger ; null pour un motif de trait. */
  category: IconCategory | null;
}

/** Icônes fournies rangées ailleurs que leur genre ne le dit (le drone est un équipement). */
const CATEGORY_OVERRIDES: Record<string, IconCategory> = { uav: 'equipment' };

/** Libellé affiché : traduction (`icons.<clé>`), sinon le nom tiré du fichier. */
export const iconLabel = (e: Pick<IconEntry, 'key' | 'label'>, t: (k: string, o: { defaultValue: string }) => string) => t(`icons.${e.key}`, { defaultValue: e.label });

/** Couleur libre et liseré sur la carte : mesures de coordination et missions. */
export const isColorable = (e: Pick<IconEntry, 'kind'> | undefined) => e?.kind === 'control' || e?.kind === 'mission';

const SUFFIXES: Record<string, Affiliation> = {
  hostile: 'hostile',
  neutre: 'neutral',
  inconnu: 'unknown',
};

/**
 * Fichiers fournis sous un autre nom que leur unité : « motorized neutre » est
 * la variante neutre d'« infantry motorized », « transport neutre » celle de
 * « transportation ». Sans ce rattachement, ils apparaîtraient comme deux
 * unités vertes en double. Les fichiers ne sont jamais renommés.
 */
const KEY_ALIASES: Record<string, string> = {
  motorized: 'infantry-motorized',
  transport: 'transportation',
};

export function parseIconFile(file: string): { key: string; label: string; affiliation: Affiliation } {
  const stem = file.replace(/\.(png|svg)$/i, '').trim();
  const words = stem.split(/\s+/);
  const last = words[words.length - 1]?.toLowerCase() ?? '';
  const affiliation = SUFFIXES[last];
  const base = (affiliation ? words.slice(0, -1) : words).join(' ');
  const key = base.toLowerCase().replace(/\s+/g, '-');
  return {
    key: KEY_ALIASES[key] ?? key,
    label: base.charAt(0).toUpperCase() + base.slice(1),
    affiliation: affiliation ?? 'friend',
  };
}

export function buildCatalog(files: readonly string[]): IconEntry[] {
  const byKey = new Map<string, IconEntry>();
  for (const file of files) {
    const { key, label, affiliation } = parseIconFile(file);
    const entry: IconEntry = byKey.get(key) ?? { key, label, files: {}, kind: 'unit', category: 'units' };
    // Premier fichier gagnant ; on préfère le libellé du fichier « ami ».
    if (!entry.files[affiliation]) entry.files[affiliation] = file;
    if (affiliation === 'friend') entry.label = label;
    byKey.set(key, entry);
  }
  for (const entry of byKey.values()) {
    const affiliations = Object.keys(entry.files);
    if (affiliations.length === 1 && affiliations[0] === 'friend') entry.kind = 'control';
    if (entry.key.startsWith('structure-')) entry.kind = 'structure';
    if (entry.key.startsWith('dessin-')) entry.kind = 'pattern';
    entry.category = CATEGORY_OVERRIDES[entry.key] ?? { unit: 'units', control: 'points', structure: 'bases', pattern: null, mission: 'missions' }[entry.kind] as IconCategory | null;
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr'));
}

export function iconUrl(file: string): string {
  if (file.startsWith('gen:')) return generatedUrl(file);
  return `${import.meta.env.BASE_URL}icons/${encodeURIComponent(file)}`;
}
