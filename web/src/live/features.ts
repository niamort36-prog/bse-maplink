import {
  affiliationFor,
  aggregateByUnit,
  MARSHAL_SIDC,
  roleSidc,
  sidcFor,
  STALE_AFTER_MS,
  UNIT_SYMBOL_ENTITY,
  type LiveMember,
  type LiveUnit,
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
  /** Filtre d'affichage des unités choisi sur l'appareil (affichage seulement). */
  filter?: UnitFilter;
}

/**
 * Niveau d'affichage : `auto` = chacun son symbole de près, l'escouade de loin ;
 * `units` = toujours un symbole par unité ; `sections` = un symbole par unité du
 * sommet (section), les sous-unités y remontent. Hors `auto`, les joueurs sans
 * unité ne sont pas dessinés (« seulement les unités »).
 */
export const UNIT_DISPLAYS = ['auto', 'units', 'sections'] as const;
export type UnitDisplay = (typeof UNIT_DISPLAYS)[number];

export interface UnitFilter {
  display: UnitDisplay;
  /** Unités masquées, avec toutes leurs sous-unités. */
  hiddenUnits: ReadonlySet<string>;
  hiddenTeams: ReadonlySet<string>;
}

export const NO_FILTER: UnitFilter = { display: 'auto', hiddenUnits: new Set(), hiddenTeams: new Set() };

/** Unités masquées et toutes leurs descendantes. Pur. */
export function hiddenSubtree(units: readonly Pick<LiveUnit, 'id' | 'parentId'>[], hidden: ReadonlySet<string>): Set<string> {
  const out = new Set<string>();
  const parentOf = new Map(units.map((u) => [u.id, u.parentId]));
  for (const u of units) {
    for (let id: string | null | undefined = u.id, guard = 0; id && guard < 50; id = parentOf.get(id), guard++) {
      if (hidden.has(id)) {
        out.add(u.id);
        break;
      }
    }
  }
  return out;
}

/** Unité du sommet (section) d'une unité. Pur. */
export function rootUnit(unitId: string, units: ReadonlyMap<string, Pick<LiveUnit, 'id' | 'parentId'>>): string {
  let id = unitId;
  for (let guard = 0; guard < 50; guard++) {
    const parent = units.get(id)?.parentId;
    if (!parent || !units.has(parent)) return id;
    id = parent;
  }
  return id;
}

/** Applique le filtre à la photo : membres et unités qui restent, rattachés au niveau choisi. Pur. */
export function filterSnapshot(snapshot: Pick<LiveSnapshot, 'members' | 'units'>, filter: UnitFilter): { members: LiveMember[]; units: LiveUnit[] } {
  const hidden = hiddenSubtree(snapshot.units, filter.hiddenUnits);
  let units = snapshot.units.filter((u) => !hidden.has(u.id) && !filter.hiddenTeams.has(u.teamId));
  let members = snapshot.members.filter((m) => !(m.teamId && filter.hiddenTeams.has(m.teamId)) && !(m.unitId && hidden.has(m.unitId)));
  if (filter.display === 'sections') {
    const byId = new Map(units.map((u) => [u.id, u]));
    members = members.map((m) => (m.unitId && byId.has(m.unitId) ? { ...m, unitId: rootUnit(m.unitId, byId) } : m));
    units = units.filter((u) => !u.parentId || !byId.has(u.parentId));
  }
  return { members, units };
}

export function buildMapSymbols(snapshot: LiveSnapshot, zoom: number, viewer: Viewer, now: number): MapSymbol[] {
  const teamColor = new Map(snapshot.teams.map((t) => [t.id, t.color]));
  const affiliation = (teamId: string | null) =>
    viewer.omniscient ? 'friend' : affiliationFor(viewer.teamId, teamId);
  const fill = (teamId: string | null) =>
    teamId && viewer.fills?.has(teamId) ? viewer.fills.get(teamId)! : viewer.omniscient && teamId ? (teamColor.get(teamId) ?? null) : null;
  const isStale = (m: LiveMember) =>
    !m.online || !m.position || now - Date.parse(m.position.recordedAt) > STALE_AFTER_MS;

  const filter = viewer.filter ?? NO_FILTER;
  const filtered = filter === NO_FILTER ? { members: snapshot.members, units: snapshot.units } : filterSnapshot(snapshot, filter);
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
        sidc: m.marshal ? MARSHAL_SIDC : roleSidc(m.individualRole, affiliation(m.teamId)),
        fill: m.marshal ? null : fill(m.teamId),
        label: m.callsign || m.nickname,
        topLeft: leads ? unit!.name : null,
        bottomLeft: leads ? unit!.radioFrequency : null,
        accent: unit?.color ?? null,
        status: m.status,
        heading: roundHeading(m.position!.heading),
      },
    };
  };

  const members = filtered.members.filter((m) => m.position && m.membershipId !== viewer.selfId);

  // Zoom proche : chacun son symbole (§4.4), sauf si le filtre ne montre que les unités.
  if (filter.display === 'auto' && zoom >= snapshot.aggregationZoom) return members.map(memberSymbol);

  // Zoom éloigné : un symbole par escouade, posé sur son chef. Le joueur
  // lui-même compte pour placer son escouade, même s'il n'est pas dessiné.
  // Les Marshalls (D93) restent toujours à part, quel que soit le filtre.
  const marshals = members.filter((m) => m.marshal).map(memberSymbol);
  const all = filtered.members.filter((m) => m.position && !m.marshal);
  const { groups, loose } = aggregateByUnit(all, filtered.units);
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
  if (filter.display !== 'auto') return [...unitSymbols, ...marshals];
  return [...unitSymbols, ...marshals, ...loose.filter((m) => m.membershipId !== viewer.selfId).map(memberSymbol)];
}
