import { useCallback, useEffect, useRef, useState } from 'react';
import { getBasemap } from '../map/basemaps';
import type { BasemapId } from '@bse/shared';
import { OFFLINE_TILE_CACHE, offlineUrls, type Bbox } from './tiles';

export type DownloadState =
  | { kind: 'idle' }
  | { kind: 'running'; done: number; total: number; failed: number }
  | { kind: 'done'; total: number; failed: number }
  | { kind: 'error'; message: string };

const CONCURRENCY = 4;

/**
 * Téléchargement des tuiles de l'emprise pour jouer sans réseau (§7). Les
 * tuiles vont dans le cache que le service worker sert en premier.
 */
export function useOfflineTiles() {
  const [state, setState] = useState<DownloadState>({ kind: 'idle' });
  const [stored, setStored] = useState<number | null>(null);
  const abort = useRef<AbortController | null>(null);
  const supported = typeof caches !== 'undefined';

  const count = useCallback(async () => {
    if (!supported) return;
    setStored((await (await caches.open(OFFLINE_TILE_CACHE)).keys()).length);
  }, [supported]);
  useEffect(() => {
    void count();
    return () => abort.current?.abort();
  }, [count]);

  const download = useCallback(
    async (basemapId: BasemapId, bbox: Bbox, minZoom: number, maxZoom: number) => {
      if (!supported) return;
      abort.current?.abort();
      const ctrl = new AbortController();
      abort.current = ctrl;
      const urls = offlineUrls(getBasemap(basemapId), bbox, minZoom, maxZoom);
      const cache = await caches.open(OFFLINE_TILE_CACHE);
      let done = 0;
      let failed = 0;
      setState({ kind: 'running', done, total: urls.length, failed });
      let next = 0;
      const worker = async () => {
        while (next < urls.length && !ctrl.signal.aborted) {
          const url = urls[next++]!;
          try {
            if (!(await cache.match(url))) {
              const res = await fetch(url, { signal: ctrl.signal, mode: 'cors' });
              // 404 = hors couverture (ombrage) : normal, on ne garde rien.
              if (res.ok) await cache.put(url, res);
              else if (res.status !== 404) failed++;
            }
          } catch {
            if (!ctrl.signal.aborted) failed++;
          }
          done++;
          if (done % 10 === 0 || done === urls.length) setState({ kind: 'running', done, total: urls.length, failed });
        }
      };
      await Promise.all(Array.from({ length: CONCURRENCY }, worker));
      if (ctrl.signal.aborted) setState({ kind: 'idle' });
      else setState({ kind: 'done', total: urls.length, failed });
      void count();
    },
    [supported, count],
  );

  const cancel = useCallback(() => abort.current?.abort(), []);
  const clear = useCallback(async () => {
    abort.current?.abort();
    await caches.delete(OFFLINE_TILE_CACHE);
    setState({ kind: 'idle' });
    void count();
  }, [count]);

  return { supported, state, stored, download, cancel, clear };
}
