import type { LiveMember, LivePosition, LiveSnapshot, LiveUnit, PlayerStatus } from '@bse/shared';

/**
 * Applique les événements temps réel à la photo locale. Pur et testé : le
 * client ne décide rien (§0.5), il ne fait que refléter ce que le serveur
 * a déjà filtré pour lui.
 */
export type LiveEvent =
  | { type: 'snapshot'; snapshot: LiveSnapshot }
  | { type: 'position'; membershipId: string; position: LivePosition }
  | { type: 'status'; membershipId: string; status: PlayerStatus }
  | { type: 'presence'; membershipId: string; online: boolean }
  | { type: 'upsert'; member: LiveMember }
  | { type: 'removed'; membershipId: string }
  | { type: 'gameStatus'; status: string }
  /** Outils retirés aux joueurs (D95). */
  | { type: 'features'; disabled: string[] }
  /** ORBAT d'une équipe remplacé en entier. */
  | { type: 'units'; teamId: string; units: LiveUnit[] }
  /** Session terminée : plus rien ne doit rester affiché. */
  | { type: 'reset' };

const patch = (s: LiveSnapshot, id: string, change: (m: LiveMember) => LiveMember): LiveSnapshot => {
  const i = s.members.findIndex((m) => m.membershipId === id);
  if (i < 0) return s;
  const members = s.members.slice();
  members[i] = change(members[i]!);
  return { ...s, members };
};

export function applyLiveEvent(state: LiveSnapshot | null, e: LiveEvent): LiveSnapshot | null {
  if (e.type === 'snapshot') return e.snapshot;
  if (e.type === 'reset') return null;
  if (!state) return state;
  switch (e.type) {
    case 'position':
      return patch(state, e.membershipId, (m) => {
        // Un message en retard ne doit pas ramener le membre en arrière.
        if (m.position && m.position.recordedAt > e.position.recordedAt) return m;
        return { ...m, position: e.position };
      });
    case 'status':
      return patch(state, e.membershipId, (m) => ({ ...m, status: e.status }));
    case 'presence':
      return patch(state, e.membershipId, (m) => ({ ...m, online: e.online }));
    case 'upsert': {
      const exists = state.members.some((m) => m.membershipId === e.member.membershipId);
      return exists
        ? patch(state, e.member.membershipId, (m) => ({ ...e.member, position: e.member.position ?? m.position }))
        : { ...state, members: [...state.members, e.member] };
    }
    case 'removed':
      return { ...state, members: state.members.filter((m) => m.membershipId !== e.membershipId) };
    case 'gameStatus':
      return { ...state, gameStatus: e.status };
    case 'features':
      return { ...state, disabledFeatures: e.disabled };
    case 'units': {
      // Garder l'ordre de création : les unités des autres équipes d'abord, puis celles-ci.
      const others = state.units.filter((u) => u.teamId !== e.teamId);
      return { ...state, units: [...others, ...e.units] };
    }
  }
}
