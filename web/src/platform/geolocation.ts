import { useCallback, useEffect, useState } from 'react';
import { registerPlugin } from '@capacitor/core';
import type { BackgroundGeolocationPlugin } from '@capacitor-community/background-geolocation';
import { isNative } from './native';

export interface Fix {
  lon: number;
  lat: number;
  accuracy: number;
  /** Cap en degrés, si l'appareil le fournit (souvent seulement en mouvement). */
  heading: number | null;
  timestamp: number;
}

export type GeoState = { kind: 'locating' } | { kind: 'denied' } | { kind: 'unavailable' } | { kind: 'fix'; fix: Fix };

/** Texte de la notification permanente qui accompagne le suivi écran éteint (app Android). */
export interface BackgroundNotice {
  title: string;
  message: string;
}

/**
 * Cadence du GPS dans l'app Android (D106, option `interval` ajoutée au plugin par patches/) : l'envoi
 * se fait au plus toutes les 3 s (10 s en économie), un relevé par seconde ne servait à rien et
 * gardait la puce GPS au maximum. Ignoré par l'app iPhone (iOS règle seul sa cadence) et par une
 * app Android d'avant la version native 4 (1 s, comme avant).
 */
export const NATIVE_GPS_INTERVAL_MS = { normal: 2_000, economy: 5_000 } as const;

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

/**
 * Un relevé qui ne change rien de visible (moins d'un mètre, même précision à 2 m près, même
 * cap à 5° près) n'est pas transmis à l'écran : le GPS en donne un par seconde, et chacun
 * recalculerait tout l'écran du joueur. Au moins un relevé toutes les 5 s passe quand même.
 */
export function isSignificantFix(prev: Fix | null, next: Fix): boolean {
  if (!prev) return true;
  if (next.timestamp - prev.timestamp >= 5_000) return true;
  if (Math.abs(next.accuracy - prev.accuracy) > 2) return true;
  if ((prev.heading === null) !== (next.heading === null)) return true;
  if (prev.heading !== null && next.heading !== null) {
    const d = Math.abs(((next.heading - prev.heading + 540) % 360) - 180);
    if (d > 5) return true;
  }
  const dLat = (next.lat - prev.lat) * 111_320;
  const dLon = (next.lon - prev.lon) * 111_320 * Math.cos((prev.lat * Math.PI) / 180);
  return dLat * dLat + dLon * dLon >= 1;
}

/** Ouvre les réglages de l'app (permission de position refusée « définitivement »). */
export function openLocationSettings(): void {
  if (isNative) void BackgroundGeolocation.openSettings().catch(() => {});
}

/**
 * Position de l'appareil.
 * - `economy` : on accepte un relevé plus ancien, le GPS se réveille moins souvent.
 * - `background` (app Android, D66) : le suivi continue écran éteint ou app en
 *   arrière-plan, signalé par une notification permanente (service Android
 *   « location » démarré app visible : pas de permission de position en arrière-plan).
 */
export function useGeolocation(enabled = true, economy = false, background?: BackgroundNotice): GeoState {
  const [state, setRawState] = useState<GeoState>({ kind: 'locating' });
  const setState = useCallback((next: GeoState) => {
    setRawState((prev) => (next.kind === 'fix' && prev.kind === 'fix' && !isSignificantFix(prev.fix, next.fix) ? prev : next));
  }, []);
  const bgTitle = background?.title;
  const bgMessage = background?.message;
  // App Android : après un refus, on réessaie au retour dans l'app (le joueur a pu autoriser
  // la position dans les réglages entre-temps).
  const [attempt, setAttempt] = useState(0);
  const denied = state.kind === 'denied';
  useEffect(() => {
    if (!isNative || !denied) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') setAttempt((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [denied]);

  useEffect(() => {
    if (!enabled || !isNative) return;
    let id: string | null = null;
    let cancelled = false;
    void BackgroundGeolocation.addWatcher(
      {
        backgroundTitle: bgTitle,
        backgroundMessage: bgMessage,
        requestPermissions: true,
        stale: false,
        distanceFilter: economy ? 5 : 0,
        interval: NATIVE_GPS_INTERVAL_MS[economy ? 'economy' : 'normal'],
      } as Parameters<BackgroundGeolocationPlugin['addWatcher']>[0],
      (location, error) => {
        if (error) {
          setState(error.code === 'NOT_AUTHORIZED' ? { kind: 'denied' } : { kind: 'unavailable' });
          return;
        }
        if (!location) return;
        setState({
          kind: 'fix',
          fix: {
            lon: location.longitude,
            lat: location.latitude,
            accuracy: location.accuracy,
            heading: location.bearing ?? null,
            timestamp: location.time ?? Date.now(),
          },
        });
      },
    ).then(
      (watcherId) => {
        if (cancelled) void BackgroundGeolocation.removeWatcher({ id: watcherId });
        else id = watcherId;
      },
      () => setState({ kind: 'unavailable' }),
    );
    return () => {
      cancelled = true;
      if (id) void BackgroundGeolocation.removeWatcher({ id });
    };
  }, [enabled, economy, bgTitle, bgMessage, attempt, setState]);

  useEffect(() => {
    if (!enabled || isNative) return;
    if (!('geolocation' in navigator)) {
      setState({ kind: 'unavailable' });
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) =>
        setState({
          kind: 'fix',
          fix: {
            lon: p.coords.longitude,
            lat: p.coords.latitude,
            accuracy: p.coords.accuracy,
            heading: p.coords.heading ?? null,
            timestamp: p.timestamp,
          },
        }),
      (err) => setState(err.code === err.PERMISSION_DENIED ? { kind: 'denied' } : { kind: 'unavailable' }),
      // La haute précision reste : un relevé par antenne (centaines de mètres) ne sert à rien sur un terrain.
      { enableHighAccuracy: true, maximumAge: economy ? 10_000 : 2_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [enabled, economy, setState]);
  return state;
}
