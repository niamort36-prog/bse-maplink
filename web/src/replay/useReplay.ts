import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeTrack, REPLAY_CHUNK_MAX_MS, type ReplayChunk, type ReplayFile, type ReplayMeta, type TrackPoint } from '@bse/shared';
import { api } from '../api/client';
import { SLOT_MS, slotOf, slotRange, slotsToLoad } from './slots';

const SLOTS_AT_ONCE = REPLAY_CHUNK_MAX_MS / SLOT_MS;

export type ReplaySource = { kind: 'api'; gameId: string; /** Sans la découpe de l'orga (D124). */ full?: boolean } | { kind: 'mine'; /** Session de ma partie terminée (D128). */ token: string } | { kind: 'file'; file: ReplayFile };

/**
 * Données d'un replay (§3.8) : métadonnées d'un coup, positions par
 * tranches autour du curseur (API), ou tout d'un coup (fichier exporté).
 */
export function useReplay(source: ReplaySource) {
  const [meta, setMeta] = useState<ReplayMeta | null>(source.kind === 'file' ? source.file.meta : null);
  const [error, setError] = useState<unknown>(null);
  const tracks = useRef(new Map<string, TrackPoint[]>());
  const loaded = useRef(new Set<number>());
  const [version, setVersion] = useState(0);
  const [loading, setLoading] = useState(false);
  /** Tranches demandées mais pas encore arrivées. */
  const pending = useRef(0);
  const base = source.kind === 'api' ? `/games/${source.gameId}/replay` : source.kind === 'mine' ? '/me/replay' : null;
  const token = source.kind === 'mine' ? source.token : undefined;
  const full = source.kind === 'api' && !!source.full;
  const file = source.kind === 'file' ? source.file : null;

  useEffect(() => {
    tracks.current = new Map();
    loaded.current = new Set();
    if (file) {
      for (const [id, points] of Object.entries(file.tracks)) tracks.current.set(id, mergeTrack([], points));
      setMeta(file.meta);
      setVersion((v) => v + 1);
      return;
    }
    let alive = true;
    setMeta(null);
    api<ReplayMeta>(`${base}${full ? '?full=1' : ''}`, { token }).then(
      (m) => alive && setMeta(m),
      (err) => alive && setError(err),
    );
    return () => {
      alive = false;
      // Arrête un chargement complet en route.
      tracks.current = new Map();
    };
  }, [base, token, file, full]);

  /** Charge d'un coup les créneaux `first` à `last` (2 h au plus). */
  const load = useCallback(
    async (first: number, last = first) => {
      if (!meta || !base) return;
      const start = Date.parse(meta.from);
      const slots = Array.from({ length: last - first + 1 }, (_, i) => first + i);
      for (const s of slots) loaded.current.add(s);
      const from = slotRange(start, first)[0];
      // Pas au-delà de la fin : une découpe (D124) ne compte pas les pas d'après.
      const to = Math.min(slotRange(start, last)[1], Date.parse(meta.to) + 1);
      const into = tracks.current;
      pending.current++;
      setLoading(true);
      const done = () => {
        pending.current--;
        if (pending.current === 0) setLoading(false);
      };
      await api<ReplayChunk>(`${base}/positions?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`, { token }).then(
        (chunk) => {
          for (const [id, points] of Object.entries(chunk.tracks)) into.set(id, mergeTrack(into.get(id) ?? [], points));
          done();
          setVersion((v) => v + 1);
        },
        (err) => {
          // Créneau à réessayer au prochain passage du curseur.
          for (const s of slots) loaded.current.delete(s);
          done();
          setError(err);
        },
      );
    },
    [meta, base, token],
  );

  /** Charge ce qu'il faut pour lire à l'instant `t`. */
  const ensure = useCallback(
    (t: number) => {
      if (!meta || !base) return;
      for (const slot of slotsToLoad(Date.parse(meta.from), Date.parse(meta.to), t, loaded.current)) void load(slot);
    },
    [meta, base, load],
  );

  /** Toute la partie (bilan, carte de chaleur, D85). */
  const filling = useRef<unknown>(null);
  const ensureAll = useCallback(async () => {
    const into = tracks.current;
    if (!meta || !base || filling.current === into) return;
    filling.current = into;
    const last = slotOf(Date.parse(meta.from), Date.parse(meta.to));
    // Par 2 h, l'une après l'autre : une partie de 72 h ferait sinon plus de 200 demandes d'un coup.
    for (let s = 0; s <= last && tracks.current === into; s += SLOTS_AT_ONCE) {
      const end = Math.min(last, s + SLOTS_AT_ONCE - 1);
      let missing = false;
      for (let i = s; i <= end; i++) missing ||= !loaded.current.has(i);
      if (missing) await load(s, end);
    }
    if (filling.current === into) filling.current = null;
  }, [meta, base, load]);
  const lastSlot = meta ? slotOf(Date.parse(meta.from), Date.parse(meta.to)) : 0;
  const complete = !!file || (!!meta && !loading && loaded.current.size >= lastSlot + 1);

  return { meta, error, tracks: tracks.current, version, loading, ensure, ensureAll, complete };
}
