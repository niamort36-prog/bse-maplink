import { useEffect } from 'react';
import { KeepAwake } from '@capacitor-community/keep-awake';
import { isNative } from './native';

export const wakeLockSupported = isNative || (typeof navigator !== 'undefined' && 'wakeLock' in navigator);

/**
 * Maintient l'écran allumé tant que `active` est vrai (§7, choix du joueur).
 * App Android : verrou natif. Navigateur : le verrou est relâché quand l'onglet
 * passe en arrière-plan, on le reprend au retour.
 */
export function useWakeLock(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    if (isNative) {
      void KeepAwake.keepAwake().catch(() => {});
      return () => void KeepAwake.allowSleep().catch(() => {});
    }
    if (!wakeLockSupported) return;
    let sentinel: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = async () => {
      try {
        sentinel = await navigator.wakeLock.request('screen');
        if (cancelled) await sentinel.release();
      } catch {
        // Refus silencieux (batterie faible, onglet caché) : l'app reste utilisable.
      }
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') void acquire();
    };
    void acquire();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisible);
      void sentinel?.release();
    };
  }, [active]);
}
