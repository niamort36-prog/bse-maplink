import { useCallback, useEffect, useState } from 'react';
import { ApiRequestError } from '../api/client';

/** Délai avant le n-ième nouvel essai après une coupure : 2 s, 4 s, 8 s… jusqu'à 30 s. */
export function retryDelay(attempt: number): number {
  return Math.min(30_000, 2_000 * 2 ** Math.max(0, attempt));
}

const isNetworkError = (e: unknown) => e instanceof ApiRequestError && e.code === 'NETWORK';

/**
 * Charge une donnée et permet de la recharger après une mutation. Serveur injoignable (redémarrage, réseau du
 * terrain, D109) : nouvel essai tout seul, de plus en plus espacé, et tout de suite au retour du réseau ou de
 * l'écran ; la page ne reste plus bloquée sur « Serveur injoignable ».
 */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableLoad = useCallback(load, deps);
  useEffect(() => {
    let alive = true;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      clearTimeout(timer);
      timer = undefined;
      stableLoad()
        .then((d) => alive && (setData(d), setError(null)))
        .catch((e: unknown) => {
          if (!alive) return;
          setError(e);
          if (isNetworkError(e)) timer = setTimeout(run, retryDelay(attempt++));
        });
    };
    // Une attente en cours repart tout de suite quand le réseau ou l'écran revient.
    const wake = () => {
      if (timer !== undefined && document.visibilityState !== 'hidden') run();
    };
    run();
    window.addEventListener('online', wake);
    document.addEventListener('visibilitychange', wake);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('online', wake);
      document.removeEventListener('visibilitychange', wake);
    };
  }, [stableLoad, tick]);
  return { data, error, reload: () => setTick((n) => n + 1), setData };
}
