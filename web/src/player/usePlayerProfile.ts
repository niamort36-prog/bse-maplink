import { useCallback, useEffect, useState } from 'react';
import type { PlayerProfile } from '@bse/shared';
import { api, ApiRequestError } from '../api/client';
import { usePlayerSession } from '../state/playerSession';

/**
 * Profil du joueur : on affiche d'abord le cache (utile sans réseau), puis on
 * le rafraîchit. Une coupure réseau ne déconnecte jamais (§2, offline-first).
 */
export function usePlayerProfile(): { profile: PlayerProfile | null; offline: boolean; refresh: () => void } {
  const { token, profile, setProfile } = usePlayerSession();
  const [offline, setOffline] = useState(false);
  const refresh = useCallback(() => {
    if (!token) return;
    api<PlayerProfile>('/me', { as: 'player' })
      .then((p) => {
        setProfile(p);
        setOffline(false);
      })
      .catch((err: unknown) => setOffline(err instanceof ApiRequestError && err.code === 'NETWORK'));
  }, [token, setProfile]);
  useEffect(refresh, [refresh]);
  return { profile, offline, refresh };
}
