import { useEffect, useState } from 'react';
import { api } from '../api/client';
import { useBlocked } from '../moderation/blocks';
import { notificationPermission, onNotificationPermission } from '../platform/notify';
import { pushDevice } from '../platform/push';

/** Inscrit cet appareil aux notifications app fermée de la partie (D144), une fois l'accord donné et le serveur joint. */
export function usePush(token: string | null, gameId: string | null, online: boolean): void {
  const [allowed, setAllowed] = useState(() => notificationPermission() === 'granted');
  useEffect(() => onNotificationPermission((p) => setAllowed(p === 'granted')), []);
  const blocked = useBlocked(gameId);
  useEffect(() => {
    if (!token || !gameId || !online || !allowed) return;
    let stale = false;
    void (async () => {
      const device = await pushDevice(async () => (await api<{ vapidKey: string }>('/me/push', { token })).vapidKey);
      if (device && !stale) await api('/me/push', { method: 'PUT', token, body: { ...device, blocked } });
      // Serveur pas encore à jour, ou service refusé : les notifications app ouverte restent.
    })().catch(() => undefined);
    return () => {
      stale = true;
    };
  }, [token, gameId, online, allowed, blocked]);
}
