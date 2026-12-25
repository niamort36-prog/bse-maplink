import type { LonLat } from '@web/objects/geometry';
import type { CampState } from './protocol';
import { plain } from './emergency';
import { menOf } from './forces';
import { clock, quote } from './summary';

/*
 * Lumière et temps qu'il fait sur la zone de jeu, et ce que cela change pour un chef. La lumière est calculée ici, sans
 * réseau ; le temps vient de `weather.ts`. Pur.
 */

/** Temps relevé, ou prévu pour une heure. `null` : le service ne le donne pas. */
export interface Hour {
  at: number;
  code: number | null;
  /** mm en une heure. */
  rainMm: number | null;
  gustKmh: number | null;
}
export interface Air extends Hour {
  tempC: number | null;
  feelsC: number | null;
  cloudPct: number | null;
  windKmh: number | null;
  /** D'où il vient. */
  windDeg: number | null;
  visibilityM: number | null;
  next: Hour[];
}
/** `dark` : nuit sans lune utile. `moonlit` : la lune éclaire. */
export type Light = 'day' | 'dusk' | 'moonlit' | 'dark';
export interface Sky {
  now: number;
  light: Light;
  /** Soleil bas sur l'horizon : son azimut, sinon null. */
  glareDeg: number | null;
  /** Prochain moment où l'on n'y voit plus sans lampe, et où l'on y revoit ; null près des pôles. */
  nightAt: number | null;
  dawnAt: number | null;
  /** Part éclairée de la lune, 0 si elle est couchée. */
  moonPct: number;
  air: Air | null;
}

/* ---------- Soleil et lune ---------- */

// Formules courtes d'Astronomy Answers (aa.quae.nl), justes à une fraction de degré.
const RAD = Math.PI / 180;
const TILT = RAD * 23.4397;
const { sin, cos, tan, asin, acos, atan2 } = Math;
interface Body {
  ra: number;
  dec: number;
}
const days = (ms: number) => ms / 86_400_000 + 2440587.5 - 2451545;
const equatorial = (l: number, b: number): Body => ({ ra: atan2(sin(l) * cos(TILT) - tan(b) * sin(TILT), cos(l)), dec: asin(sin(b) * cos(TILT) + cos(b) * sin(TILT) * sin(l)) });
const sun = (d: number): Body => {
  const m = RAD * (357.5291 + 0.98560028 * d);
  return equatorial(m + RAD * (1.9148 * sin(m) + 0.02 * sin(2 * m) + 0.0003 * sin(3 * m)) + RAD * 102.9372 + Math.PI, 0);
};
const moon = (d: number): Body => equatorial(RAD * (218.316 + 13.176396 * d) + RAD * 6.289 * sin(RAD * (134.963 + 13.064993 * d)), RAD * 5.128 * sin(RAD * (93.272 + 13.22935 * d)));
function look(b: Body, [lon, lat]: LonLat, d: number): { altitude: number; azimuth: number } {
  const h = RAD * (280.16 + 360.9856235 * d + lon) - b.ra;
  const phi = RAD * lat;
  return { altitude: asin(sin(phi) * sin(b.dec) + cos(phi) * cos(b.dec) * cos(h)) / RAD, azimuth: (atan2(sin(h), cos(h) * sin(phi) - tan(b.dec) * cos(phi)) / RAD + 180) % 360 };
}
export const sunAt = (p: LonLat, ms: number) => look(sun(days(ms)), p, days(ms));
export function moonAt(p: LonLat, ms: number): { altitude: number; pct: number } {
  const d = days(ms);
  const [s, m] = [sun(d), moon(d)];
  const apart = acos(sin(s.dec) * sin(m.dec) + cos(s.dec) * cos(m.dec) * cos(s.ra - m.ra));
  return { altitude: look(m, p, d).altitude, pct: Math.round(50 * (1 - cos(apart))) };
}

