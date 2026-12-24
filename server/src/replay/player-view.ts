import type { ChatActor, Message, ReplayMeta, ReplayObjectVersion, ReplayZoneVersion } from '@bse/shared';
import { canSeeObject, zoneForViewer } from '@bse/shared';
import type { FormerPlayer } from '../auth/sessions.js';

/** Journal de l'orga (réglages, alertes de zone, missions, notes du Marshall, points) : jamais dans le replay d'un joueur. */
const ORGA_EVENT = /^(zone|mission|referee|gps|score|command)_|^player_removed$/;
/** Ce que l'équipe seule a appris : les messages adverses captés. */
const TEAM_EVENT = /^perk_intercept$/;

export const chatActorOf = (p: FormerPlayer): ChatActor => ({ kind: 'member', membershipId: p.membershipId, teamId: p.teamId, unitId: p.unitId, level: p.level });

/**
 * Replay d'un joueur, partie finie (D128) : toutes les équipes (positions, marqueurs et dessins des joueurs), mais rien
 * de l'orga (messages, missions, notes, ses marqueurs, ses images, zones cachées), ni ce qu'un adversaire gardait
 * pour lui. `messages` : déjà limités à ce que le joueur pouvait lire. Pur.
 */
export function replayForPlayer(meta: ReplayMeta, p: FormerPlayer, messages: Message[]): ReplayMeta {
  const actor = { kind: 'member' as const, membershipId: p.membershipId, teamId: p.teamId, unitId: p.unitId, level: p.level };
  const hiddenNames = new Set(meta.zones.filter((v) => v.zone?.style.hideName).map((v) => v.zoneId));

  // Un élément devenu privé, ou une zone cachée par l'orga, disparaît à cet instant.
  const objects: ReplayObjectVersion[] = [];
  const shown = new Map<string, ReplayObjectVersion['object']>();
  for (const v of meta.objects) {
    const o = v.object;
    const before = shown.get(v.objectId);
    const shared = o.shareScope !== 'self' && o.shareScope !== 'player';
    if (o.ownerMembershipId && (shared || canSeeObject(actor, { ...o, ownerLevel: null }, meta.units))) {
      objects.push(v);
      shown.set(v.objectId, o);
    } else if (before) {
      objects.push({ ...v, action: 'delete', object: before });
      shown.delete(v.objectId);
    }
  }
  const zones: ReplayZoneVersion[] = [];
  const zoneShown = new Set<string>();
  for (const v of meta.zones) {
    if (v.zone && v.zone.visibility.mode !== 'orga') {
      zones.push({ ...v, zone: zoneForViewer(v.zone, { kind: 'member', teamId: p.teamId }) });
      zoneShown.add(v.zoneId);
    } else if (zoneShown.delete(v.zoneId)) zones.push({ ...v, zone: null });
  }

  return {
    ...meta,
    trim: null,
    events: meta.events
      .filter((e) => !ORGA_EVENT.test(e.type) && (!TEAM_EVENT.test(e.type) || (p.teamId !== null && (e.visibleToTeamIds ?? []).includes(p.teamId))))
      .map((e) => (typeof e.payload.zoneId === 'string' && hiddenNames.has(e.payload.zoneId) ? { ...e, payload: { ...e.payload, zoneName: '' } } : e)),
    objects,
    zones,
    overlays: [],
    messages: messages.filter((m) => m.senderMembershipId !== null && m.channel !== 'orga' && m.channel !== 'staff'),
  };
}
