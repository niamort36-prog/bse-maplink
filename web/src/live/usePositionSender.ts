import { useEffect, useRef } from 'react';
import { SEND_POLICY, shouldSendPosition, type PositionBacklog, type PositionInput } from '@bse/shared';
import type { Fix } from '../platform/geolocation';
import { useBacklog } from '../offline/backlog';
import type { Connection } from './useLiveGame';

interface Recording {
  membershipId: string;
  /** Partie en jeu : la trace hors ligne n'a de sens que pour le replay. */
  enabled: boolean;
  /** Écart horloge serveur − locale : les points sont datés à l'heure du serveur. */
  clockSkew: number;
  sendBacklog: (b: PositionBacklog) => Promise<boolean>;
}

/**
 * Envoi direct, sans le socket (app Android en arrière-plan, D66) : écran éteint,
 * le réseau de la vue web est bridé, la position passe par `POST /me/position`.
 */
export type DirectSend = (p: PositionInput) => Promise<boolean>;

/**
 * Envoie la position selon la cadence §7 (intervalle, seuil de déplacement,
 * battement). À la reconnexion, la position courante repart aussitôt. Hors
 * ligne, la trace est gardée et versée à l'historique au retour du réseau.
 */
export function usePositionSender(
  fix: Fix | null,
  connection: Connection,
  economy: boolean,
  send: (p: PositionInput) => boolean,
  recording?: Recording,
  sendDirect?: DirectSend,
) {
  const last = useRef<{ lon: number; lat: number; at: number } | null>(null);
  const latestFix = useRef(fix);
  latestFix.current = fix;
  const rec = useRef(recording);
  rec.current = recording;
  const direct = useRef(sendDirect);
  direct.current = sendDirect;
  const attemptRef = useRef<() => void>(() => {});
  const inFlight = useRef(false);

  useEffect(() => {
    if (connection !== 'online') {
      last.current = null;
      return;
    }
    // Retour du réseau : la trace gardée part en un envoi, puis on l'oublie.
    const r = rec.current;
    const { membershipId, points, clear } = useBacklog.getState();
    if (!r || points.length === 0) return;
    if (membershipId !== r.membershipId) return clear();
    void r.sendBacklog({ points }).then((done) => done && clear());
  }, [connection]);

  useEffect(() => {
    const policy = SEND_POLICY[economy ? 'economy' : 'normal'];
    const attempt = () => {
      const f = latestFix.current;
      if (!f) return;
      const d = direct.current;
      if (d && document.visibilityState === 'hidden') {
        // Arrière-plan : envoi direct, même socket coupé ; en cas d'échec, la trace est gardée.
        const next = { lon: f.lon, lat: f.lat, at: Date.now() };
        if (inFlight.current || !shouldSendPosition(last.current, { ...next, accuracy: f.accuracy }, policy)) return;
        inFlight.current = true;
        void d({ lon: f.lon, lat: f.lat, accuracy: f.accuracy, heading: f.heading, speed: null }).then((ok) => {
          inFlight.current = false;
          if (ok) last.current = next;
          else {
            const r = rec.current;
            if (r?.enabled) {
              useBacklog.getState().push(r.membershipId, { lon: f.lon, lat: f.lat, at: next.at + r.clockSkew, accuracy: f.accuracy, heading: f.heading }, policy);
            }
          }
        });
        return;
      }
      if (connection !== 'online') {
        const r = rec.current;
        if (r?.enabled) {
          useBacklog.getState().push(r.membershipId, { lon: f.lon, lat: f.lat, at: Date.now() + r.clockSkew, accuracy: f.accuracy, heading: f.heading }, policy);
        }
        return;
      }
      const next = { lon: f.lon, lat: f.lat, at: Date.now() };
      if (!shouldSendPosition(last.current, { ...next, accuracy: f.accuracy }, policy)) return;
      const sent = send({ lon: f.lon, lat: f.lat, accuracy: f.accuracy, heading: f.heading, speed: null });
      if (sent) last.current = next;
    };
    attemptRef.current = attempt;
    attempt();
    // Le GPS peut se taire quand on est immobile : le battement passe par cette minuterie.
    const timer = window.setInterval(attempt, 1_000);
    return () => window.clearInterval(timer);
  }, [economy, send, connection, fix === null]);

  // En arrière-plan, les minuteries de la vue web sont ralenties : chaque nouvelle position déclenche l'envoi.
  useEffect(() => {
    if (fix && direct.current && document.visibilityState === 'hidden') attemptRef.current();
  }, [fix]);
}