/** Fin du crépuscule civil : en dessous, on n'y voit plus sans lampe. */
const NIGHT = -6;
const SUNSET = -0.833;
const GLARE = 15;
const STEP_MS = 5 * 60_000;
function crossing(p: LonLat, from: number, down: boolean): number | null {
  let before = sunAt(p, from).altitude;
  for (let t = from + STEP_MS; t <= from + 86_400_000; t += STEP_MS) {
    const alt = sunAt(p, t).altitude;
    if (down ? before >= NIGHT && alt < NIGHT : before < NIGHT && alt >= NIGHT) return Math.round(t - (STEP_MS * (alt - NIGHT)) / (alt - before));
    before = alt;
  }
  return null;
}

/** Un croissant, une lune basse ou un ciel bouché n'éclairent pas. */
const MOON_UP = 10;
const MOON_PCT = 40;
const OVERCAST = 70;
export function skyAt(p: LonLat, now: number, air: Air | null): Sky {
  const { altitude, azimuth } = sunAt(p, now);
  const m = moonAt(p, now);
  const moonlit = m.altitude >= MOON_UP && m.pct >= MOON_PCT && (air?.cloudPct ?? 0) < OVERCAST;
  return {
    now,
    light: altitude >= SUNSET ? 'day' : altitude >= NIGHT ? 'dusk' : moonlit ? 'moonlit' : 'dark',
    glareDeg: altitude >= 0 && altitude < GLARE && (air?.cloudPct ?? 0) < OVERCAST ? Math.round(azimuth) : null,
    nightAt: crossing(p, now, true),
    dawnAt: crossing(p, now, false),
    moonPct: m.altitude > 0 ? m.pct : 0,
    air,
  };
}

/* ---------- Ce que cela veut dire ---------- */

const CODES: ReadonlyArray<[number, string]> = [[0, 'ciel dégagé'], [2, 'quelques nuages'], [3, 'ciel couvert'], [48, 'brouillard'], [57, 'bruine'], [67, 'pluie'], [77, 'neige'], [82, 'averses'], [86, 'averses de neige'], [99, 'ORAGE']];
export const codeLabel = (code: number) => CODES.find(([max]) => code <= max)![1];
const isStorm = (h: Hour) => (h.code ?? 0) >= 95;
const isSnow = (h: Hour) => h.code !== null && ((h.code >= 71 && h.code <= 77) || h.code === 85 || h.code === 86);
const HEAVY_RAIN = 2;
const HOT = 30;
const COLD = 3;
const WINDY = 40;
const GALE = 65;
const SOON_MS = 2 * 3_600_000;
/** Assez tôt pour s'équiper avant de ne plus y voir. */
const DUSK_NOTICE_MS = 40 * 60_000;

const isFog = (a: Air) => a.code === 45 || a.code === 48 || (a.visibilityM !== null && a.visibilityM < 1000);
const wet = (h: Hour) => (h.rainMm ?? 0) >= 0.3 && !isSnow(h);
const night = (s: Sky) => s.light === 'dark' || s.light === 'moonlit';
/** Il fait nuit, ou elle vient. Le crépuscule du matin n'en est pas. */
export const nightNear = (s: Sky) => night(s) || (s.nightAt !== null && s.nightAt - s.now <= DUSK_NOTICE_MS);
const firstOf = (a: Air, now: number, test: (h: Hour) => boolean) => (test(a) ? a : a.next.find((h) => h.at > now && h.at - now <= SOON_MS && test(h)));
const COMPASS = ['nord', 'nord-est', 'est', 'sud-est', 'sud', 'sud-ouest', 'ouest', 'nord-ouest'];
const compass = (deg: number) => COMPASS[Math.round(deg / 45) % 8]!;
/** « de » + direction, « le » + direction. */
const elides = (deg: number) => /^[eo]/.test(compass(deg));
const from = (deg: number) => (elides(deg) ? 'de l\'' : 'du ') + compass(deg);
const toward = (deg: number) => (elides(deg) ? 'l\'' : 'le ') + compass(deg);

