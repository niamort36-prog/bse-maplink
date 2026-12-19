import { useCallback, useEffect, useRef, useState } from 'react';
import type { InterceptedMessage, PerkActivation, PerkGrant, RevealedMember } from '@bse/shared';
import { api, type Identity } from '../api/client';
import type { LiveSocket } from '../live/useLiveGame';

/**
 * Perks (§5) côté client : dotations de mon équipe (ou de toutes pour l'orga),
 * perks en cours visibles, ennemis révélés par nos drones. Rien n'est décidé
 * ici : le serveur envoie déjà ce qu'on a le droit de voir.
 */
export function usePerks({
  socket,
  gameId,
  as,
  onJammed,
  onIntercept,
}: {
  socket: LiveSocket | null;
  gameId: string | null;
  as: Identity;
  onJammed?: (activationId: string) => void;
  /** Interception radio (D84) : message rapide adverse capté par notre équipe. */
  onIntercept?: (m: InterceptedMessage) => void;
}) {
  const [grants, setGrants] = useState<PerkGrant[]>([]);
  const [activations, setActivations] = useState<PerkActivation[]>([]);
  const [reveals, setReveals] = useState<Record<string, RevealedMember[]>>({});
  /** Fin du brouillage de ma carte (D61), décidé par le serveur. */
  const [mapJammedUntil, setMapJammedUntil] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const onJammedRef = useRef(onJammed);
  onJammedRef.current = onJammed;
  const onInterceptRef = useRef(onIntercept);
  onInterceptRef.current = onIntercept;
  /** Messages captés par nos interceptions radio (D84), les plus récents en dernier. */
  const [intercepts, setIntercepts] = useState<InterceptedMessage[]>([]);

  const refresh = useCallback(async () => {
    if (!gameId) return;
    const res = await api<{ grants: PerkGrant[]; activations: PerkActivation[]; mapJammedUntil?: string | null }>(`/games/${gameId}/perks`, { as }).catch(() => null);
    if (!res) return;
    setGrants(res.grants);
    setActivations(res.activations);
    setMapJammedUntil(res.mapJammedUntil ?? null);
  }, [gameId, as]);

  useEffect(() => {
    if (!socket || !gameId) return;
    const onConnect = () => void refresh();
    const upsert = (a: PerkActivation) => a.gameId === gameId && setActivations((list) => (list.some((x) => x.id === a.id) ? list.map((x) => (x.id === a.id ? a : x)) : [...list, a]));
    const reveal = ({ activationId, members }: { activationId: string; members: RevealedMember[] }) => setReveals((r) => ({ ...r, [activationId]: members }));
    const jammed = ({ activationId }: { activationId: string }) => onJammedRef.current?.(activationId);
    const mapJammed = ({ until }: { until: string | null }) => setMapJammedUntil(until);
    const intercept = (m: InterceptedMessage) => {
      setIntercepts((list) => [...list.slice(-49), m]);
      onInterceptRef.current?.(m);
    };
    socket.on('connect', onConnect);
    socket.on('perk:grants', onConnect);
    socket.on('perk:upserted', upsert);
    socket.on('perk:reveal', reveal);
    socket.on('perk:jammed', jammed);
    socket.on('perk:mapJammed', mapJammed);
    socket.on('perk:intercept', intercept);
    if (socket.connected) onConnect();
    return () => {
      socket.off('connect', onConnect);
      socket.off('perk:grants', onConnect);
      socket.off('perk:upserted', upsert);
      socket.off('perk:reveal', reveal);
      socket.off('perk:jammed', jammed);
      socket.off('perk:mapJammed', mapJammed);
      socket.off('perk:intercept', intercept);
    };
  }, [socket, gameId, refresh]);

  // Comptes à rebours ; un perk terminé disparaît de lui-même (fin lue dans endsAt). La minuterie
  // ne tourne que s'il y a un perk ou un brouillage en cours : chaque seconde recalcule tout l'écran.
  const ticking =
    activations.some((a) => !a.cancelledAt && Date.parse(a.endsAt) > now) ||
    (!!mapJammedUntil && Date.parse(mapJammedUntil) > now) ||
    grants.some((g) => !!g.readyAt && Date.parse(g.readyAt) > now);
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [ticking]);
  // Une nouvelle activation repart de l'heure courante.
  useEffect(() => setNow(Date.now()), [activations, mapJammedUntil, grants]);
  const live = activations.filter((a) => !a.cancelledAt && Date.parse(a.endsAt) > now);
  const liveIds = new Set(live.map((a) => a.id));
  const revealed = Object.entries(reveals)
    .filter(([id]) => liveIds.has(id) && !live.find((a) => a.id === id)?.neutralizedAt)
    .flatMap(([, list]) => list);

  const launch = useCallback(
    (perkId: string, center: [number, number], flagId?: string) =>
      api<PerkActivation>(`/games/${gameId}/perks/${perkId}/activate`, { as, method: 'POST', body: flagId ? { center, flagId } : { center } }),
    [gameId, as],
  );

  // Le serveur annonce la fin ; l'heure de fin couvre une coupure réseau pendant le brouillage.
  const jammedUntil = mapJammedUntil && Date.parse(mapJammedUntil) > now ? mapJammedUntil : null;

  return { grants, activations: live, revealed, intercepts, now, refresh, launch, mapJammedUntil: jammedUntil };
}
