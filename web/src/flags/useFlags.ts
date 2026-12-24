import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_FLAG_RULES, type CaptureResult, type Flag, type FlagAlarm, type FlagCapture, type FlagCaptureEnded, type FlagInput, type FlagPatch, type FlagRules, type FlagState, type ScoreAdjust, type Scoreboard } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

const cacheKey = (as: Identity, gameId: string) => `bse.flags.${as}.${gameId}`;
/** Score gardé hors ligne (D76) : sous `bse.flags.*`, effacé en quittant la partie. */
const scoreKey = (as: Identity, gameId: string) => `bse.flags.score.${as}.${gameId}`;

function readScore(as: Identity, gameId: string): LiveScore | null {
  try {
    const raw = localStorage.getItem(scoreKey(as, gameId));
    return raw ? ({ ...(JSON.parse(raw) as Scoreboard), localAt: 0 } as LiveScore) : null;
  } catch {
    return null;
  }
}

/** Score vu d'ici : `localAt` = heure locale de réception, 0 si lu dans le cache (temps de jeu figé). */
export type LiveScore = Scoreboard & { localAt: number };

function readCache(as: Identity, gameId: string): Flag[] {
  try {
    return JSON.parse(localStorage.getItem(cacheKey(as, gameId)) ?? '[]') as Flag[];
  } catch {
    return [];
  }
}

/** Capture en cours vue d'ici : `localAt` = heure locale de réception (évite l'écart d'horloge avec le serveur). */
export type LiveCapture = FlagCapture & { localAt: number };

/** Progression (0…1) d'une capture à l'instant local `now`. */
export function captureRatio(c: LiveCapture, now: number): number {
  const run = c.paused ? 0 : Math.max(0, now - c.localAt);
  return Math.min(1, (c.progressMs + run) / c.durationMs);
}

/**
 * Drapeaux du mode « capture » (D71) : liste serveur + temps réel, gardée en
 * cache pour rester affichée hors ligne. La capture et les verrous sont
 * décidés par le serveur ; les alarmes (perk) arrivent par `onAlarm`.
 */
export function useFlags({
  socket,
  gameId,
  as,
  onAlarm,
  onCaptureEnded,
}: {
  socket: LiveSocket | null;
  gameId: string | null;
  as: Identity;
  onAlarm?: (a: FlagAlarm) => void;
  /** Fin d'une capture avec délai (prise ou annulée), pour prévenir le joueur. */
  onCaptureEnded?: (e: FlagCaptureEnded) => void;
}) {
  const [flags, setFlags] = useState<Flag[]>(() => (gameId ? readCache(as, gameId) : []));
  const [rules, setRules] = useState<FlagRules>(DEFAULT_FLAG_RULES);
  const [captures, setCaptures] = useState<LiveCapture[]>([]);
  const [score, setScore] = useState<LiveScore | null>(() => (gameId ? readScore(as, gameId) : null));
  const onAlarmRef = useRef(onAlarm);
  onAlarmRef.current = onAlarm;
  const onEndedRef = useRef(onCaptureEnded);
  onEndedRef.current = onCaptureEnded;

  useEffect(() => {
    setFlags(gameId ? readCache(as, gameId) : []);
    setScore(gameId ? readScore(as, gameId) : null);
  }, [gameId, as]);
  const receiveScore = useCallback(
    (b: Scoreboard) => {
      if (!gameId) return;
      setScore({ ...b, localAt: Date.now() });
      writeCache(scoreKey(as, gameId), b);
    },
    [gameId, as],
  );
  useEffect(() => {
    if (gameId) writeCache(cacheKey(as, gameId), flags);
  }, [flags, gameId, as]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const [list, state] = await Promise.all([
      api<Flag[]>(`/games/${gameId}/flags`, { as }).catch(() => null),
      api<FlagState>(`/games/${gameId}/flag-state`, { as }).catch(() => null),
    ]);
    if (list) setFlags(list);
    if (state) {
      const at = Date.now();
      setRules(state.rules);
      setCaptures(state.captures.map((c) => ({ ...c, localAt: at })));
      receiveScore(state.score);
    }
  }, [gameId, as, receiveScore]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const upsert = (f: Flag) => f.gameId === gameId && setFlags((list) => (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [...list, f]));
    const removed = ({ id }: { id: string }) => setFlags((list) => list.filter((x) => x.id !== id));
    const alarm = (a: FlagAlarm) => onAlarmRef.current?.(a);
    const capture = (c: FlagCapture) => {
      if (c.gameId !== gameId) return;
      const live = { ...c, localAt: Date.now() };
      setCaptures((list) => [...list.filter((x) => x.flagId !== c.flagId), live]);
    };
    const ended = (e: FlagCaptureEnded) => {
      setCaptures((list) => list.filter((x) => x.flagId !== e.flagId));
      onEndedRef.current?.(e);
    };
    const scoreUpdate = ({ gameId: g, ...b }: Scoreboard & { gameId: string }) => g === gameId && receiveScore(b);
    socket.on('connect', onConnect);
    socket.on('score:update', scoreUpdate);
    socket.on('flag:upserted', upsert);
    socket.on('flag:removed', removed);
    socket.on('flags:changed', onConnect);
    socket.on('flag:alarm', alarm);
    socket.on('flag:capture', capture);
    socket.on('flag:captureEnded', ended);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('score:update', scoreUpdate);
      socket.off('flag:upserted', upsert);
      socket.off('flag:removed', removed);
      socket.off('flags:changed', onConnect);
      socket.off('flag:alarm', alarm);
      socket.off('flag:capture', capture);
      socket.off('flag:captureEnded', ended);
    };
  }, [socket, gameId, refresh, receiveScore]);

  // La console n'a pas toujours de socket (onglet de préparation) : premier chargement direct.
  useEffect(() => {
    if (!socket) void refresh();
  }, [socket, refresh]);

  const apply = useCallback((f: Flag) => setFlags((list) => (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [...list, f])), []);

  const create = useCallback(async (input: FlagInput) => {
    const flag = await api<Flag>(`/games/${gameId}/flags`, { as, method: 'POST', body: input });
    apply(flag);
    return flag;
  }, [gameId, as, apply]);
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
  /** Scan : drapeau pris aussitôt (`capture` nul) ou capture lancée (délai). */
  const capture = useCallback(
    async (id: string, code: string): Promise<CaptureResult> => {
      const res = await api<CaptureResult>(`/games/${gameId}/flags/${id}/capture`, { as, method: 'POST', body: { code } });
      apply(res.flag);
      if (res.capture) {
        const live = { ...res.capture, localAt: Date.now() };
        setCaptures((list) => [...list.filter((x) => x.flagId !== id), live]);
      }
      return res;
    },
    [gameId, as, apply],
  );

  /** Correction du score par l'orga (D76). */
  const adjustScore = useCallback(async (body: ScoreAdjust) => receiveScore(await api<Scoreboard>(`/games/${gameId}/flag-score/adjust`, { as, method: 'POST', body })), [gameId, as, receiveScore]);
  const resetScore = useCallback(async () => receiveScore(await api<Scoreboard>(`/games/${gameId}/flag-score/reset`, { as, method: 'POST' })), [gameId, as, receiveScore]);

  return { flags, rules, captures, score, refresh, create, update, remove, capture, adjustScore, resetScore };
}
