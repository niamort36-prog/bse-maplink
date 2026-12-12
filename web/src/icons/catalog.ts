import type { Affiliation } from '@bse/shared';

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
export interface IconEntry {
  key: string;
  label: string;
  /** Fichier par affiliation. Pour une mesure de coordination : `friend` seul. */
  files: Partial<Record<Affiliation, string>>;
  kind: 'unit' | 'control' | 'structure' | 'pattern';
}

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
    const entry = byKey.get(key) ?? { key, label, files: {}, kind: 'unit' as const };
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
  }
  return [...byKey.values()].sort((a, b) => a.label.localeCompare(b.label, 'fr'));
}

export function iconUrl(file: string): string {
  return `${import.meta.env.BASE_URL}icons/${encodeURIComponent(file)}`;
}
