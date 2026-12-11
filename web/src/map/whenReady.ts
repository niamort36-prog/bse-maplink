import type * as maplibregl from 'maplibre-gl';

/**
 * `isStyleLoaded()` reste faux tant que des tuiles se chargent : une couche
 * métier dessinée à ce moment-là serait simplement sautée. On réessaie alors
 * au prochain `idle`, une seule fois par fonction.
 */
const waiting = new WeakMap<maplibregl.Map, Set<() => void>>();

export function whenStyleReady(map: maplibregl.Map, fn: () => void): boolean {
  if (map.isStyleLoaded()) return true;
  let set = waiting.get(map);
  if (!set) waiting.set(map, (set = new Set()));
  if (!set.has(fn)) {
    set.add(fn);
    map.once('idle', () => {
      set.delete(fn);
      fn();
    });
  }
  return false;
}
