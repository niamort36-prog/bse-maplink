import {
  affiliationFor,
  aggregateByUnit,
  roleSidc,
  sidcFor,
  STALE_AFTER_MS,
  UNIT_SYMBOL_ENTITY,
  type LiveMember,
  type UnitSymbol,
  type LiveSnapshot,
  type PlayerStatus,
} from '@bse/shared';

/**
 * Ce que la carte dessine, calculé depuis la photo déjà filtrée par le
 * serveur. Pur : affichage seulement, aucune règle de jeu.
 */
export interface SymbolSpec {
  sidc: string;
  /** Couleur de remplissage imposée (vue orga : vraie couleur d'équipe) ; sinon BLUFOR/REDFOR. */
  fill: string | null;
  /** Sous le symbole d'un membre : son indicatif. */
  label: string | null;
  /** Escouade (§4.4) : nom en haut à gauche, fréquence en bas à gauche. */
  topLeft: string | null;
  bottomLeft: string | null;
  /** Couleur d'escouade (§4.9) : nom d'escouade et indicatif écrits dans cette couleur. */
  accent: string | null;
  status: PlayerStatus;
  /** Cap arrondi (on évite une image par degré). */
  heading: number | null;
}

export interface MapSymbol {
  id: string;
  kind: 'member' | 'unit';
  lon: number;
  lat: number;
  spec: SymbolSpec;
  /** Position trop vieille ou membre déconnecté : affiché estompé. */
  stale: boolean;
}

export const specKey = (s: SymbolSpec) =>
  ['bse', s.sidc, s.fill ?? '', s.label ?? '', s.topLeft ?? '', s.bottomLeft ?? '', s.accent ?? '', s.status, s.heading ?? ''].join('|');

const roundHeading = (h: number | null) => (h === null ? null : (Math.round(h / 15) * 15) % 360);

export interface Viewer {
  /** Équipe du joueur ; `null` pour l'orga omniscient. */
  teamId: string | null;
  omniscient: boolean;
  /** Le joueur lui-même est dessiné à part (marqueur « moi »). */
  selfId?: string | null;
  /** Replay (§4.3) : couleur imposée par équipe (BLUFOR bleu, nuances de rouge). */
  fills?: ReadonlyMap<string, string>;
}

export function buildMapSymbols(snapshot: LiveSnapshot, zoom: number, viewer: Viewer, now: number): MapSymbol[] {
  const teamColor = new Map(snapshot.teams.map((t) => [t.id, t.color]));
  const affiliation = (teamId: string | null) =>
    viewer.omniscient ? 'friend' : affiliationFor(viewer.teamId, teamId);
  const fill = (teamId: string | null) =>
    teamId && viewer.fills?.has(teamId) ? viewer.fills.get(teamId)! : viewer.omniscient && teamId ? (teamColor.get(teamId) ?? null) : null;
  const isStale = (m: LiveMember) =>
    !m.online || !m.position || now - Date.parse(m.position.recordedAt) > STALE_AFTER_MS;

  const unitById = new Map(snapshot.units.map((u) => [u.id, u]));
  const memberSymbol = (m: LiveMember): MapSymbol => {
    const unit = m.unitId ? unitById.get(m.unitId) : undefined;
    // Le chef porte le nom et la fréquence de son escouade, même en zoom proche.
    const leads = unit?.leaderMembershipId === m.membershipId;
    return {
      id: m.membershipId,
      kind: 'member',
      lon: m.position!.lon,
      lat: m.position!.lat,
      stale: isStale(m),
      spec: {
        sidc: roleSidc(m.individualRole, affiliation(m.teamId)),
        fill: fill(m.teamId),
        label: m.callsign || m.nickname,
        topLeft: leads ? unit!.name : null,
        bottomLeft: leads ? unit!.radioFrequency : null,
        accent: unit?.color ?? null,
        status: m.status,
        heading: roundHeading(m.position!.heading),
      },
    };
  };

  const members = snapshot.members.filter((m) => m.position && m.membershipId !== viewer.selfId);

  // Zoom proche : chacun son symbole (§4.4).
  if (zoom >= snapshot.aggregationZoom) return members.map(memberSymbol);

  // Zoom éloigné : un symbole par escouade, posé sur son chef. Le joueur
  // lui-même compte pour placer son escouade, même s'il n'est pas dessiné.
  const all = snapshot.members.filter((m) => m.position);
  const { groups, loose } = aggregateByUnit(all, snapshot.units);
  const unitSymbols = groups.map(
    (g): MapSymbol => ({
      id: `unit:${g.unit.id}`,
      kind: 'unit',
      lon: g.anchor.position!.lon,
      lat: g.anchor.position!.lat,
      stale: g.members.every(isStale),
      spec: {
        sidc: sidcFor({ affiliation: affiliation(g.unit.teamId), echelon: g.unit.kind, entity: UNIT_SYMBOL_ENTITY[g.unit.symbol as UnitSymbol] }),
        fill: fill(g.unit.teamId),
        label: null,
        topLeft: g.unit.name,
        bottomLeft: g.unit.radioFrequency,
        accent: g.unit.color,
        status: 'alive',
        heading: null,
      },
    }),
  );
  return [...unitSymbols, ...loose.filter((m) => m.membershipId !== viewer.selfId).map(memberSymbol)];
}
