import { plain } from './emergency';

/* Lire un message radio : morceaux de phrase, distance et direction. Partagé par `reports.ts` et `cases.ts`. Pur. */

/** Morceaux de phrase : une négation ne vaut que pour le sien. */
export const clauses = (s: string) => s.replace(/(\d)[.,](\d)/g, '$1$2').split(/[.!?;,:\n]+| mais /i).map(plain).filter((c) => c.trim());

/** Piège, ou engin que personne ne doit toucher. */
export const TRAP =
  /\b(?:(?:un|des|le|les|du) pieges?|fils? tendus?|fil de detente|ied|explosifs?|mines?|bombes?|(?:engin|colis|objet|sac)s? suspects?|(?:objet|cylindre|boitier|tube|colis)\b.{0,40}\b(?:relie|cable|branche|clignote|minuteur|voyant)\w*)\b/;

const SIDES: Record<string, number> = { nord: 0, 'nord est': 45, est: 90, 'sud est': 135, sud: 180, 'sud ouest': 225, ouest: 270, 'nord ouest': 315 };
/** « À 300 m de la ferme » part de la ferme, pas du joueur. */
const ELSEWHERE = '(?! (?:de|du|d|des) (?!moi|nous|notre|ma|mon|nos))';
const MAX_M = 2000;

export function geometry(text: string): { distanceM: number | null; bearingDeg: number | null } {
  // « 1,5 km » et « 276° » : avant que `plain` n'efface la virgule et le degré.
  const t = plain(text.replace(/(\d)[.,](\d)/g, '$1virgule$2').replace(/°/g, ' degres ').replace(/(\d)(?=(?:k?m|m[eè]tres?|kilom)\b)/gi, '$1 '));
  const d = new RegExp(` (\\d+(?:virgule\\d+)?) (km|kilometres?|m|metres?)\\b${ELSEWHERE}`).exec(t);
  const meters = d && Number(d[1]!.replace('virgule', '.')) * (d[2]!.startsWith('k') ? 1000 : 1);
  const a = /\b(?:azimuts?|azimuth|cap)(?: (?:a|au|de|du|le))? (\d{1,3})\b/.exec(t) ?? / (\d{1,3}) degres?\b/.exec(t) ?? / dans (?:mon|le|notre|son) (\d{3})(?! (?:m|metres?|km)\b)\b/.exec(t) ?? / au (\d{3})(?! (?:m|metres?|km)\b)\b/.exec(t);
  const side = new RegExp(` (?:au|a l|plein|cote|direction|vers le|vers l|(?:depuis|vers) la lisiere) ((?:nord|sud)(?: est| ouest)?|est|ouest)\\b${ELSEWHERE}`).exec(t);
  const deg = a ? Number(a[1]) : side ? SIDES[side[1]!]! : null;
  return { distanceM: meters && meters <= MAX_M ? meters : null, bearingDeg: deg !== null && deg <= 360 ? deg % 360 : null };
}
