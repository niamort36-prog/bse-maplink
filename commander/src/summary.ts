import { gridCellAt, gridLayout, type LiveMember, type LiveUnit, type MapObject, type PlayerStatus, type Zone } from '@bse/shared';
import { anchorOf, bearing, distance, type LonLat } from '@web/objects/geometry';
import { ownUnit, fatigueText, kindOf, menOf, specialists, squadText, strength } from './forces';
import { audienceText, distinct } from './audience';
import { zoneRing } from './limits';
import type { CampState, Limits, SpotView } from './protocol';
import type { Style } from './profile';
import { reportName } from './reports';
import { brProblem, flagText, modeLines, perkLines } from './mode';
import { ownerText, peers } from './sharing';
import { skyText } from './sky';
import { keywords, type Ground } from './terrain/ground';
import { placeTitle } from './terrain/places';
import type { Position } from './terrain/positions';

/*
 * Résumé texte d'un camp (§ « Ce que l'IA reçoit ») : ce que le serveur lui a laissé voir, distances et azimuts déjà
 * calculés. Pur : une situation donne toujours le même texte. Aucune coordonnée n'y figure, seulement des références.
 */

/** Au-delà, une position ou un contact ennemi est annoncé comme douteux. */
export const OLD_POSITION_MS = 3 * 60_000;
export const OLD_CONTACT_MS = 10 * 60_000;
const MOVE_WINDOW_MS = 2 * 60_000;
const MAX_OBJECTS = 40;
const MAX_SECTORS = 12;
const MAX_MESSAGES = 15;

/** Référence courte (U1, M3…) d'un élément, gardée d'un résumé à l'autre. */
export class Refs {
  private readonly byId = new Map<string, string>();
  private readonly byRef = new Map<string, string>();
  private readonly count = new Map<string, number>();

  of(prefix: 'U' | 'M' | 'Z' | 'F' | 'L' | 'P' | 'S' | 'K', id: string): string {
    const known = this.byId.get(id);
    if (known) return known;
    const n = (this.count.get(prefix) ?? 0) + 1;
    this.count.set(prefix, n);
    const ref = `${prefix}${n}`;
    this.byId.set(id, ref);
    this.byRef.set(ref, id);
    return ref;
  }

  /** Élément désigné par une référence déjà donnée. */
  idOf(ref: string): string | undefined {
    return this.byRef.get(ref);
  }
}

/** Trace récente de chaque membre, pour dire si une unité bouge. */
export type Track = ReadonlyMap<string, ReadonlyArray<{ at: number; p: LonLat }>>;

const STATUS_LABEL: Record<PlayerStatus, string> = { alive: 'en jeu', hit: 'touché', medic: 'aux soins', out: 'hors jeu' };
const ZONE_LABEL: Record<Zone['type'], string> = { visual: 'repère', playArea: 'zone de jeu', forbidden: 'INTERDITE', respawn: 'réapparition', objective: 'objectif', safe: 'zone neutre', grid: 'quadrillage' };
const AFFILIATION_LABEL: Record<MapObject['style']['affiliation'], string> = { friend: 'ami', hostile: 'ENNEMI', neutral: 'neutre', unknown: 'inconnu' };
const KIND_LABEL: Record<MapObject['kind'], string> = { marker: 'marqueur', line: 'ligne', arrow: 'flèche', polygon: 'surface', rectangle: 'rectangle', circle: 'cercle', photo: 'photo' };
export const CHANNEL_LABEL: Record<string, string> = { team: 'équipe', unit: 'escouade', command: 'commandement', orga: 'orga', dm: 'privé', staff: 'staff' };
const GAME_LABEL: Record<string, string> = { draft: 'en préparation', open: 'ouverte, pas commencée', running: 'en cours', paused: 'EN PAUSE', ended: 'terminée', archived: 'archivée' };

