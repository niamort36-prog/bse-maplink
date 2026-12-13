import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeTrack, type ReplayChunk, type ReplayFile, type ReplayMeta, type TrackPoint } from '@bse/shared';
import { api } from '../api/client';
import { slotOf, slotRange, slotsToLoad } from './slots';

export type ReplaySource = { kind: 'api'; gameId: string } | { kind: 'file'; file: ReplayFile };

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
  const gameId = source.kind === 'api' ? source.gameId : null;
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
    api<ReplayMeta>(`/games/${gameId}/replay`).then(
      (m) => alive && setMeta(m),
      (err) => alive && setError(err),
    );
    return () => {
      alive = false;
    };
  }, [gameId, file]);

  const load = useCallback(
    (slot: number) => {
      if (!meta || !gameId || loaded.current.has(slot)) return;
      const start = Date.parse(meta.from);
      loaded.current.add(slot);
      const [from, to] = slotRange(start, slot);
      pending.current++;
      setLoading(true);
      const done = () => {
        pending.current--;
        if (pending.current === 0) setLoading(false);
      };
      api<ReplayChunk>(`/games/${gameId}/replay/positions?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`).then(
        (chunk) => {
          for (const [id, points] of Object.entries(chunk.tracks)) tracks.current.set(id, mergeTrack(tracks.current.get(id) ?? [], points));
          done();
          setVersion((v) => v + 1);
        },
        (err) => {
          // Créneau à réessayer au prochain passage du curseur.
          loaded.current.delete(slot);
          done();
          setError(err);
        },
      );
    },
    [meta, gameId],
  );

  /** Charge ce qu'il faut pour lire à l'instant `t`. */
  const ensure = useCallback(
    (t: number) => {
      if (!meta || !gameId) return;
      for (const slot of slotsToLoad(Date.parse(meta.from), Date.parse(meta.to), t, loaded.current)) load(slot);
    },
    [meta, gameId, load],
  );

  /** Toute la partie (bilan, carte de chaleur, D85). */
  const ensureAll = useCallback(() => {
    if (!meta || !gameId) return;
    const last = slotOf(Date.parse(meta.from), Date.parse(meta.to));
    for (let s = 0; s <= last; s++) load(s);
  }, [meta, gameId, load]);
  const lastSlot = meta ? slotOf(Date.parse(meta.from), Date.parse(meta.to)) : 0;
  const complete = !!file || (!!meta && !loading && loaded.current.size >= lastSlot + 1);

  return { meta, error, tracks: tracks.current, version, loading, ensure, ensureAll, complete };
}
