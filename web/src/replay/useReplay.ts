import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeTrack, type ReplayChunk, type ReplayFile, type ReplayMeta, type TrackPoint } from '@bse/shared';
import { api } from '../api/client';
import { slotRange, slotsToLoad } from './slots';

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

  /** Charge ce qu'il faut pour lire à l'instant `t`. */
  const ensure = useCallback(
    (t: number) => {
      if (!meta || !gameId) return;
      const start = Date.parse(meta.from);
      const end = Date.parse(meta.to);
      for (const slot of slotsToLoad(start, end, t, loaded.current)) {
        loaded.current.add(slot);
        const [from, to] = slotRange(start, slot);
        setLoading(true);
        api<ReplayChunk>(`/games/${gameId}/replay/positions?from=${new Date(from).toISOString()}&to=${new Date(to).toISOString()}`).then(
          (chunk) => {
            for (const [id, points] of Object.entries(chunk.tracks)) tracks.current.set(id, mergeTrack(tracks.current.get(id) ?? [], points));
            setVersion((v) => v + 1);
            setLoading(false);
          },
          (err) => {
            // Créneau à réessayer au prochain passage du curseur.
            loaded.current.delete(slot);
            setLoading(false);
            setError(err);
          },
        );
      }
    },
    [meta, gameId],
  );

  return { meta, error, tracks: tracks.current, version, loading, ensure };
}
