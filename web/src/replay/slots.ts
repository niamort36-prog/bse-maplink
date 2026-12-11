/**
 * Chargement par tranches (§3.8) : la partie est découpée en créneaux fixes
 * depuis son début ; on charge celui du curseur et le suivant. Pur.
 */
export const SLOT_MS = 20 * 60_000;

export function slotOf(start: number, t: number, slotMs = SLOT_MS): number {
  return Math.max(0, Math.floor((t - start) / slotMs));
}

export function slotRange(start: number, slot: number, slotMs = SLOT_MS): [number, number] {
  return [start + slot * slotMs, start + (slot + 1) * slotMs];
}

/** Créneaux à charger pour lire autour de `t` (le courant, puis le suivant tant qu'on reste dans la partie). */
export function slotsToLoad(start: number, end: number, t: number, loaded: ReadonlySet<number>, slotMs = SLOT_MS): number[] {
  const current = slotOf(start, t, slotMs);
  const last = slotOf(start, end, slotMs);
  return [current, current + 1].filter((s) => s <= last && !loaded.has(s));
}