export const nameOf = (m: Pick<LiveMember, 'callsign' | 'nickname'>) => m.callsign || m.nickname;
const mean = (pts: readonly LonLat[]): LonLat => [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
const at = (m: LiveMember): LonLat => [m.position!.lon, m.position!.lat];
export const clock = (iso: string | number) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
/** Texte d'un joueur sur une seule ligne et sans guillemets : il ne peut ni imiter une rubrique, ni sortir de sa citation. */
export const quote = (s: string) => `« ${s.replace(/[«»]/g, '"').replace(/\s+/g, ' ').trim()} »`;

function age(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  return s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, '0')}`;
}
const meters = (d: number) => (d < 1000 ? `${Math.round(d / 10) * 10} m` : `${(d / 1000).toFixed(1).replace('.', ',')} km`);
const azimuth = (a: LonLat, b: LonLat) => `azimut ${String(Math.round(bearing(a, b)) % 360).padStart(3, '0')}°`;

/** Milieu d'un objet ou d'une zone. */
export function middle(g: MapObject['geometry']): LonLat {
  return g.type === 'Point' ? g.coordinates : anchorOf(g.type === 'Polygon' ? g.coordinates[0]! : g.coordinates);
}

interface Place {
  ref: string;
  name: string;
  p: LonLat;
}

export interface Summary {
  text: string;
  /** Où se trouve chaque référence du texte : le code seul connaît les coordonnées. */
  places: Map<string, LonLat>;
  /** Lieux du terrain et positions conseillées, pour la carte de l'orga. */
  terrain: { places: SpotView[]; positions: SpotView[]; /** Positions pour le lieu dont parle la question en cours. */ asked: string[]; /** Lieux L qui portent le même mot que le lieu demandé, et pourquoi ce n'est pas eux. */ twins: Map<string, string> };
}

export function buildSummary(s: CampState, limits: Limits, refs: Refs, track: Track, now: number, ground: { on: Ground; style: Style } | null = null): Summary {
  const lines: string[] = [];
  const places = new Map<string, LonLat>();
  const me = s.profile.membershipId;
  const live = s.live;
  const units = live?.units ?? [];
  const chiefs = peers(s);
  const members = (live?.members ?? []).filter((m) => m.membershipId !== me && !m.marshal && !chiefs.includes(m));
  const unitRef = (id: string) => refs.of('U', id);

  const grids = s.zones.flatMap((z) => (z.type === 'grid' && z.style.gridSize && z.geometry.type === 'Polygon' ? [gridLayout(z.geometry.coordinates[0]!, z.style.gridSize)] : []));
  const cell = (p: LonLat) => {
    for (const g of grids) {
      const c = gridCellAt(g, p[0], p[1]);
      if (c) return `, case ${c}`;
    }
    return '';
  };

  lines.push(`Il est ${clock(now)}. Partie « ${s.profile.game.name} » : ${GAME_LABEL[live?.gameStatus ?? s.profile.game.status] ?? 'inconnue'}.`);
  lines.push(`Vous êtes ${s.profile.callsign ?? s.profile.nickname}, ${s.profile.rankLabel} de l'équipe ${s.profile.team?.name ?? '?'}.`);
  lines.push({ playArea: 'Limites du terrain : zone de jeu.', bounds: 'Limites du terrain : emprise de la partie.', combat: 'Limites du terrain : votre zone de combat.', none: 'Limites du terrain : inconnues, ne donner aucun lieu.' }[limits.source ?? 'none']);
  if (limits.combat) {
    const ref = refs.of('Z', limits.combat.id);
    places.set(ref, anchorOf(limits.combat.ring));
    lines.push(`VOTRE ZONE DE COMBAT : ${ref} ${quote(limits.combat.name || 'sans nom')}, choisie par l'orga. Toute votre action s'y déroule : n'envoyez personne en dehors, sauf vers une réapparition.`);
  }
  if (s.sky) lines.push(skyText(s.sky));
  if (s.orders.some((o) => o.kind === 'stop')) lines.push('ARRÊT DE JEU en cours : ne rien envoyer.');

  /* Zones, drapeaux et contacts d'abord calculés : les unités s'y mesurent. */
  const objectives: Place[] = [];
  const contacts: Place[] = [];
  /** Contacts encore crédibles : eux seuls pèsent sur les positions conseillées. */
  const fresh: Place[] = [];
  const named: Place[] = [];
  const setting = (p: LonLat) => {
    const s = ground?.on.setting(p);
    return s ? `, ${s}` : '';
  };

  const zoneLines = s.zones
    .filter((z) => z.type !== 'grid' && z.type !== 'playArea')
    .map((z) => {
      const ref = refs.of('Z', z.id);
      const p = middle(z.geometry);
      places.set(ref, p);
      named.push({ ref, name: z.name, p });
      if (z.type === 'objective') objectives.push({ ref, name: z.name, p });
      const ring = zoneRing(z);
      const size = ring ? `, ${meters(2 * Math.max(...ring.map((q) => distance(p, q))))} de large` : '';
      return `${ref} ${z.name || 'sans nom'} : ${ZONE_LABEL[z.type]}${size}${cell(p)}`;
    });

  const team = s.profile.team?.id ?? null;
  const flagLines = s.flags.map((f) => {
    const ref = refs.of('F', f.id);
    places.set(ref, f.position);
    objectives.push({ ref, name: f.name, p: f.position });
    named.push({ ref, name: f.name, p: f.position });
    const owner = f.ownerTeamId === null ? 'à personne' : f.ownerTeamId === team ? 'à nous' : "à l'ennemi";
    return `${ref} ${f.name} : ${owner}${f.orgaLocked && !s.mode?.flags ? ', verrouillé' : ''}${flagText(s, f, now)}${f.capturedAt ? `, pris il y a ${age(now - Date.parse(f.capturedAt))}` : ''}${cell(f.position)}`;
  });

  // Les plus récents d'abord : ce sont eux qu'on garde si la liste est trop longue.
  const objects = distinct(s).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const objectLines = objects.slice(0, MAX_OBJECTS).map((o) => {
    const ref = refs.of('M', o.id);
    const p = middle(o.geometry);
    places.set(ref, p);
    const hostile = o.style.affiliation === 'hostile';
    const old = now - Date.parse(o.updatedAt);
    const name = o.label || o.style.iconKey || KIND_LABEL[o.kind];
    named.push({ ref, name: o.label, p });
    // Ses propres zones de danger et axes ennemis ne sont pas des ennemis de plus.
    const contact = hostile && (o.kind === 'marker' || o.ownerMembershipId !== me);
    if (contact) contacts.push({ ref, name, p });
    if (contact && old <= OLD_CONTACT_MS) fresh.push({ ref, name, p });
    const what = o.kind === 'marker' ? (o.style.iconKey ?? 'marqueur') : KIND_LABEL[o.kind];
    const doubt = hostile && old > OLD_CONTACT_MS ? ' (ancien, douteux)' : '';
    const comment = o.comment ? `, note ${quote(o.comment)}` : '';
    return `${ref} ${o.label ? quote(o.label) : 'sans nom'} : ${what}, ${AFFILIATION_LABEL[o.style.affiliation]}, par ${o.ownerMembershipId === me ? 'vous' : o.ownerName}, il y a ${age(old)}${doubt}${audienceText(s, o)}${cell(p)}${setting(p)}${comment}`;
  });
  if (objects.length > MAX_OBJECTS) objectLines.push(`(et ${objects.length - MAX_OBJECTS} plus anciens, non listés)`);

  const near = (p: LonLat, list: readonly Place[], count: number) =>
    list
      .map((t) => ({ t, d: distance(p, t.p) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, count)
      .map(({ t, d }) => `${t.ref} à ${meters(d)} (${azimuth(p, t.p)})`);

  const headcount = (list: readonly LiveMember[]) =>
    (Object.keys(STATUS_LABEL) as PlayerStatus[]).flatMap((k) => {
      const n = list.filter((m) => m.status === k).length;
      return n ? [`${n} ${STATUS_LABEL[k]}`] : [];
    }).join(', ');

  const whereabouts = (list: readonly LiveMember[]): { p: LonLat | null; text: string } => {
    const located = list.filter((m) => m.position && m.status !== 'out');
    if (!located.length) return { p: null, text: 'position inconnue' };
    // Position moyenne des seules positions fraîches, s'il y en a : un téléphone éteint ne tire pas le groupe en arrière.
    const fresh = located.filter((m) => now - Date.parse(m.position!.recordedAt) <= OLD_POSITION_MS);
    const used = fresh.length ? fresh : located;
    const p = mean(used.map(at));
    const newest = Math.max(...used.map((m) => Date.parse(m.position!.recordedAt)));
    const parts = [`position d'il y a ${age(now - newest)}${fresh.length ? '' : ' (ancienne, douteuse)'}${cell(p)}${setting(p)}`];
    if (fresh.length) {
      const moves = fresh.flatMap((m) => {
        const old = track.get(m.membershipId)?.find((t) => now - t.at <= MOVE_WINDOW_MS);
        return old && now - old.at >= 20_000 ? [{ from: old.p, to: at(m), ms: now - old.at }] : [];
      });
      if (moves.length) {
        const from = mean(moves.map((m) => m.from));
        const to = mean(moves.map((m) => m.to));
        const d = distance(from, to);
        // En dessous, c'est le bruit du GPS.
        parts.push(d < 25 ? 'à l\'arrêt' : `se déplace, ${meters(d)} en ${age(Math.max(...moves.map((m) => m.ms)))} (${azimuth(from, to)})`);
      }
    }
    const targets = [...near(p, contacts, 2).map((x) => `contact ${x}`), ...near(p, objectives, 2).map((x) => `objectif ${x}`)];
    return { p, text: [...parts, ...targets].join(', ') };
  };

  const unitSpots: Place[] = [];
  const describe = (u: LiveUnit): string => {
    const own = members.filter((m) => m.unitId === u.id);
    const ref = unitRef(u.id);
    const parent = u.parentId ? ` (dans ${unitRef(u.parentId)})` : '';
    const leader = [...members, ...chiefs].find((m) => m.membershipId === u.leaderMembershipId);
    const chief = leader ? `chef ${nameOf(leader)}` : 'sans chef';
    const all = menOf(s, u.id);
    const teams = units.filter((x) => x.parentId === u.id && menOf(s, x.id).length).map((x) => unitRef(x.id));
    const head = `${ref} ${u.name}${parent} : ${[kindOf(u), chief, ownerText(s, u.id)].filter(Boolean).join(', ')}`;
    if (!all.length) return `${head}, aucun homme`;
    const total = teams.length ? [`${all.length} homme${all.length > 1 ? 's' : ''} en tout avec ${teams.join(', ')} (${headcount(all)}) ; un ordre à ${ref} vaut pour tous`] : [];
    // Un groupe dont tous les hommes sont dans ses équipes se trouve au milieu d'elles.
    const where = whereabouts(own.length ? own : all);
    if (where.p) {
      places.set(ref, where.p);
      if (own.length) unitSpots.push({ ref, name: u.name, p: where.p });
    }
    return [head, ...total, own.length ? `${teams.length ? 'en propre : ' : ''}${headcount(own)}` : 'aucun homme en propre', specialists(own), squadText(s, u.id), fatigueText(s, u.id), where.text].filter(Boolean).join(', ');
  };

  const section = (title: string, list: readonly string[], empty: string) => lines.push('', `${title} :`, ...(list.length ? list : [empty]));
  const loose = members.filter((m) => !m.unitId || !units.some((u) => u.id === m.unitId));
  const total = strength(s, now);
  if (chiefs.length) lines.push(`Autre commandant de l'équipe : ${chiefs.map((m) => `${nameOf(m)}, ${whereabouts([m]).text}`).join(' ; ')}.`);
  const rules = modeLines(s, refs, places, now);
  const perks = perkLines(s, now, refs);
  if (rules.length) section('MODE DE JEU, RÈGLES ET SCORE (c\'est ce qui décide de la victoire)', rules, 'aucun');
  section('UNITÉS', [...(total ? [total] : []), ...units.map((u) => (ownUnit(s, u.id) ? `${u.name} : votre section de commandement, c'est vous. Ne lui donnez ni ordre ni message ; adressez-vous à ses équipes.` : describe(u))), ...(loose.length ? [`Sans unité : ${loose.map((m) => `${nameOf(m)} (${STATUS_LABEL[m.status]})`).join(', ')}`] : [])], 'aucune');
  section('ZONES', zoneLines, 'aucune');
  if (flagLines.length) section('DRAPEAUX', s.flags.map((f, i) => [flagLines[i], near(f.position, unitSpots, 1)[0]].filter(Boolean).join(', ')), 'aucun');
  if (perks.length) section('PERKS DE L\'ÉQUIPE', perks, 'aucun');
  section('MARQUEURS ET DESSINS', objectLines, 'aucun');

  const reported = (s.reports ?? []).filter((r) => r.p);
  if (reported.length) {
    section('SIGNALEMENTS DES JOUEURS (non vérifiés)', reported.map((r) => {
      const ref = refs.of('S', r.id);
      places.set(ref, r.p!);
      named.push({ ref, name: reportName(r), p: r.p! });
      return `${ref} ${r.what}, par ${r.by} il y a ${age(now - r.at)}, à ${meters(r.distanceM!)} de lui (azimut ${String(Math.round(r.bearingDeg!)).padStart(3, '0')}°)${cell(r.p!)}${setting(r.p!)}`;
    }), 'aucun');
  }

  const seen = s.droneContacts.filter((c) => now - Date.parse(c.seenAt) <= OLD_CONTACT_MS);
  if (seen.length) {
    const anchors = [...places].map(([ref, p]) => ({ ref, name: '', p }));
    section('ENNEMIS VUS PAR DRONE', seen.map((c) => `il y a ${age(now - Date.parse(c.seenAt))}${cell([c.lon, c.lat])} : ${near([c.lon, c.lat], anchors, 1)[0] ?? 'lieu sans repère'}`), 'aucun');
  }

  if (s.standing?.length) {
    const who = { orga: 'l\'orga', chief: 'l\'autre commandant', player: 'un joueur, simple demande' };
    section('ORDRES REÇUS PAR VOUS, TOUJOURS VALABLES (appliquez-les dans chaque décision ; à rang égal, le plus récent l\'emporte ; l\'orga passe avant tous)', s.standing.map((x) => {
      const ref = x.position && refs.of('S', x.id);
      if (ref) places.set(ref, x.position!);
      return `${clock(new Date(x.at).toISOString())} ${x.by} (${who[x.rank]}) : ${quote(x.text)}${ref ? `, au lieu ${ref}${cell(x.position!)}` : ''}`;
    }), 'aucun');
  }

  const orders = s.orders.filter((o) => o.kind === 'order' && !s.standing?.some((x) => x.id === o.id)).slice(-10);
  section(
    'ORDRES',
    orders.map((o) => {
      const from = o.senderMembershipId === me ? 'vous' : o.senderName;
      const to = o.unitId ? unitRef(o.unitId) : "toute l'équipe";
      return `${clock(o.createdAt)} ${from} à ${to} : ${quote(o.body)}, reçu par ${o.recipients.filter((r) => r.ackAt).length} sur ${o.recipients.length}`;
    }),
    'aucun',
  );
  section(
    'DERNIERS MESSAGES',
    s.messages.slice(-MAX_MESSAGES).map((m) => `${clock(m.createdAt)} [${CHANNEL_LABEL[m.channel]}] ${m.senderMembershipId === me ? 'vous' : m.senderName} : ${quote(m.body)}`),
    'aucun',
  );
  const terrain: Summary['terrain'] = { places: [], positions: [], asked: [], twins: new Map() };
  if (ground) {
    const { on } = ground;
    const spot = ({ ref, name, p }: Place) => ({ ref, name, at: p });
    on.update(limits, s.zones, { units: unitSpots.map(spot), contacts: fresh.map(spot), objectives: objectives.map(spot), named: named.map(spot) }, ground.style, (p) => refs.of('L', p.id), now);
    for (const l of on.places) {
      const ref = refs.of('L', l.id);
      places.set(ref, l.at);
      const by = near(l.at, [...unitSpots, ...objectives], 1)[0];
      terrain.places.push({ ref, at: l.at, text: `${on.describe(l)}${by ? `, ${by}` : ''}` });
    }
    /** Nom d'un lieu visé : le modèle recopie ce qu'il lit, et les joueurs ne connaissent pas les références. */
    const nameOfRef = (ref: string) => {
      const l = on.places.find((x) => refs.of('L', x.id) === ref);
      const known = l ? placeTitle(l) : [...named, ...unitSpots].find((x) => x.ref === ref)?.name;
      return known || 'le contact';
    };
    const refOf = (p: Position) => refs.of('P', p.id);
    for (const p of on.positions) places.set(refOf(p), p.at);
    const routes = new Set<string>();
    for (const p of on.positions) {
      const ref = refOf(p);
      if (!p.route) {
        const by = near(p.at, unitSpots, 1)[0];
        terrain.positions.push({ ref, at: p.at, text: [`${p.kind} pour ${nameOfRef(p.target)}`, ...p.facts.filter(Boolean), on.landmark(p.at), by].filter(Boolean).join(', ') });
        continue;
      }
      const steps = on.positions.filter((q) => q.route?.from === p.route!.from && q.target === p.target);
      const key = `${p.route.from}>${p.target}`;
      const text = routes.has(key) ? `étape ${p.route.step} du même itinéraire` : `itinéraire couvert de ${nameOfRef(p.route.from)} vers ${nameOfRef(p.target)}, à tracer avec ces lieux : ${[p.route.from, ...steps.map(refOf), ...on.positions.filter((q) => !q.route && q.target === p.target).slice(0, 1).map(refOf)].join(', puis ')}. ${meters(p.route.lengthM)}, ${Math.round(p.route.coveredShare * 100)} % à couvert`;
      routes.add(key);
      terrain.positions.push({ ref, at: p.at, text });
    }
    on.positions.forEach((p, n) => p.target === on.askedRef && terrain.asked.push(`${terrain.positions[n]!.ref} ${terrain.positions[n]!.text}`));
    // Essayé avec gemma4:26b : il prend l'objectif « Hameau » pour le hameau « Malaval », à 500 m, et y envoie l'assaut.
    const wanted = named.find((x) => x.ref === on.askedRef && !x.ref.startsWith('S'));
    if (wanted?.name && on.grid) {
      const words = keywords(wanted.name);
      const close = on.positions.map((p, n) => ({ p, ref: terrain.positions[n]!.ref })).find(({ p }) => p.target === wanted.ref && p.kind === 'défense');
      const twins = on.places.filter((l) => keywords(`${l.kind} ${l.name}`).some((w) => words.includes(w)) && distance(l.at, wanted.p) > 150).sort((a, b) => distance(a.at, wanted.p) - distance(b.at, wanted.p));
      for (const l of twins) terrain.twins.set(refs.of('L', l.id), `ce lieu est ${placeTitle(l)}, pas ${quote(wanted.name)} (${wanted.ref}) qu'on vous demande${close ? ` : prenez ${close.ref}` : ''}`);
      const by = on.landmark(wanted.p);
      terrain.asked.unshift(
        `LE LIEU DEMANDÉ est ${wanted.ref} ${quote(wanted.name)}, marqué sur la carte de l'équipe${by ? `, ${by}` : ''}.${close ? ` Pour le prendre ou l'occuper, donnez ${close.ref} comme lieu.` : ''}${twins.length ? ` Ce n'est PAS ${twins.slice(0, 4).map((l) => `${refs.of('L', l.id)} ${placeTitle(l)}`).join(', ni ')} : n'y envoyez personne et n'écrivez pas ces noms.` : ''}`,
      );
    }
    // Les plus proches d'abord : sur un grand terrain, la liste suit l'équipe.
    const sectors = on.sectors
      .filter((x) => !brProblem(s, x.at, now))
      .map((x) => ({ x, d: unitSpots.length ? Math.min(...unitSpots.map((u) => distance(u.p, x.at))) : 0 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, MAX_SECTORS)
      .map(({ x }) => {
        const ref = refs.of('K', x.id);
        places.set(ref, x.at);
        const seenAt = on.seen.get(x.id);
        const foes = fresh.filter((c) => distance(c.p, x.at) <= x.sizeM / 2).length;
        return [`${ref} ${x.text}`, near(x.at, unitSpots, 1)[0], seenAt === undefined ? 'JAMAIS VU' : `vu il y a ${age(now - seenAt)}`, foes ? 'ENNEMI signalé ici' : ''].filter(Boolean).join(', ');
      });
    const list = (spots: readonly SpotView[]) => spots.map((x) => `${x.ref} ${x.text}`);
    if (!on.grid) section('TERRAIN', [], 'pas encore analysé : n\'en dites rien');
    else {
      section(on.grid.data.reliefOnly ? 'LIEUX (relief seul, sol inconnu)' : 'LIEUX', list(terrain.places), 'aucun');
      section('SECTEURS DE LA ZONE (carrés de même taille ; le lieu donné est le meilleur point de chacun)', sectors, 'aucun');
      section('POSITIONS CONSEILLÉES (vues estimées)', list(terrain.positions), 'aucune');
    }
  }
  return { text: lines.join('\n'), places, terrain };
}