const LIGHT: Record<Light, string> = { day: 'il fait jour', dusk: 'CRÉPUSCULE, on y voit mal', moonlit: 'NUIT CLAIRE, la lune éclaire', dark: 'NUIT SOMBRE' };

/** Une ligne de faits, pour le résumé et pour l'orga. */
export function skyText(s: Sky): string {
  const { air: a } = s;
  const when = s.light === 'day' ? s.nightAt && `nuit à ${clock(s.nightAt)}` : s.dawnAt && `jour à ${clock(s.dawnAt)}`;
  const moonText = !night(s) ? '' : s.moonPct ? `lune éclairée à ${s.moonPct} %` : 'lune couchée';
  const light = [LIGHT[s.light], moonText, when].filter(Boolean).join(', ');
  if (!a) return `Lumière : ${light}. Météo inconnue : ne l'inventez pas.`;
  const parts = [
    a.code !== null && codeLabel(a.code),
    a.tempC !== null && `${Math.round(a.tempC)} °C${a.feelsC !== null && Math.abs(a.feelsC - a.tempC) >= 3 ? ` (ressenti ${Math.round(a.feelsC)} °C)` : ''}`,
    (a.rainMm ?? 0) > 0 && `${a.rainMm!.toFixed(1).replace('.', ',')} mm/h`,
    a.windKmh !== null && `vent ${Math.round(a.windKmh)} km/h${a.windDeg === null ? '' : ` ${elides(a.windDeg) ? 'd\'' : 'de '}${compass(a.windDeg)}`}${(a.gustKmh ?? 0) >= WINDY ? `, rafales ${Math.round(a.gustKmh!)}` : ''}`,
    a.visibilityM !== null && a.visibilityM < 5000 && `visibilité ${a.visibilityM < 1000 ? `${Math.round(a.visibilityM / 50) * 50} m` : `${Math.round(a.visibilityM / 1000)} km`}`,
  ].filter(Boolean);
  let last = a.code;
  const ahead = a.next.filter((h) => h.at > s.now).flatMap((h) => {
    if (h.code === null || (last !== null && codeLabel(h.code) === codeLabel(last))) return [];
    last = h.code;
    return [`${codeLabel(h.code)} vers ${clock(h.at)}`];
  });
  return `Lumière : ${light}. Météo relevée à ${clock(a.at)} : ${parts.join(', ')}. Prévu : ${ahead.join(', puis ') || 'pas de changement dans les prochaines heures'}.`;
}

/** Matériel de nuit d'une unité, tel qu'un joueur l'a dit. */
export type Gear = 'vision' | 'lamps' | 'none';
export type NightGear = Readonly<Record<string, { gear: Gear; text: string }>>;
const GEAR_USE: Record<Gear, string> = {
  vision: 'a de la VISION DE NUIT : peut éclairer, observer et mener',
  lamps: 'n\'a que des LAMPES : peut avancer et reconnaître, par bonds courts, sur un chemin facile, lampe vers le sol puis éteinte avant d\'approcher ; ne mène pas l\'assaut si une autre voit mieux',
  none: 'n\'a RIEN pour la nuit : tient sur place, ni assaut, ni tête, ni long trajet',
};
/** Ce que l'on sait d'une unité, ou à défaut du groupe dont elle fait partie. */
export function gearOf(s: CampState, unitId: string | null): Gear | null {
  for (let id = unitId, i = 0; id && i < 10; i++) {
    const known = s.night?.[id];
    if (known) return known.gear;
    id = s.live?.units.find((u) => u.id === id)?.parentId ?? null;
  }
  return null;
}
/** Unités avec des hommes, qu'on n'a pas encore entendues sur leur matériel de nuit. */
export const unsure = (s: CampState): string[] => {
  const units = s.live?.units ?? [];
  // Un groupe dont les équipes ont répondu a répondu.
  return units.filter((u) => gearOf(s, u.id) === null && menOf(s, u.id).some((m) => m.unitId === u.id && m.status !== 'out')).map((u) => u.name);
};

