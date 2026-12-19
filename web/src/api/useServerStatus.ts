import { useEffect, useState } from 'react';
import { api } from './client';

export type ServerStatus = 'checking' | 'online' | 'offline';

/** Sonde /health toutes les 15 s. Ne bloque jamais l'interface (§2.3 offline-first). */
export function useServerStatus(): ServerStatus {
  const [status, setStatus] = useState<ServerStatus>('checking');
  useEffect(() => {
    let alive = true;
    const probe = () =>
      api<{ status: string }>('/health')
        .then((h) => alive && setStatus(h.status === 'ok' ? 'online' : 'offline'))
        .catch(() => alive && setStatus('offline'));
    void probe();
    // Page cachée : pas de sonde (le réseau réveillé toutes les 15 s coûte de la batterie) ; une au retour.
    const timer = setInterval(() => document.visibilityState !== 'hidden' && void probe(), 15_000);
    const onVisible = () => document.visibilityState === 'visible' && void probe();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  return status;
}
