import { planSchema, type Plan } from '@bse/shared';
import { newId } from '../objects/outbox';
import { readCache } from '../offline/localCache';

/*
 * Plans gardés sur l'appareil (D125). Pas un cache de partie : quitter le
 * sandbox ou une partie ne les efface pas.
 */
const KEY = 'bse.plans';
/** Petite mémoire interne : au-delà, on exporte en fichier ou on fait de la place. */
export const PLANS_MAX = 10;

export type SavedPlan = Plan & { id: string };

export const readPlans = (): SavedPlan[] => readCache<SavedPlan[]>(KEY, []);

/** Faux si le stockage de l'appareil refuse : ne jamais laisser croire qu'un plan est gardé. */
function write(list: SavedPlan[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** Garde un plan ; le même nom remplace l'ancien. */
export function keepPlan(plan: Plan): 'ok' | 'full' | 'failed' {
  const list = readPlans().filter((p) => p.name !== plan.name);
  if (list.length >= PLANS_MAX) return 'full';
  return write([{ ...plan, id: newId() }, ...list]) ? 'ok' : 'failed';
}

export const dropPlan = (id: string) => write(readPlans().filter((p) => p.id !== id));

/** Lit un fichier de plan ; null si ce n'en est pas un. */
export function parsePlan(text: string): Plan | null {
  try {
    const res = planSchema.safeParse(JSON.parse(text));
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}
