import type { Standing } from './standing';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { DEFAULT_EMERGENCY_WORDS } from './emergency';
import type { Chronicle } from './chronicle';
import type { MissionPlan } from './plan';
import type { Persona, Settings } from './profile';
import type { Side } from './protocol';
import type { NightGear } from './sky';
import type { Squad } from './squads';

/** Session d'un bot : de quoi revenir dans la partie après un redémarrage. */
export interface SavedSession {
  api: string;
  token: string;
  /** Mémoire courte du commandant, pour cette partie seulement. */
  notes?: string[];
  /** Journal de l'événement : faits datés et résumé. */
  chronicle?: Chronicle;
  /** Plan de mission en cours : il survit à un redémarrage. */
  plan?: MissionPlan;
  /** Fatigue estimée des joueurs, sans leurs positions. */
  effort?: Record<string, { at: number; km: number }>;
  /** Ordres reçus en jeu, encore valables. */
  standing?: Standing[];
  /** Matériel de nuit annoncé par les joueurs, par unité. */
  night?: NightGear;
  /** Rapport de chaque squad, par unité. */
  squads?: Record<string, Squad>;
}
export interface Saved {
  api?: string;
  sessions: Partial<Record<Side, SavedSession>>;
  settings?: Partial<Record<Side, Settings>>;
  personas?: Record<string, Persona>;
  model?: string;
  emergencyWords?: string[];
}

export const emergencyWords = (d: Saved): readonly string[] => d.emergencyWords ?? DEFAULT_EMERGENCY_WORDS;

/** Fichier local (commander/data, exclu de git) : il contient les jetons de session, jamais affichés. */
export class Store {
  data: Saved = { sessions: {} };

  constructor(private readonly file: string | null) {
    if (!file) return;
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw err;
    }
    // Fichier abîmé : on s'arrête plutôt que d'écraser les sessions qu'il contient encore.
    try {
      this.data = JSON.parse(text) as Saved;
    } catch {
      throw new Error(`Fichier illisible : ${file}. Corrigez-le ou renommez-le, puis relancez.`);
    }
  }

  update(change: (d: Saved) => void): void {
    change(this.data);
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    // Écrit à côté puis renommé : une coupure ne laisse pas un fichier à moitié écrit.
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
  }
}
