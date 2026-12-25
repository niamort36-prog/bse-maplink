import { BLUFOR_COLOR, conditionsFor, prerequisitesMet, REDFOR_SHADES, type Flag, type Zone } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '../objects/geometry';
import { chaikin } from '../rush/front';
import { zoneFront } from '../rush/zoneFront';

/** Drapeau neutre : gris (D71). */
export const NEUTRAL_FLAG_COLOR = '#9AA0A0';

/**
 * Qui regarde la carte des drapeaux : l'équipe du joueur (BLUFOR pour elle,
 * REDFOR pour les autres), ou des couleurs imposées (vraies couleurs de la
 * console, tirage du replay).
 */
export interface FlagViewer {
  teamId: string | null;
  colors?: ReadonlyMap<string, string>;
  /** Noms d'équipe pour l'étiquette des flèches ; clé `*` : conditions communes à toutes les équipes. */
  names?: ReadonlyMap<string, string>;
}

/** Couleur des flèches communes à toutes les équipes (console, replay global). */
export const SHARED_ARROW_COLOR = '#E8E8E8';
/** Clé de `FlagViewer.names` pour les conditions communes. */
export const ALL_TEAMS = '*';

/** Noms des étiquettes de flèches : chaque équipe, et `*` pour les conditions communes. Pur. */
export function arrowNames(teams: readonly { id: string; name: string }[], allLabel: string): Map<string, string> {
  return new Map([...teams.map((x) => [x.id, x.name] as [string, string]), [ALL_TEAMS, allLabel]]);
}

/** Couleur d'un drapeau selon son équipe. Pur. */
export function flagColor(ownerTeamId: string | null, viewer: FlagViewer): string {
  if (!ownerTeamId) return NEUTRAL_FLAG_COLOR;
  const forced = viewer.colors?.get(ownerTeamId);
  if (forced) return forced;
  return ownerTeamId === viewer.teamId ? BLUFOR_COLOR : REDFOR_SHADES[0]!;
}

/** L'équipe peut-elle tenter ce drapeau (hors QR et verrou de perk, que le serveur vérifie) ? Pur. */
export function capturableBy(flag: Flag, teamId: string | null, flags: readonly Flag[]): boolean {
  if (!teamId || flag.ownerTeamId === teamId || flag.orgaLocked) return false;
  const owners = new Map(flags.map((f) => [f.id, f.ownerTeamId]));
  return prerequisitesMet(flag, teamId, (id) => owners.get(id));
}

export interface FlagArrow {
  from: string;
  to: string;
  /** Trait, raccourci aux deux bouts pour ne pas couvrir les drapeaux. */
  line: [LonLat, LonLat];
  head: LonLat[];
  color: string;
  /** Équipe dont c'est le chemin ; null : condition commune à toutes les équipes. */
  team: string | null;
  /** Étiquette au milieu de la flèche (nom de l'équipe), si connue. */
  label: string | null;
  /** Milieu du trait, pour l'étiquette. */
  mid: LonLat;
  /** La flèche part d'un drapeau de l'équipe vers un drapeau qu'elle peut prendre. */
  open: boolean;
}

const GAP_M = 22;
const HEAD_M = 18;

/** Décalage latéral entre deux chemins d'équipes différentes sur le même trajet. */
const LANE_M = 9;

/**
 * Flèches des conditions (ordre de capture) : de chaque drapeau requis vers
 * celui qu'il ouvre, **à la couleur de l'équipe dont c'est le chemin**, avec son
 * nom au milieu. Un joueur ne voit que le chemin de son équipe (D75), donc en
 * bleu ; sans équipe (console, replay global), les conditions communes sont
 * blanches (« toutes les équipes ») et celles d'une équipe à sa couleur, côte à
 * côte quand deux équipes empruntent le même trajet. Pur.
 */
