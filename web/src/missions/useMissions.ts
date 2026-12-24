import { useCallback, useEffect, useState } from 'react';
import type { Mission, MissionAssign, MissionInput, MissionReportInput, MissionResolve } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import { withPhases } from './model';
import type { LiveSocket } from '../live/useLiveGame';

const cacheKey = (as: Identity, gameId: string) => `bse.missions.${as}.${gameId}`;

function readCache(as: Identity, gameId: string): Mission[] {
  try {
    return (JSON.parse(localStorage.getItem(cacheKey(as, gameId)) ?? '[]') as Mission[]).map(withPhases);
  } catch {
    return [];
  }
}

export type MissionsState = ReturnType<typeof useMissions>;

/**
 * Missions (D94) : liste serveur + temps réel, gardée sur l'appareil pour rester
 * lisible hors ligne. Le joueur ne reçoit que les siennes, une fois attribuées.
 */
export function useMissions({ socket, gameId, as }: { socket: LiveSocket | null; gameId: string | null; as: Identity }) {
  const [missions, setMissions] = useState<Mission[]>(() => (gameId ? readCache(as, gameId) : []));

  const save = useCallback(
    (next: Mission[]) => {
      if (gameId) writeCache(cacheKey(as, gameId), next);
      return next;
    },
    [gameId, as],
  );
  const upsert = useCallback(
    (raw: Mission) => {
      const m = withPhases(raw);
      setMissions((list) => save(list.some((x) => x.id === m.id) ? list.map((x) => (x.id === m.id ? m : x)) : [...list, m]));
    },
    [save],
  );

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const list = await api<Mission[]>(`/games/${gameId}/missions`, { as }).catch(() => null);
    if (list) setMissions(save(list.map(withPhases)));
  }, [gameId, as, save]);

  useEffect(() => {
    setMissions(gameId ? readCache(as, gameId) : []);
    void refresh();
  }, [gameId, as, refresh]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onUpsert = (m: Mission) => m.gameId === gameId && upsert(m);
    const onRemoved = ({ id }: { id: string }) => setMissions((list) => save(list.filter((x) => x.id !== id)));
    const onConnect = () => void refresh();
    socket.on('mission:upserted', onUpsert);
    socket.on('mission:removed', onRemoved);
    socket.on('connect', onConnect);
    return () => {
      socket.off('mission:upserted', onUpsert);
      socket.off('mission:removed', onRemoved);
      socket.off('connect', onConnect);
    };
  }, [socket, gameId, refresh, upsert, save]);

  const call = useCallback(
    async (path: string, method: string, body?: unknown) => {
      const m = withPhases(await api<Mission>(`/games/${gameId}/missions${path}`, { as, method, body }));
      upsert(m);
      return m;
    },
    [gameId, as, upsert],
  );

  return {
    missions,
    refresh,
    create: (body: MissionInput) => call('', 'POST', body),
    update: (id: string, body: MissionInput) => call(`/${id}`, 'PUT', body),
    remove: async (id: string) => {
      await api(`/games/${gameId}/missions/${id}`, { as, method: 'DELETE' });
      setMissions((list) => save(list.filter((x) => x.id !== id)));
    },
    assign: (id: string, body: MissionAssign) => call(`/${id}/assign`, 'POST', body),
    resolve: (id: string, body: MissionResolve) => call(`/${id}/resolve`, 'POST', body),
    ack: (id: string) => call(`/${id}/ack`, 'POST'),
    setPhase: (id: string, phaseId: string, done: boolean) => call(`/${id}/phases/${phaseId}`, 'POST', { done }),
    report: (id: string, body: MissionReportInput) => call(`/${id}/report`, 'POST', body),
    remind: (id: string) => api(`/games/${gameId}/missions/${id}/remind`, { as, method: 'POST' }),
  };
}

/** Missions ouvertes que ce joueur n'a pas encore accusées. */
export const missionsToAck = (list: readonly Mission[], me: string | null) =>
  list.filter((m) => m.status === 'assigned' && m.recipients.some((r) => r.membershipId === me && !r.ackAt));
