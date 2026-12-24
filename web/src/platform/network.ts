import { useSyncExternalStore } from 'react';

type NetworkInfo = EventTarget & { type?: string };
const info = () => (navigator as Navigator & { connection?: NetworkInfo }).connection;

const subscribe = (fn: () => void) => {
  const c = info();
  window.addEventListener('online', fn);
  window.addEventListener('offline', fn);
  c?.addEventListener('change', fn);
  return () => {
    window.removeEventListener('online', fn);
    window.removeEventListener('offline', fn);
    c?.removeEventListener('change', fn);
  };
};

/** Réseau du téléphone. Le type n'est donné que par Android (Chrome et app) ; ailleurs, null tant qu'il y a du réseau. */
export function useNetwork(): 'wifi' | 'cellular' | 'none' | null {
  return useSyncExternalStore(subscribe, () => {
    const type = info()?.type;
    return !navigator.onLine ? 'none' : type === 'wifi' || type === 'cellular' ? type : null;
  });
}