/** Ce que la lumière et le temps changent aux ordres de ce tour. */
export function skyAdvice(state: CampState): string[] {
  const { sky: s } = state;
  if (!s) return [];
  const out: string[] = [];
  const { air: a } = s;
  if (nightNear(s)) {
    if (s.light === 'dark') out.push('Nuit sombre : sans matériel, on ne voit rien à 20 m. Déplacements courts, lents, sans courir, par un chemin déjà reconnu. Vues et tirs courts. Une lampe se voit de très loin ; un bruit aussi trahit.');
    else if (s.light === 'moonlit') out.push('Nuit claire : on distingue des silhouettes à découvert. Restez dans l\'ombre, évitez les crêtes et les clairières.');
    else out.push(`Il fera nuit à ${clock(s.nightAt!)} : ce qui demande de voir loin se fait maintenant ou attend. N'engagez pas une manœuvre qui finira dans le noir sans matériel.`);
    if (s.light !== 'day') out.push('Risque de se tirer dessus : avant tout tir, chacun se fait reconnaître (mot de passe ou signal). Qui signale quelqu\'un : demandez comment il le voit (lampe, thermique, bruit) et si les nôtres sont ailleurs.');
    const units = state.live?.units ?? [];
    for (const [id, { gear }] of Object.entries(state.night ?? {})) {
      const u = units.find((x) => x.id === id);
      if (u) out.push(`${u.name} ${GEAR_USE[gear]}.`);
    }
    const open = unsure(state);
    if (open.length) out.push(`Matériel de nuit INCONNU pour ${open.join(', ')} : avant d'envoyer l'une d'elles quelque part, demandez-lui « lampes ? vision nocturne ? ». D'ici là, elle tient sur place.`);
  } else if (s.light === 'dusk') out.push('Le jour se lève : on y voit encore mal. Avant tout tir, chacun se fait reconnaître. La lumière va bientôt découvrir ceux qui bougent à découvert.');
  else if (s.glareDeg !== null) out.push(`Soleil bas vers ${toward(s.glareDeg)} (azimut ${s.glareDeg}) : il éblouit qui regarde par là. Pour l'avoir dans le dos, une attaque part ${from(s.glareDeg)} de l'objectif et avance vers ${toward(s.glareDeg + 180)}. S'il est dans les yeux d'un guetteur, l'ennemi peut venir de là.`);
  if (!a) return out;
  if (isStorm(a)) out.push('ORAGE : personne sur les hauteurs, près d\'un arbre isolé ou de l\'eau. La sécurité réelle passe avant le jeu.');
  if (isFog(a)) out.push('Brouillard : l\'observation de loin et le drone ne servent plus, l\'approche discrète devient facile, pour l\'ennemi aussi. Qui demande à en profiter : oui, lentement, à la boussole, à portée de voix, avec un point où s\'arrêter et rendre compte.');
  if (isSnow(a)) out.push('Neige : les traces montrent votre chemin et celui de l\'ennemi. Pentes à éviter.');
  else if (wet(a)) out.push(`${(a.rainMm ?? 0) >= HEAVY_RAIN ? 'Forte pluie' : 'Pluie'} : sol et pentes glissants, trajets plus longs. Elle couvre le bruit : bon moment pour s'approcher, et l'ennemi y pense aussi. Téléphones et radios au sec.`);
  if ((a.gustKmh ?? 0) >= WINDY) out.push(`Vent fort : billes déviées, tir de loin peu sûr, drone au sol.${(a.gustKmh ?? 0) >= GALE ? ' Personne sous les arbres morts ou les grosses branches.' : ''}`);
  const feels = a.feelsC ?? a.tempC;
  if (feels !== null && feels >= HOT) out.push('Forte chaleur : ombre, eau à chaque halte, efforts courts, relèves plus fréquentes. Vertiges ou confusion : c\'est réel, orga et 112.');
  if (feels !== null && feels <= COLD) out.push('Froid : personne ne reste immobile plus de 20 minutes, faites tourner les guetteurs. Les répliques à gaz et les batteries faiblissent.');
  if (out.length) out.push('Ces conditions changent la façon de faire, elles n\'arrêtent pas la partie, sauf orage : à qui veut agir, dites comment, avec un lieu et un point d\'arrêt, plutôt qu\'un simple non.');
  return out;
}

