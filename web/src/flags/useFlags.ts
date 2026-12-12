import { useCallback, useEffect, useRef, useState } from 'react';
import type { Flag, FlagAlarm, FlagInput, FlagPatch } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

const cacheKey = (as: Identity, gameId: string) => `bse.flags.${as}.${gameId}`;

function readCache(as: Identity, gameId: string): Flag[] {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(as, gameId)) ?? '[]') as Flag[];
  } catch {
    return [];
  }
}

/**
 * Drapeaux du mode « capture » (D71) : liste serveur + temps réel, gardée en
 * cache pour rester affichée hors ligne. La capture et les verrous sont
 * décidés par le serveur ; les alarmes (perk) arrivent par `onAlarm`.
 */
export function useFlags({ socket, gameId, as, onAlarm }: { socket: LiveSocket | null; gameId: string | null; as: Identity; onAlarm?: (a: FlagAlarm) => void }) {
  const [flags, setFlags] = useState<Flag[]>(() => (gameId ? readCache(as, gameId) : []));
  const onAlarmRef = useRef(onAlarm);
  onAlarmRef.current = onAlarm;

  useEffect(() => {
    setFlags(gameId ? readCache(as, gameId) : []);
  }, [gameId, as]);
  useEffect(() => {
    if (gameId) writeCache(cacheKey(as, gameId), flags);
  }, [flags, gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const list = await api<Flag[]>(`/games/${gameId}/flags`, { as }).catch(() => null);
    if (list) setFlags(list);
  }, [gameId, as]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const upsert = (f: Flag) => f.gameId === gameId && setFlags((list) => (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [...list, f]));
    const removed = ({ id }: { id: string }) => setFlags((list) => list.filter((x) => x.id !== id));
    const alarm = (a: FlagAlarm) => onAlarmRef.current?.(a);
    socket.on('connect', onConnect);
    socket.on('flag:upserted', upsert);
    socket.on('flag:removed', removed);
    socket.on('flags:changed', onConnect);
    socket.on('flag:alarm', alarm);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('flag:upserted', upsert);
      socket.off('flag:removed', removed);
      socket.off('flags:changed', onConnect);
      socket.off('flag:alarm', alarm);
    };
  }, [socket, gameId, refresh]);

  // La console n'a pas toujours de socket (onglet de préparation) : premier chargement direct.
  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const apply = useCallback((f: Flag) => setFlags((list) => (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [...list, f])), []);

  const create = useCallback(async (input: FlagInput) => apply(await api<Flag>(`/games/${gameId}/flags`, { as, method: 'POST', body: input })), [gameId, as, apply]);
  const update = useCallback(
    async (id: string, patch: FlagPatch) => apply(await api<Flag>(`/games/${gameId}/flags/${id}`, { as, method: 'PATCH', body: patch })),
    [gameId, as, apply],
  );
  const remove = useCallback(
    async (id: string) => {
      await api(`/games/${gameId}/flags/${id}`, { as, method: 'DELETE' });
      setFlags((list) => list.filter((x) => x.id !== id));
    },
    [gameId, as],
  );
  const capture = useCallback(
    async (id: string, code: string) => apply(await api<Flag>(`/games/${gameId}/flags/${id}/capture`, { as, method: 'POST', body: { code } })),
    [gameId, as, apply],
  );

  return { flags, refresh, create, update, remove, capture };
}
