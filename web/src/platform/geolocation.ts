import { useEffect, useState } from 'react';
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

const BackgroundGeolocation = registerPlugin<BackgroundGeolocationPlugin>('BackgroundGeolocation');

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
  const [state, setState] = useState<GeoState>({ kind: 'locating' });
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
      },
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
  }, [enabled, economy, bgTitle, bgMessage, attempt]);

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
  }, [enabled, economy]);
  return state;
}