/** « Attaquez par le sud-est, soleil dans le dos » alors qu'il est au sud-ouest : le modèle s'y trompe. */
export function sunProblem(s: Sky | null | undefined, text: string): string | null {
  if (!s || s.glareDeg === null) return null;
  const said = text.split(/[.!?;\n]+/).map(plain).filter((t) => /\bsoleil\b.{0,30}\bdos\b/.test(t)).flatMap((t) => t.match(/\b(?:nord|sud)(?: (?:est|ouest))?\b|\b(?:l |d |plein )(?:est|ouest)\b/g) ?? []);
  const right = [s.glareDeg, s.glareDeg + 180].map((d) => plain(compass(d)).trim());
  return said.length && !said.some((d) => right.includes(d.replace(/^(?:l|d|plein) /, ''))) ? `le soleil est vers ${toward(s.glareDeg)} : pour l'avoir dans le dos, on part ${from(s.glareDeg)} de l'objectif` : null;
}

/* ---------- Ce que le commandant annonce de lui-même ---------- */

export interface Bulletin {
  key: string;
  text: string;
  /** Danger réel à venir : l'orga est prévenu aussi. */
  orga: string | null;
}
export function bulletins(state: CampState): Bulletin[] {
  const { sky: s } = state;
  if (!s) return [];
  const { air: a, now } = s;
  const out: Bulletin[] = [];
  const add = (key: string, text: string, orga: string | null = null) => out.push({ key, text, orga });
  const at = (h: Hour) => (h.at <= now ? 'maintenant' : `vers ${clock(h.at)}`);
  const storm = a && firstOf(a, now, isStorm);
  if (storm) add('storm', `Orage annoncé ${at(storm)}. Au premier coup de tonnerre, on quitte les hauteurs, les arbres isolés et l'eau, et on me prévient.`, `Météo : orage annoncé ${at(storm)} sur la zone de jeu. À vous de décider s'il faut arrêter ou mettre à l'abri.`);
  const gale = a && firstOf(a, now, (h) => (h.gustKmh ?? 0) >= GALE);
  if (gale) add('gale', `Rafales à ${Math.round(gale.gustKmh!)} km/h ${at(gale)} : personne sous les arbres morts ni les grosses branches.`, `Météo : rafales à ${Math.round(gale.gustKmh!)} km/h ${at(gale)} sur la zone de jeu. Attention aux chutes de branches.`);
  if (nightNear(s) && unsure(state).length) {
    const dark = s.light === 'dark' ? 'Il fait nuit noire' : s.light === 'moonlit' ? 'Il fait nuit, la lune nous éclaire un peu' : `Il fera nuit à ${clock(s.nightAt!)}`;
    add('night', `${dark}. Chaque chef d'unité me dit : êtes-vous équipés pour la nuit ? Lampes, vision nocturne, thermique, ou rien. Avant tout tir, on se fait reconnaître ; lampes éteintes en déplacement.`);
  }
  if (a && isFog(a)) add('fog', 'Brouillard sur la zone : restez à portée de voix et confirmez qui est devant vous avant de tirer.');
  const snow = a && firstOf(a, now, isSnow);
  const rain = a && firstOf(a, now, (h) => !isSnow(h) && (h.rainMm ?? 0) >= HEAVY_RAIN);
  if (snow) add('snow', `Neige ${at(snow)} : attention aux pentes, et vos traces se voient.`);
  else if (rain && !storm) add('rain', `Forte pluie ${at(rain)} : téléphones et radios au sec, attention aux pentes.`);
  const feels = a && (a.feelsC ?? a.tempC);
  if (feels !== null && feels >= HOT) add('hot', `${Math.round(feels)} °C ressentis : buvez à chaque halte, à l'ombre. Un vertige, on s'arrête et on le dit.`);
  if (feels !== null && feels <= -3) add('cold', `${Math.round(feels)} °C ressentis : faites tourner les guetteurs, personne d'immobile plus de 20 minutes.`);
  return out;
}

