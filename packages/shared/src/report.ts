import { distanceMeters } from './geo.js';
import type { PerkActivation } from './perks.js';
import type { ReplayEvent, ReplayMember, TrackPoint } from './replay.js';

/*
 * Bilan de fin de partie (D85) : calculé côté client depuis le replay
 * (journal, perks, traces), donc identique pour une partie en direct, terminée
 * ou rouverte depuis un fichier exporté. Pur et testé.
 */

/** Deux points plus espacés que ça : trou dans la trace, pas un déplacement. */
export const REPORT_GAP_MS = 120_000;
/** Au-delà de 12 m/s (43 km/h) à pied, c'est un saut de GPS : ignoré. */
export const REPORT_MAX_SPEED = 12;

/** Points du MVP (D85) : affichés tels quels dans le bilan. */
export const MVP_POINTS = { capture: 50, objective: 30, perk: 10, per100m: 1 } as const;

export interface PlayerReport {
  membershipId: string;
  teamId: string | null;
  distanceM: number;
  /** Drapeaux pris par le joueur lui-même. */
  captures: number;
  /** Autres objectifs où il était présent (zones de Ruée prises). */
  objectives: number;
  perks: number;
  /** Fois passé « touché » ou « hors jeu ». */
  hits: number;
  points: number;
}

export interface TeamReport {
  teamId: string;
  distanceM: number;
  captures: number;
  objectives: number;
  perks: number;
  hits: number;
  players: number;
}

export interface PerkUsage {
  perkId: string;
  teamId: string;
  count: number;
  neutralized: number;
}

export interface GameReport {
  durationMs: number;
  players: PlayerReport[];
  teams: TeamReport[];
  perks: PerkUsage[];
  /** Objectifs marquants, dans l'ordre : prises de drapeau, étapes d'escorte, zones de Ruée, victoires. */
  timeline: ReplayEvent[];
  mvp: PlayerReport | null;
}

/** Distance parcourue sur une trace, sans les trous ni les sauts de GPS. */
export function trackDistance(track: readonly TrackPoint[]): number {
  let d = 0;
  for (let i = 1; i < track.length; i++) {
    const [t0, lon0, lat0] = track[i - 1]!;
    const [t1, lon1, lat1] = track[i]!;
    const dt = t1 - t0;
    if (dt <= 0 || dt > REPORT_GAP_MS) continue;
    const step = distanceMeters({ lon: lon0, lat: lat0 }, { lon: lon1, lat: lat1 });
    if (step / (dt / 1000) > REPORT_MAX_SPEED) continue;
    d += step;
  }
  return d;
}

const OBJECTIVE_EVENTS = new Set(['flag_captured', 'escort_step', 'escort_victory', 'flag_victory', 'rush_captured', 'rush_victory']);

