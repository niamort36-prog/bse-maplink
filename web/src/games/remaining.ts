/** Temps restant avant effacement, en deux unités : [jours, heures], [heures, minutes] ou [minutes, secondes]. null : passé. Pur. */
export function remaining(until: string, now: number): { unit: 'd' | 'h' | 'm'; a: number; b: number } | null {
  const s = Math.floor((Date.parse(until) - now) / 1000);
  if (!(s > 0)) return null;
  if (s >= 86_400) return { unit: 'd', a: Math.floor(s / 86_400), b: Math.floor((s % 86_400) / 3600) };
  if (s >= 3600) return { unit: 'h', a: Math.floor(s / 3600), b: Math.floor((s % 3600) / 60) };
  return { unit: 'm', a: Math.floor(s / 60), b: s % 60 };
}
