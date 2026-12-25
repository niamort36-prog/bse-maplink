import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ClientEvents, LiveSnapshot, PlayerStatus, PositionBacklog, PositionInput, ServerEvents } from '@bse/shared';
import { readCache, writeCache } from '../offline/localCache';
import { api, apiBase, ApiRequestError } from '../api/client';
import { usePlayerSession, waitingSlot } from '../state/playerSession';
import { isNative } from '../platform/native';
import { applyLiveEvent, type LiveEvent } from './reducer';

export type LiveSocket = Socket<ServerEvents, ClientEvents>;
export type Connection = 'connecting' | 'online' | 'offline';
export interface OrgaAlert {
  id: number;
  type: string;
  message: string;
  membershipId?: string;
  at: number;
}

interface Options {
  token: string | null;
  /** Orga : partie à suivre en vue omnisciente. Joueur : laisser vide. */
  watchGameId?: string;
  /** Clé du cache local de la photo (partie du joueur) : elle reste affichée après un rechargement hors ligne. */
  cacheId?: string | null;
  /** La partie qui attend pendant son sandbox (D126) : sa perte ne ferme pas la session active. */
  waiting?: boolean;
}

/**
 * Connexion temps réel (§7). Socket.IO se reconnecte tout seul, sans fin :
 * une coupure ne fait que passer l'état à « offline », la photo locale reste
 * affichée, et le serveur renvoie une photo complète à la reconnexion.
 */
