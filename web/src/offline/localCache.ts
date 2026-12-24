/**
 * Petit cache local (§4.1 : ce qu'on a vu reste affiché hors ligne, même
 * après un rechargement de la page). Un quota plein n'est jamais une erreur.
 */
export function readCache<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

/** Efface les caches d'une session finie : ce qu'elle permettait de voir ne doit pas rester sur l'appareil. `only` : seulement les clés qui contiennent un de ces textes. */
export function purgeCache(prefixes: readonly string[], only?: readonly string[]): void {
  try {
    for (const key of Object.keys(localStorage)) if (prefixes.some((p) => key.startsWith(p)) && (!only || only.some((x) => key.includes(x)))) localStorage.removeItem(key);
  } catch {
    // Stockage indisponible : rien à effacer.
  }
}

export function writeCache(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Stockage plein ou interdit (navigation privée) : tant pis, on reste en mémoire.
  }
}