export function gameReport(input: {
  from: string;
  to: string;
  members: readonly ReplayMember[];
  events: readonly ReplayEvent[];
  perks: readonly PerkActivation[];
  tracks: ReadonlyMap<string, readonly TrackPoint[]> | Readonly<Record<string, readonly TrackPoint[]>>;
}): GameReport {
  const trackOf = (id: string) => (input.tracks instanceof Map ? input.tracks.get(id) : (input.tracks as Record<string, readonly TrackPoint[]>)[id]) ?? [];
  const players = new Map<string, PlayerReport>();
  for (const m of input.members) {
    players.set(m.membershipId, { membershipId: m.membershipId, teamId: m.teamId, distanceM: Math.round(trackDistance(trackOf(m.membershipId))), captures: 0, objectives: 0, perks: 0, hits: 0, points: 0 });
  }
  const lastStatus = new Map<string, string>();
  for (const e of input.events) {
    const p = e.payload as Record<string, unknown>;
    const who = typeof p.membershipId === 'string' ? players.get(p.membershipId) : undefined;
    if (e.type === 'flag_captured' && who) who.captures++;
    else if (e.type === 'perk_activated' && who) who.perks++;
    else if (e.type === 'rush_captured' && Array.isArray(p.membershipIds)) {
      for (const id of p.membershipIds) {
        const r = players.get(String(id));
        if (r) r.objectives++;
      }
    } else if (e.type === 'player_status' && who) {
      const s = String(p.status);
      const before = lastStatus.get(who.membershipId) ?? 'alive';
      if ((s === 'hit' || s === 'out') && before !== 'hit' && before !== 'out') who.hits++;
      lastStatus.set(who.membershipId, s);
    }
  }
  for (const r of players.values()) {
    r.points = r.captures * MVP_POINTS.capture + r.objectives * MVP_POINTS.objective + r.perks * MVP_POINTS.perk + Math.floor(r.distanceM / 100) * MVP_POINTS.per100m;
  }

  const teams = new Map<string, TeamReport>();
  for (const r of players.values()) {
    if (!r.teamId) continue;
    const t = teams.get(r.teamId) ?? { teamId: r.teamId, distanceM: 0, captures: 0, objectives: 0, perks: 0, hits: 0, players: 0 };
    t.distanceM += r.distanceM;
    t.captures += r.captures;
    t.perks += r.perks;
    t.hits += r.hits;
    t.players++;
    teams.set(r.teamId, t);
  }
  // Objectifs d'équipe : une prise de zone compte une fois pour l'équipe, pas par joueur présent.
  for (const e of input.events) {
    const teamId = (e.payload as { teamId?: unknown }).teamId;
    if (typeof teamId !== 'string') continue;
    const t = teams.get(teamId);
    if (t && (e.type === 'rush_captured' || e.type === 'escort_step')) t.objectives++;
  }

  const usage = new Map<string, PerkUsage>();
  for (const a of input.perks) {
    if (a.cancelledAt && Date.parse(a.cancelledAt) <= Date.parse(a.createdAt)) continue;
    const key = `${a.teamId}:${a.perkId}`;
    const u = usage.get(key) ?? { perkId: a.perkId, teamId: a.teamId, count: 0, neutralized: 0 };
    u.count++;
    if (a.neutralizedAt) u.neutralized++;
    usage.set(key, u);
  }

  const list = [...players.values()].filter((r) => r.teamId).sort((a, b) => b.points - a.points || b.distanceM - a.distanceM);
  return {
    durationMs: Math.max(0, Date.parse(input.to) - Date.parse(input.from)),
    players: list,
    teams: [...teams.values()],
    perks: [...usage.values()].sort((a, b) => b.count - a.count),
    timeline: input.events.filter((e) => OBJECTIVE_EVENTS.has(e.type)),
    mvp: list[0] && list[0].points > 0 ? list[0] : null,
  };
}

/** Points d'une carte de chaleur (D85) : un point toutes les `stepMs` au plus par joueur, pour rester léger. */
export function heatPoints(tracks: Iterable<[string, readonly TrackPoint[]]>, keep: (membershipId: string) => boolean, stepMs = 15_000): [number, number][] {
  const out: [number, number][] = [];
  for (const [id, track] of tracks) {
    if (!keep(id)) continue;
    let last = -Infinity;
    for (const [t, lon, lat] of track) {
      if (t - last < stepMs) continue;
      last = t;
      out.push([lon, lat]);
    }
  }
  return out;
}

export interface UnitReport {
  unitId: string;
  teamId: string;
  /** Profondeur dans l'ORBAT (0 = racine), pour l'indentation. */
  depth: number;
  /** Joueurs de l'unité et de ses sous-unités. */
  players: number;
  distanceM: number;
  captures: number;
  objectives: number;
  perks: number;
  hits: number;
  points: number;
}

/**
 * Bilan par unité (AAR, D97) : chaque unité additionne ses joueurs et ceux de ses
 * sous-unités. Ordre de l'arbre (parent puis enfants). Pur.
 */
export function unitReports(
  players: readonly PlayerReport[],
  members: readonly Pick<ReplayMember, 'membershipId' | 'unitId'>[],
  units: readonly { id: string; teamId: string; parentId: string | null }[],
): UnitReport[] {
  const unitOf = new Map(members.map((m) => [m.membershipId, m.unitId]));
  const children = new Map<string | null, string[]>();
  for (const u of units) {
    const parent = u.parentId && units.some((x) => x.id === u.parentId) ? u.parentId : null;
    children.set(parent, [...(children.get(parent) ?? []), u.id]);
  }
  const byId = new Map(units.map((u) => [u.id, u]));
  const out: UnitReport[] = [];
  const walk = (id: string, depth: number): Set<string> => {
    const row: UnitReport = { unitId: id, teamId: byId.get(id)!.teamId, depth, players: 0, distanceM: 0, captures: 0, objectives: 0, perks: 0, hits: 0, points: 0 };
    out.push(row);
    const ids = new Set<string>([id]);
    for (const c of children.get(id) ?? []) for (const x of walk(c, depth + 1)) ids.add(x);
    for (const p of players) {
      if (!ids.has(unitOf.get(p.membershipId) ?? '')) continue;
      row.players++;
      row.distanceM += p.distanceM;
      row.captures += p.captures;
      row.objectives += p.objectives;
      row.perks += p.perks;
      row.hits += p.hits;
      row.points += p.points;
    }
    return ids;
  };
  for (const root of children.get(null) ?? []) walk(root, 0);
  return out;
}
