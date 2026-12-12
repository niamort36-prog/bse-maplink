import type * as maplibregl from 'maplibre-gl';

/**
 * Le style (sa description) est-il chargé ? C'est tout ce qu'exige `addLayer`.
 * `isStyleLoaded()` attend en plus toutes les tuiles : une seule tuile de fond qui
 * ne répond pas (réseau faible, ombrage IGN) bloquerait alors toutes les couches
 * métier. MapLibre n'expose pas ce drapeau : on le lit, avec `isStyleLoaded` en repli.
 */
export function styleParsed(map: maplibregl.Map): boolean {
  if (map.isStyleLoaded()) return true;
  return (map as unknown as { style?: { _loaded?: boolean } }).style?._loaded === true;
}

const waiting = new WeakMap<maplibregl.Map, Set<() => void>>();

/**
 * Vrai si l'on peut dessiner tout de suite ; sinon `fn` est rappelée une seule
 * fois, dès que le style est prêt (`style.load`) ou au prochain `idle`.
 */
export function whenStyleReady(map: maplibregl.Map, fn: () => void): boolean {
  if (styleParsed(map)) return true;
  let set = waiting.get(map);
  if (!set) waiting.set(map, (set = new Set()));
  if (!set.has(fn)) {
    set.add(fn);
    const run = () => {
      if (!set.delete(fn)) return;
      map.off('style.load', run);
      map.off('idle', run);
      fn();
    };
    map.on('style.load', run);
    map.on('idle', run);
  }
  return false;
}
