import { BLUFOR_COLOR, conditionsFor, prerequisitesMet, REDFOR_SHADES, type Flag } from '@bse/shared';
import { bearing, destination, distance, type LonLat } from '../objects/geometry';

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
  /** La flèche part d'un drapeau de l'équipe vers un drapeau qu'elle peut prendre. */
  open: boolean;
}

const GAP_M = 22;
const HEAD_M = 18;

/**
 * Flèches des conditions : de chaque drapeau requis vers celui qu'il ouvre,
 * de la couleur de l'équipe qui tient le drapeau requis. Un joueur ne voit que
 * le chemin de son équipe (D75) ; sans équipe (console, replay global), les
 * conditions propres à une équipe s'ajoutent, à la couleur de cette équipe. Pur.
 */
export function flagArrows(flags: readonly Flag[], viewer: FlagViewer): FlagArrow[] {
  const byId = new Map(flags.map((f) => [f.id, f]));
  const out: FlagArrow[] = [];
  const seen = new Set<string>();
  for (const to of flags) {
    const sets: Array<{ ids: string[]; team: string | null }> = viewer.teamId
      ? [{ ids: conditionsFor(to.prerequisites, viewer.teamId).flagIds, team: null }]
      : [{ ids: to.prerequisites.flagIds, team: null }, ...Object.entries(to.prerequisites.byTeam ?? {}).map(([team, c]) => ({ ids: c.flagIds, team }))];
    for (const { ids, team } of sets) for (const id of ids) {
      const from = byId.get(id);
      if (!from) continue;
      const color = team ? flagColor(team, viewer) : flagColor(from.ownerTeamId, viewer);
      const key = `${from.id}|${to.id}|${color}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const a = from.position as LonLat;
      const b = to.position as LonLat;
      const d = distance(a, b);
      if (d < GAP_M * 3) continue;
      const az = bearing(a, b);
      const start = destination(a, az, GAP_M);
      const tip = destination(a, az, d - GAP_M);
      const back = az + 180;
      out.push({
        from: from.id,
        to: to.id,
        line: [start, tip],
        head: [tip, destination(tip, back - 28, HEAD_M), destination(tip, back + 28, HEAD_M), tip],
        color,
        open: viewer.teamId !== null && from.ownerTeamId === viewer.teamId && capturableBy(to, viewer.teamId, flags),
      });
    }
  }
  return out;
}
