import { useSyncExternalStore } from 'react';

/*
 * Joueurs bloqués (règle Apple 1.2, D108) : propre à l'appareil et à la partie. Leurs messages, marqueurs,
 * dessins et photos ne s'affichent plus pour qui les a bloqués ; l'orga, prévenue par le signalement qui
 * accompagne le blocage, peut les retirer de la partie. Effacé par `leave()` (cache `bse.blocks.`).
 */
const key = (gameId: string) => `bse.blocks.${gameId}`;
const listeners = new Set<() => void>();
const cache = new Map<string, readonly string[]>();
/** Toujours le même tableau vide : `useSyncExternalStore` boucle si l'instantané change à chaque lecture. */
const NONE: readonly string[] = Object.freeze([]);

export function blockedIn(gameId: string | null): readonly string[] {
  if (!gameId) return NONE;
  if (!cache.has(gameId)) {
    let list: string[] = [];
    try {
      list = JSON.parse(localStorage.getItem(key(gameId)) ?? '[]') as string[];
    } catch {
      list = [];
    }
    cache.set(gameId, list);
  }
  return cache.get(gameId)!;
}

function save(gameId: string, list: string[]) {
  cache.set(gameId, list);
  localStorage.setItem(key(gameId), JSON.stringify(list));
  for (const l of listeners) l();
}

export function setBlocked(gameId: string, membershipId: string, blocked: boolean): void {
  const list = blockedIn(gameId).filter((x) => x !== membershipId);
  save(gameId, blocked ? [...list, membershipId] : list);
}

/** Liste des membres bloqués dans cette partie, mise à jour en direct. */
export function useBlocked(gameId: string | null): readonly string[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => blockedIn(gameId),
  );
}
