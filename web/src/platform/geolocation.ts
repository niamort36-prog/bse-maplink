import { useEffect, useState } from 'react';

export interface Fix {
  lon: number;
  lat: number;
  accuracy: number;
  /** Cap en degrés, si l'appareil le fournit (souvent seulement en mouvement). */
  heading: number | null;
  timestamp: number;
}

export type GeoState = { kind: 'locating' } | { kind: 'denied' } | { kind: 'unavailable' } | { kind: 'fix'; fix: Fix };

/** `economy` : on accepte un relevé plus ancien, le GPS se réveille moins souvent. */
export function useGeolocation(enabled = true, economy = false): GeoState {
  const [state, setState] = useState<GeoState>({ kind: 'locating' });
  useEffect(() => {
    if (!enabled) return;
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