export function useLiveGame({ token, watchGameId, cacheId, waiting = false }: Options) {
  const cacheKey = cacheId ? `bse.live.${cacheId}` : null;
  const [snapshot, dispatch] = useReducer(applyLiveEvent, null, () => (cacheKey ? readCache<LiveSnapshot | null>(cacheKey, null) : null));
  const [connection, setConnection] = useState<Connection>('connecting');
  const [alerts, setAlerts] = useState<OrgaAlert[]>([]);
  /** Écart horloge serveur − horloge locale : l'horodatage serveur fait foi (§0.5). */
  const [clockSkew, setClockSkew] = useState(0);
  const socketRef = useRef<LiveSocket | null>(null);
  /** Exposé pour les autres flux temps réel (marqueurs…), qui s'y abonnent eux-mêmes. */
  const [socketState, setSocketState] = useState<LiveSocket | null>(null);
  /** Statut choisi hors ligne : envoyé dès le retour du réseau. */
  const pendingStatus = useRef<PlayerStatus | null>(null);

  useEffect(() => {
    if (!token) {
      // Session révoquée ou quittée : on efface ce qu'elle permettait de voir.
      dispatch({ type: 'reset' });
      return;
    }
    const socket: LiveSocket = io(apiBase(), { path: '/realtime', auth: { token }, reconnectionDelayMax: 10_000 });
    socketRef.current = socket;
    setSocketState(socket);
    const on = (e: LiveEvent) => dispatch(e);

    socket.on('connect', () => {
      setConnection('online');
      if (watchGameId) socket.emit('orga:watch', { gameId: watchGameId });
      if (pendingStatus.current) {
        const status = pendingStatus.current;
        socket.emit('status', { status }, (res) => {
          if (res.ok) pendingStatus.current = null;
        });
      }
    });
    socket.on('disconnect', (reason) => {
      setConnection('offline');
      // Coupure décidée par le serveur (joueur retiré) : Socket.IO ne se reconnecte pas
      // de lui-même. On demande à l'API si la session vit encore : un 401 l'efface
      // (voir api()), sinon on se reconnecte.
      if (reason !== 'io server disconnect') return;
      void api(watchGameId ? '/auth/me' : '/me', { as: watchGameId ? 'orga' : waiting ? 'waiting' : 'player' })
        .then(() => socket.connect())
        .catch((err: unknown) => {
          if (!(err instanceof ApiRequestError) || err.status !== 401) socket.connect();
        });
    });
    socket.on('connect_error', (err) => {
      setConnection('offline');
      // Session révoquée (joueur retiré par l'orga) : on l'oublie. Une simple coupure, jamais.
      if (err.message !== 'UNAUTHENTICATED' || watchGameId) return;
      if (waiting) {
        const game = waitingSlot(usePlayerSession.getState())?.profile.game;
        if (game) usePlayerSession.getState().close(game.id, { token: null });
      }
      else usePlayerSession.getState().leave('revoked');
    });
    socket.on('hello', ({ serverTime }) => setClockSkew(Date.parse(serverTime) - Date.now()));

    // Chaque position recalcule l'écran : on garde la dernière de chacun et on les applique ensemble, une fois
    // par seconde (D130). Page cachée (écran éteint, app en arrière-plan, D109) : seulement au retour.
    let flushTimer = 0;
    const heldPositions = new Map<string, Extract<LiveEvent, { type: 'position' }>>();
    socket.on('member:position', (p) => {
      heldPositions.set(p.membershipId, { type: 'position', ...p });
      if (document.visibilityState !== 'hidden') flushTimer ||= window.setTimeout(flushPositions, 1_000);
    });
    const flushPositions = () => {
      window.clearTimeout(flushTimer);
      flushTimer = 0;
      if (document.visibilityState === 'hidden') return;
      for (const e of heldPositions.values()) on(e);
      heldPositions.clear();
    };
    document.addEventListener('visibilitychange', flushPositions);
    // Navigateur : la page cachée va s'endormir, le serveur prend le relais des notifications (D144). Les apps restent éveillées.
    const tellAway = () => {
      if (!isNative && socket.connected) socket.emit('away', { away: document.visibilityState === 'hidden' });
    };
    socket.on('connect', tellAway);
    document.addEventListener('visibilitychange', tellAway);
    socket.on('snapshot', (s) => {
      // Une photo complète est plus récente que les positions mises de côté.
      heldPositions.clear();
      on({ type: 'snapshot', snapshot: s });
    });
    socket.on('member:status', (p) => on({ type: 'status', ...p }));
    socket.on('member:presence', (p) => on({ type: 'presence', ...p }));
    socket.on('member:joined', (m) => on({ type: 'upsert', member: m }));
    socket.on('member:updated', (m) => on({ type: 'upsert', member: m }));
    socket.on('member:removed', (p) => on({ type: 'removed', ...p }));
    socket.on('game:status', (p) => on({ type: 'gameStatus', status: p.status }));
    socket.on('game:features', (p) => on({ type: 'features', disabled: p.disabledFeatures }));
    socket.on('units:changed', (p) => on({ type: 'units', ...p }));
    socket.on('orga:alert', (a) => setAlerts((list) => [{ ...a, id: Date.now() + Math.random(), at: Date.now() }, ...list].slice(0, 20)));
    // Réseau revenu, ou écran rallumé : on n'attend pas le prochain essai (jusqu'à 10 s).
    const retryNow = () => {
      if (socket.connected || document.visibilityState === 'hidden' || !navigator.onLine) return;
      socket.disconnect();
      socket.connect();
    };
    window.addEventListener('online', retryNow);
    document.addEventListener('visibilitychange', retryNow);
    return () => {
      window.removeEventListener('online', retryNow);
      document.removeEventListener('visibilitychange', retryNow);
      document.removeEventListener('visibilitychange', flushPositions);
      document.removeEventListener('visibilitychange', tellAway);
      window.clearTimeout(flushTimer);
      socket.close();
      socketRef.current = null;
      setSocketState(null);
    };
  }, [token, watchGameId, waiting]);

  // Photo gardée localement, au plus toutes les 5 s (les positions arrivent souvent).
  const latest = useRef(snapshot);
  latest.current = snapshot;
  useEffect(() => {
    if (!cacheKey) return;
    // Seulement si la photo a changé depuis la dernière écriture (sérialiser une grosse photo coûte).
    let saved: LiveSnapshot | null = null;
    const save = () => {
      if (!latest.current || latest.current === saved) return;
      saved = latest.current;
      writeCache(cacheKey, latest.current);
    };
    const timer = window.setInterval(save, 5_000);
    return () => {
      window.clearInterval(timer);
      save();
    };
  }, [cacheKey]);
  useEffect(() => {
    // La photo arrive plus tard que la session : on recharge le cache quand la clé apparaît.
    if (cacheKey && !latest.current) {
      const cached = readCache<LiveSnapshot | null>(cacheKey, null);
      if (cached) dispatch({ type: 'snapshot', snapshot: cached });
    }
  }, [cacheKey]);

  /** Trace hors ligne (§7) : vrai une fois reçue par le serveur, même s'il n'en garde rien. */
  const sendBacklog = useCallback(
    (b: PositionBacklog) =>
      new Promise<boolean>((resolve) => {
        const socket = socketRef.current;
        if (!socket?.connected) return resolve(false);
        const timer = window.setTimeout(() => resolve(false), 15_000);
        socket.emit('position:backlog', b, () => {
          window.clearTimeout(timer);
          resolve(true);
        });
      }),
    [],
  );

  /** Renvoie vrai si la position est partie ; hors ligne on n'empile pas : seule la plus récente compte. */
  const sendPosition = useCallback((p: PositionInput): boolean => {
    const socket = socketRef.current;
    if (!socket?.connected) return false;
    socket.emit('position', p);
    return true;
  }, []);

  const sendStatus = useCallback((status: PlayerStatus) => {
    pendingStatus.current = status;
    const socket = socketRef.current;
    if (!socket?.connected) return;
    socket.emit('status', { status }, (res) => {
      if (res.ok) pendingStatus.current = null;
    });
  }, []);

  const dismissAlert = useCallback((id: number) => setAlerts((list) => list.filter((a) => a.id !== id)), []);

  return { snapshot, connection, clockSkew, alerts, dismissAlert, sendPosition, sendBacklog, sendStatus, dispatch, socket: socketState };
}
