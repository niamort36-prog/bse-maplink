import { useEffect, useRef } from 'react';
import { SEND_POLICY, shouldSendPosition, type PositionInput } from '@bse/shared';
import type { Fix } from '../platform/geolocation';
import type { Connection } from './useLiveGame';

/**
 * Envoie la position selon la cadence §7 (intervalle, seuil de déplacement,
 * battement). À la reconnexion, la position courante repart aussitôt.
 */
export function usePositionSender(
  fix: Fix | null,
  connection: Connection,
  economy: boolean,
  send: (p: PositionInput) => boolean,
) {
  const last = useRef<{ lon: number; lat: number; at: number } | null>(null);
  const latestFix = useRef(fix);
  latestFix.current = fix;

  useEffect(() => {
    if (connection !== 'online') last.current = null;
  }, [connection]);

  useEffect(() => {
    const policy = SEND_POLICY[economy ? 'economy' : 'normal'];
    const attempt = () => {
      const f = latestFix.current;
      if (!f) return;
      const next = { lon: f.lon, lat: f.lat, at: Date.now() };
      if (!shouldSendPosition(last.current, next, policy)) return;
      const sent = send({ lon: f.lon, lat: f.lat, accuracy: f.accuracy, heading: f.heading, speed: null });
      if (sent) last.current = next;
    };
    attempt();
    // Le GPS peut se taire quand on est immobile : le battement passe par cette minuterie.
    const timer = window.setInterval(attempt, 1_000);
    return () => window.clearInterval(timer);
  }, [economy, send, connection, fix === null]);
}
