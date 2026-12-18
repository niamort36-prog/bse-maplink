import { useCallback, useEffect, useState } from 'react';
import { medicOpenUrl, medicReturnOf, MEDIC_RETURN_PARAM, type MedicAccess } from '@bse/shared';
import { api } from '../api/client';
import { writeCache } from '../offline/localCache';
import type { LiveSocket } from '../live/useLiveGame';

/** Gardés sous `bse.medic.*` (accès, tirages pas encore envoyés), effacés en quittant la partie. */
const accessKey = (gameId: string) => `bse.medic.access.${gameId}`;
const pendingKey = (gameId: string) => `bse.medic.pending.${gameId}`;
const OFF: MedicAccess = { enabled: false, appUrl: '', code: '', medicTeamId: null };
type Pending = { id: string; card: string; severity: string; source: string };
/** Un seul envoi à la fois (montages répétés, reconnexion) : sinon un tirage partirait deux fois. */
let flushing: Promise<void> | null = null;

const read = <T,>(key: string, fallback: T): T => {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
};

/**
 * Bouton médical (D103) : ouvre BSE Médical sur la partie et l'équipe rattachées, avec
 * l'adresse de retour ; au retour, le tirage rendu dans l'adresse est noté sur
 * l'appareil puis envoyé (le serveur y met l'heure et la position).
 */
export function useMedic({ socket, gameId, name, onSent }: { socket: LiveSocket | null; gameId: string | null; name: string; onSent?: (card: string, queued: boolean) => void }) {
  const [access, setAccess] = useState<MedicAccess>(() => (gameId ? read(accessKey(gameId), OFF) : OFF));

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const a = await api<MedicAccess>(`/games/${gameId}/medic`, { as: 'player' }).catch(() => null);
    if (a) {
      writeCache(accessKey(gameId), a);
      setAccess(a);
    }
  }, [gameId]);

  const flush = useCallback((): Promise<void> => {
    if (!gameId) return Promise.resolve();
    flushing ??= send(gameId).finally(() => {
      flushing = null;
    });
    return flushing;
  }, [gameId]);

  async function send(gameId: string) {
    // Jusqu'à épuisement : un tirage ajouté pendant l'envoi part dans la même passe.
    for (let d = read<Pending[]>(pendingKey(gameId), [])[0]; d; d = read<Pending[]>(pendingKey(gameId), [])[0]) {
      try {
        await api(`/games/${gameId}/medic/draws`, { as: 'player', method: 'POST', body: d });
      } catch (e) {
        // Réseau absent : on garde. Refus du serveur (liaison coupée…) : inutile de réessayer.
        const status = (e as { status?: number }).status;
        if (!status || status >= 500 || status === 429) return;
      }
      localStorage.setItem(pendingKey(gameId), JSON.stringify(read<Pending[]>(pendingKey(gameId), []).filter((x) => x.id !== d.id)));
    }
  }

  // Retour de BSE Médical : le tirage est dans l'adresse, qu'on nettoie aussitôt.
  useEffect(() => {
    if (!gameId) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has(MEDIC_RETURN_PARAM)) return;
    const draw = medicReturnOf(url.search);
    url.searchParams.delete(MEDIC_RETURN_PARAM);
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (!draw) return;
    const list = read<Pending[]>(pendingKey(gameId), []);
    localStorage.setItem(pendingKey(gameId), JSON.stringify([...list, { id: crypto.randomUUID(), ...draw }]));
    const label = [draw.card, draw.severity].filter(Boolean).join(' · ');
    void flush().then(() => onSent?.(label, read<Pending[]>(pendingKey(gameId), []).length > 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameId]);

  useEffect(() => {
    if (!gameId) return;
    setAccess(read(accessKey(gameId), OFF));
    void refresh();
    void flush();
  }, [gameId, refresh, flush]);

  useEffect(() => {
    if (!socket) return;
    const onChanged = () => void refresh();
    const onConnect = () => {
      void refresh();
      void flush();
    };
    socket.on('medic:changed', onChanged);
    socket.on('connect', onConnect);
    return () => {
      socket.off('medic:changed', onChanged);
      socket.off('connect', onConnect);
    };
  }, [socket, refresh, flush]);

  /** Ouvre BSE Médical à la place de la carte ; il revient ici une fois la carte fermée. */
  const open = useCallback(() => {
    if (!access.enabled || !access.medicTeamId || !access.appUrl) return;
    const back = new URL(window.location.href);
    back.searchParams.delete(MEDIC_RETURN_PARAM);
    window.location.assign(medicOpenUrl(access.appUrl, { code: access.code, medicTeamId: access.medicTeamId, name, returnUrl: back.toString() }));
  }, [access, name]);

  return { enabled: access.enabled && !!access.medicTeamId, open };
}