/* ---------- Ce que les joueurs disent de leur matériel ---------- */

const VISION = /\b(?:nvg|jvn|pvs(?: \d+)?|visions? (?:de nuit|nocturnes?)|(?:jumelles?|lunettes?|monoculaires?) (?:de nuit|nocturnes?)|thermiques?|intensificateurs?)\b/;
const LAMPS = /\b(?:lampes?|frontales?|torches?)\b/;
const KIT = /\b(?:materiel|equipement|equipes?|equipees?) (?:pour (?:la |le jeu de )?|de )?nuit\b/;
const NOT = /\b(?:pas|aucune?|sans|rien|ni|zero|plus de|hs|en panne|negatif|non)\b/;
/** Il parle de ce qu'il voit, ou de son seul matériel. */
const ELSEWHERE = /\b(?:vois|voit|voyons|apercois|repere\w*|ennemis?|adverses?|hostiles?|en face|devant|la bas|ma|mon|azimut|metres?)\b/;
const OURS = /\b(?:on (?:a|est|n a|n est|dispose)|nous (?:avons|sommes)|(?:avons|sommes)|j ai|equipes?|tous|chacun|mon (?:equipe|groupe))\b/;
export const asksGear = (text: string) => text.includes('?') && [VISION, LAMPS, KIT].some((r) => r.test(plain(text)));

/** Matériel de nuit annoncé pour l'unité. `asked` : on vient de le lui demander, « négatif » suffit. */
export function readGear(text: string, asked: boolean): Gear | null {
  const t = plain(text);
  const talks = [VISION, LAMPS, KIT].some((r) => r.test(t));
  if (!asked && (!talks || !OURS.test(t) || ELSEWHERE.test(t) || text.includes('?'))) return null;
  if (asked && ELSEWHERE.test(t) && !OURS.test(t)) return null;
  // « Pas de NVG, mais deux frontales » : chaque morceau compte à part.
  const parts = text.split(/[,;.!:]|\bmais\b|\bjuste\b|\bseulement\b/i).map(plain);
  const has = (r: RegExp) => parts.some((p) => r.test(p) && !NOT.test(p));
  if (has(VISION)) return 'vision';
  if (has(LAMPS) || has(KIT)) return 'lamps';
  if (talks) return 'none';
  if (!asked) return null;
  if (/\b(?:negatif|non|rien|aucune?|que dalle)\b/.test(t)) return 'none';
  // « Oui », sans dire quoi : au moins des lampes.
  return /\b(?:oui|affirmatif|affirme|equipes?|equipees?|ok pour la nuit)\b/.test(t) ? 'lamps' : null;
}
const ROLE_SAID: Record<Gear, string> = {
  vision: 'Il a de quoi voir : son unité pourra observer et passer devant.',
  lamps: 'Des lampes : son unité peut bouger et reconnaître, par bonds courts, lampe vers le sol puis éteinte avant d\'approcher.',
  none: 'Rien pour la nuit : son unité tient son secteur sans bouger, à l\'écoute, et on ne l\'enverra pas à l\'assaut.',
};
export const gearReply = (by: string, unit: string, gear: Gear, text: string): string =>
  `${by} RÉPOND SUR LE MATÉRIEL DE NUIT de ${unit} : ${quote(text)}. ${ROLE_SAID[gear]} Un seul "say" court : dites-lui son rôle pour la nuit, en une ou deux phrases. Aucun ordre, aucun marqueur, ne redemandez pas son matériel.`;