export function flagArrows(flags: readonly Flag[], viewer: FlagViewer): FlagArrow[] {
  const byId = new Map(flags.map((f) => [f.id, f]));
  const out: FlagArrow[] = [];
  const seen = new Set<string>();
  const lanes = new Map<string, number>();
  for (const to of flags) {
    const sets: Array<{ ids: string[]; team: string | null }> = viewer.teamId
      ? [{ ids: conditionsFor(to.prerequisites, viewer.teamId).flagIds, team: null }]
      : [{ ids: to.prerequisites.flagIds, team: null }, ...Object.entries(to.prerequisites.byTeam ?? {}).map(([team, c]) => ({ ids: c.flagIds, team }))];
    for (const { ids, team: own } of sets) for (const id of ids) {
      const from = byId.get(id);
      if (!from) continue;
      // Joueur : tout ce qu'il voit est le chemin de son équipe.
      const team = viewer.teamId ?? own;
      const color = team ? flagColor(team, viewer) : SHARED_ARROW_COLOR;
      const key = `${from.id}|${to.id}|${team ?? ALL_TEAMS}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = from.position as LonLat;
      const b = to.position as LonLat;
      const d = distance(a, b);
      if (d < GAP_M * 3) continue;
      const az = bearing(a, b);
      // Plusieurs équipes sur le même trajet (dans un sens ou l'autre) : chacune sa voie.
      const pair = [from.id, to.id].sort().join('|');
      const lane = lanes.get(pair) ?? 0;
      lanes.set(pair, lane + 1);
      const shift = lane === 0 ? 0 : (lane % 2 ? 1 : -1) * Math.ceil(lane / 2) * LANE_M;
      const side = az + 90;
      const a2 = shift ? destination(a, side, shift) : a;
      const start = destination(a2, az, GAP_M);
      const tip = destination(a2, az, d - GAP_M);
      const back = az + 180;
      out.push({
        from: from.id,
        to: to.id,
        line: [start, tip],
        head: [tip, destination(tip, back - 28, HEAD_M), destination(tip, back + 28, HEAD_M), tip],
        color,
        team,
        label: viewer.names?.get(team ?? ALL_TEAMS) ?? null,
        // Étiquettes de voies voisines décalées le long du trait, pour ne pas se cacher.
        mid: destination(a2, az, d * (lane === 0 ? 0.5 : lane % 2 ? 0.3 : 0.7)),
        open: viewer.teamId !== null && from.ownerTeamId === viewer.teamId && capturableBy(to, viewer.teamId, flags),
      });
    }
  }
  return out;
}

export interface FlagFront {
  line: LonLat[];
  /** Trait plein : couleur d'un camp ; tirets par-dessus : couleur de l'autre (la même face aux neutres). */
  color: string;
  dash: string;
}
/** Part d'une équipe dans la zone du front (D143). */
export interface FlagArea {
  color: string;
  area: LonLat[][][];
}

/**
 * Ligne de front des drapeaux (D91) : entre les drapeaux tenus par chaque équipe, elle avance à chaque prise. Les
 * drapeaux neutres gardent leur terrain (D152) : chaque camp a son propre front face à eux, jusqu'à ce que les deux se
 * touchent et n'en fassent plus qu'un. Rattachée à une zone, voir `flagZoneFront`. Pur.
 */
export function flagFront(flags: readonly Flag[], viewer: FlagViewer): FlagFront[] {
  if (!flags.length) return [];
  // Sans zone : un carré autour des drapeaux, dont le bord n'est jamais tracé.
  const xs = flags.map((f) => f.position[0]!);
  const ys = flags.map((f) => f.position[1]!);
  const [w, e, s, n] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const side = Math.max(distance([w, s], [e, s]), distance([w, s], [w, n]), 200) * 0.95;
  const mid: LonLat = [(w + e) / 2, (s + n) / 2];
  const [north, east, south, west] = [0, 90, 180, 270].map((az) => destination(mid, az, side)) as [LonLat, LonLat, LonLat, LonLat];
  const ring = [[west[0], south[1]], [east[0], south[1]], [east[0], north[1]], [west[0], north[1]], [west[0], south[1]]];
  const zone = { geometry: { type: 'Polygon', coordinates: [ring] }, style: {} } as unknown as Pick<Zone, 'geometry' | 'style'>;
  return flagZoneFront(flags, viewer, zone)!.lines.map((l) => ({ ...l, line: chaikin(l.line) }));
}

/** Réglage du front des drapeaux (D143) pour la couche carte ; `frontZone` null : ligne libre (aucune zone, ou zone supprimée). */
export function frontOf(rules: { frontZoneId?: string | null; frontFill?: number } | null | undefined, zones: readonly Zone[]): { frontZone: Zone | null; frontFill: number } {
  return { frontZone: (rules?.frontZoneId && zones.find((z) => z.id === rules.frontZoneId)) || null, frontFill: rules?.frontFill ?? 0 };
}

/** Même front, rattaché à une zone (D143) : lignes coupées à ses bords et part de chaque équipe, celle des neutres sans couleur. Null si la zone n'est pas une surface. Pur. */
export function flagZoneFront(flags: readonly Flag[], viewer: FlagViewer, zone: Pick<Zone, 'geometry' | 'style'>): { lines: FlagFront[]; areas: FlagArea[] } | null {
  // L'équipe du joueur d'abord : son trait est le plein.
  const teams = [...new Set(flags.flatMap((f) => f.ownerTeamId ?? []))].sort((a, b) => Number(b === viewer.teamId) - Number(a === viewer.teamId));
  // Les neutres en dernier : un camp comme les autres pour le partage, mais ni couleur ni trait.
  const front = zoneFront(zone, [...teams, null].map((x) => flags.filter((f) => f.ownerTeamId === x).map((f) => ({ p: f.position as LonLat, w: 1 }))));
  if (!front) return null;
  const color = (i: number) => flagColor(teams[i]!, viewer);
  return {
    lines: teams.flatMap((_, i) =>
      front.lines[i]!.flatMap((line, n) => {
        const other = front.facing[i]![n]!;
        // Deux équipes au contact : une seule ligne, tracée une fois.
        return other < i ? [] : [{ line, color: color(i), dash: color(other === teams.length ? i : other) }];
      }),
    ),
    areas: teams.flatMap((_, i) => (front.areas[i]!.length ? [{ color: color(i), area: front.areas[i]! }] : [])),
  };
}
