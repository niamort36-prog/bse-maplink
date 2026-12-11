import { useCallback, useEffect, useState } from 'react';

/** Charge une donnée et permet de la recharger après une mutation. */
export function useAsync<T>(load: () => Promise<T>, deps: readonly unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tick, setTick] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stableLoad = useCallback(load, deps);
  useEffect(() => {
    let alive = true;
    stableLoad()
      .then((d) => alive && (setData(d), setError(null)))
      .catch((e: unknown) => alive && setError(e));
    return () => {
      alive = false;
    };
  }, [stableLoad, tick]);
  return { data, error, reload: () => setTick((n) => n + 1), setData };
}
