import { useMemo } from 'react';
import type { LiveSnapshot, Zone } from '@bse/shared';
import { useLiveGame } from '../live/useLiveGame';
import type { Viewer } from '../live/features';
import { useMapObjects } from '../objects/useMapObjects';
import type { ShownObject } from '../objects/outbox';
import { usePerks } from '../perks/usePerks';
import { usePlayerSession } from '../state/playerSession';
import { useZones } from '../zones/useZones';

/** Ce que l'on voit de la partie en transparence dans son sandbox. */
export interface Ghosts {
  snapshot: LiveSnapshot | null;
  viewer: Viewer;
  objects: ShownObject[];
  zones: Zone[];
}

const NOBODY = { membershipId: null, name: '', teamId: null, unitId: null };
/** Retirés de la partie, ils n'empêchent pas de dessiner un plan ; les autres outils restent retirés. */
const DRAWING = ['markers', 'photos'];

/**
 * La partie qui attend derrière son sandbox (D126). Elle reste reliée avec sa propre session : on n'y voit que
 * ce qu'on a déjà le droit d'y voir, brouillage de carte compris.
 */
export function useWaitingGame(parentId: string | null) {
  const other = usePlayerSession((s) => s.other);
  const slot = parentId && other?.profile.game.id === parentId ? other : null;
  const p = slot?.profile;
  const gameId = p?.game.id ?? null;
  const live = useLiveGame({ token: slot?.token ?? null, cacheId: p?.membershipId ?? null, waiting: true });
  const owner = useMemo(
    () => (p ? { membershipId: p.membershipId, name: p.callsign || p.nickname, teamId: p.team?.id ?? null, unitId: p.unit?.id ?? null } : NOBODY),
    [p?.membershipId, p?.callsign, p?.nickname, p?.team?.id, p?.unit?.id], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const objects = useMapObjects({ socket: live.socket, gameId, as: 'waiting', owner });
  const { zones } = useZones({ socket: live.socket, gameId, as: 'waiting' });
  const jammed = !!usePerks({ socket: live.socket, gameId, as: 'waiting' }).mapJammedUntil;

  const viewer = useMemo<Viewer>(() => ({ teamId: owner.teamId, omniscient: false, selfId: owner.membershipId }), [owner]);
  const ghosts = useMemo<Ghosts | null>(
    () => (gameId ? { snapshot: jammed ? null : live.snapshot, viewer, objects: jammed ? [] : objects.objects, zones } : null),
    [gameId, jammed, live.snapshot, viewer, objects.objects, zones],
  );
  const disabled = live.snapshot?.disabledFeatures;
  const toolsOff = useMemo(() => (gameId ? (disabled ?? []) : []).filter((f) => !DRAWING.includes(f)), [gameId, disabled]);
  return { slot, live, objects, ghosts, toolsOff };
}
export type WaitingGame = ReturnType<typeof useWaitingGame>;
