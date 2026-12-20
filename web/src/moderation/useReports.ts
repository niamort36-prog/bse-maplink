import { useCallback, useEffect, useState } from 'react';
import type { ContentReport } from '@bse/shared';
import { api } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';

/** Signalements de la partie pour l'orga (D108) : chargés puis tenus à jour en direct (`report:new`). */
export function useReports(gameId: string, socket: LiveSocket | null) {
  const [reports, setReports] = useState<ContentReport[]>([]);
  const reload = useCallback(() => {
    void api<ContentReport[]>(`/games/${gameId}/reports`).then(setReports, () => {});
  }, [gameId]);
  useEffect(reload, [reload]);
  useEffect(() => {
    if (!socket) return;
    const on = (r: ContentReport) => setReports((list) => [r, ...list.filter((x) => x.id !== r.id)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
    socket.on('report:new', on);
    socket.on('connect', reload);
    return () => {
      socket.off('report:new', on);
      socket.off('connect', reload);
    };
  }, [socket, reload]);
  const resolve = useCallback(
    async (id: string, action: 'removed' | 'player_removed' | 'dismissed') => {
      const r = await api<ContentReport>(`/games/${gameId}/reports/${id}/resolve`, { method: 'POST', body: { action } });
      setReports((list) => list.map((x) => (x.id === r.id ? r : x)));
    },
    [gameId],
  );
  return { reports, open: reports.filter((r) => !r.resolvedAt).length, resolve };
}
