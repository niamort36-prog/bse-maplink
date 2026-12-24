import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CreateMapObject, MapObject, UpdateMapObject } from '@bse/shared';
import { api, ApiRequestError, isTransient, speaksFor, type Identity } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';
import { applyOutbox, newId, RETRY_MS, useOutbox, type ShownObject } from './outbox';
import { readCache, writeCache } from '../offline/localCache';
import { visibleInterval } from '../map/power';

interface Options {
  socket: LiveSocket | null;
  gameId: string | null;
  as: Identity;
  /** Qui pose (pour afficher tout de suite un objet posé hors ligne). */
  owner: { membershipId: string | null; name: string; teamId: string | null; unitId: string | null };
}

/**
 * Marqueurs et dessins visibles (§4.5) : liste serveur + événements temps
 * réel + actions en attente rejouées par-dessus. Les actions passent par la
 * file : elles s'affichent aussitôt et partent dès que le réseau le permet.
 */
export function useMapObjects({ socket, gameId, as, owner }: Options) {
  // Gardés localement : la carte rouverte sans réseau montre encore les marqueurs (§4.1).
  const cacheKey = gameId ? `bse.objects.${as}.${gameId}` : null;
  const [server, setServer] = useState<Map<string, MapObject>>(() => new Map(cacheKey ? readCache<MapObject[]>(cacheKey, []).map((o) => [o.id, o]) : []));
  useEffect(() => {
    if (cacheKey && server.size === 0) {
      const cached = readCache<MapObject[]>(cacheKey, []);
      if (cached.length) setServer(new Map(cached.map((o) => [o.id, o])));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);
  useEffect(() => {
    if (cacheKey) writeCache(cacheKey, [...server.values()]);
  }, [cacheKey, server]);
  const ops = useOutbox((s) => s.ops);
  const flushing = useRef(false);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const list = await api<MapObject[]>(`/games/${gameId}/objects`, { as }).catch(() => null);
    if (list) setServer(new Map(list.map((o) => [o.id, o])));
  }, [gameId, as]);

  /** Envoie la file dans l'ordre ; s'arrête à la première coupure réseau. */
  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      for (;;) {
        // Seulement cette partie : la file peut aussi porter celle qui attend pendant un sandbox (D125).
        const op = useOutbox.getState().ops.find((o) => o.gameId === gameId);
        if (!op || !speaksFor(as, gameId)) break;
        try {
          if (op.op === 'create') await api(`/games/${op.gameId}/objects`, { as, method: 'POST', body: op.body });
          if (op.op === 'update') await api(`/games/${op.gameId}/objects/${op.id}`, { as, method: 'PATCH', body: op.body });
          if (op.op === 'delete') await api(`/games/${op.gameId}/objects/${op.id}`, { as, method: 'DELETE' });
        } catch (err) {
          // Réseau absent : on garde tout pour plus tard. Refus du serveur : l'action
          // est abandonnée (le serveur arbitre) et l'on recharge la vérité.
          if (isTransient(err)) break;
          if (err instanceof ApiRequestError && err.status === 401) break;
          void refresh();
        }
        useOutbox.getState().done(op);
      }
    } finally {
      flushing.current = false;
    }
  }, [as, gameId, refresh]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => {
      void flush().then(refresh);
    };
    const upsert = (o: MapObject) => setServer((m) => (o.gameId === gameId ? new Map(m).set(o.id, o) : m));
    const removed = ({ id }: { id: string }) =>
      setServer((m) => {
        if (!m.has(id)) return m;
        const next = new Map(m);
        next.delete(id);
        return next;
      });
    socket.on('connect', onConnect);
    socket.on('object:upserted', upsert);
    socket.on('object:removed', removed);
    if (socket.connected) onConnect();
    window.addEventListener('online', onConnect);
    return () => {
      socket.off('connect', onConnect);
      socket.off('object:upserted', upsert);
      socket.off('object:removed', removed);
      window.removeEventListener('online', onConnect);
    };
  }, [socket, gameId, flush, refresh]);

  // Sans socket (session terminée), on n'affiche plus rien.
  useEffect(() => {
    if (!gameId) setServer(new Map());
  }, [gameId]);

  const objects: ShownObject[] = useMemo(
    () => (gameId ? applyOutbox(server, ops, gameId, owner) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [server, ops, gameId, owner.membershipId, owner.name, owner.teamId, owner.unitId],
  );

  const create = useCallback(
    (body: Omit<CreateMapObject, 'id'>): string | null => {
      if (!gameId) return null;
      const id = newId();
      useOutbox.getState().push({ op: 'create', gameId, id, body: { ...body, id }, at: Date.now() });
      void flush();
      return id;
    },
    [gameId, flush],
  );
  /** Objet reçu par un autre chemin que le serveur (radio Meshtastic, D73) ; le serveur garde le dernier mot. */
  const receive = useCallback(
    (o: MapObject) => setServer((m) => (o.gameId !== gameId || m.has(o.id) ? m : new Map(m).set(o.id, o))),
    [gameId],
  );
  const update = useCallback(
    (id: string, body: UpdateMapObject) => {
      if (!gameId) return;
      useOutbox.getState().push({ op: 'update', gameId, id, body, at: Date.now() });
      void flush();
    },
    [gameId, flush],
  );
  const remove = useCallback(
    (id: string) => {
      if (!gameId) return;
      useOutbox.getState().push({ op: 'delete', gameId, id, at: Date.now() });
      void flush();
    },
    [gameId, flush],
  );

  const pendingCount = gameId ? ops.filter((o) => o.gameId === gameId).length : 0;
  // Un envoi raté sans coupure du temps réel (serveur qui redémarre, 429) repart tout seul.
  const waiting = pendingCount > 0;
  useEffect(() => (socket && waiting ? visibleInterval(() => void (socket.connected && flush()), RETRY_MS) : undefined), [socket, waiting, flush]);
  return { objects, create, receive, update, remove, pendingCount };
}
