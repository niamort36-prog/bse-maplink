import { describe, expect, it } from 'vitest';
import iconFiles from '../../../web/src/generated/icon-files.json';
import { buildCatalog } from '@web/icons/catalog';
import { MISSION_KEYS, NATO_SYMBOLS } from '@web/icons/generated';
import { bearing, destination, distance, type LonLat } from '@web/objects/geometry';
import { ICONS, planAction, planProblem, sendsIndoors, type Action, type Context } from '../actions';
import { DEFAULT_EMERGENCY_WORDS, isEmergency } from '../emergency';
import { limitsOf } from '../limits';
import { CARDS, COMMAND, command, onlyInforms, tactics } from '../tactics';
import { calls, DEFAULT_SETTINGS, knownScenario, maneuver, personaText, settingsSchema } from '../profile';
import { reminders } from '../prompt';
import type { CampState } from '../protocol';
import { buildSummary, Refs } from '../summary';
import { CENTER, marker, ME, member, NOW, square, state, uuid, zone } from './helpers';

const play = zone(1, 'playArea', CENTER, { geometry: { type: 'Polygon', coordinates: [square(CENTER, 1000)] } });
const goal = zone(2, 'objective', destination(CENTER, 0, 300));
const pond = zone(3, 'forbidden', destination(CENTER, 90, 500), { name: 'Étang' });
const field = (extra: Partial<CampState> = {}) => state({ zones: [play, goal, pond], ...extra });

function context(s: CampState = field()): Context {
  const limits = limitsOf(s.zones, null);
  const refs = new Refs();
  return { state: s, limits, refs, places: buildSummary(s, limits, refs, new Map(), NOW).places };
}
const at = (ref: string, bearingDeg: number | null = null, distanceM: number | null = null) => ({ ref, bearingDeg, distanceM });
const mark = (extra: Partial<Extract<Action, { type: 'addMarker' }>> = {}): Action => ({ type: 'addMarker', icon: 'infantry', affiliation: 'hostile', label: 'Contact', comment: '', place: at('Z1'), to: null, ...extra });
const order = (extra: Partial<Extract<Action, { type: 'order' }>> = {}): Action => ({ type: 'order', unit: 'U1', text: 'Avancez.', place: at('Z1'), ...extra });
const refusal = (a: Action, c = context()) => {
  const r = planAction(a, c);
  return 'refused' in r ? r.refused : null;
};
const ok = (a: Action, c = context()) => {
  const r = planAction(a, c);
  if ('refused' in r) throw new Error(r.refused);
  return r.plan;
};

describe('actions de l\'IA', () => {
  it('calcule un lieu : référence, azimut et distance', () => {
    const c = context();
    const [p] = ok(mark({ place: at('Z1', 90, 150) }), c).points as [LonLat];
    expect(distance(c.places.get('Z1')!, p)).toBeCloseTo(150, 0);
    expect(bearing(c.places.get('Z1')!, p)).toBeCloseTo(90, 0);
    expect(refusal(mark({ place: at('Z1', null, 150) }))).toContain('sans azimut');
  });

  it('un repère pour une unité part en privé à chacun de ses joueurs, et ne compte que pour un', () => {
    const c = context();
    const mine = (extra: object) => mark({ icon: 'waypoint-point', affiliation: 'friend', label: 'Objectif', place: at('U1', 0, 50), ...extra });
    const plan = ok(mine({ to: 'Alpha' }), c);
    const bodies = [plan.body, ...plan.also!.map((x) => x.body)] as Array<{ id: string; shareScope: string; recipientMembershipId: string }>;
    expect(bodies.map((b) => [b.shareScope, b.recipientMembershipId])).toEqual([['player', uuid(101)], ['player', uuid(102)]]);
    expect(new Set(bodies.map((b) => b.id)).size).toBe(2);
    expect(plan.text).toContain('pour Alpha');
    expect(ok(mine({ to: 'Joueur1' }), c)).toMatchObject({ body: { recipientMembershipId: uuid(101) }, also: [] });
    expect(ok(mine({}), c).body).toMatchObject({ shareScope: 'team', recipientMembershipId: null });
    // Un nom d'unité suffit ; un axe ennemi, lui, reste à tous.
    const axis = (affiliation: 'friend' | 'hostile'): Action => ({ type: 'addDrawing', shape: 'arrow', places: [at('U1'), at('Z1')], radiusM: null, label: 'Axe d\'attaque Alpha', affiliation, to: null });
    expect(ok(axis('friend'), c)).toMatchObject({ body: { shareScope: 'player' }, also: [{}] });
    expect(ok(axis('hostile'), c).body).toMatchObject({ shareScope: 'team' });
    // Ce que toute l'équipe doit savoir ne se cache pas.
    expect(refusal(mark({ to: 'Alpha' }), c)).toContain('toute l\'équipe');
    expect(refusal(mine({ icon: 'rally-point', to: 'Alpha' }), c)).toContain('toute l\'équipe');

    const copy = (n: number, to: string) => marker(n, CENTER, { label: 'Objectif', ownerMembershipId: ME, shareScope: 'player', recipientMembershipId: to, style: { ...marker(1, CENTER).style, affiliation: 'friend' } });
    const s = field({ objects: [copy(1, uuid(101)), copy(2, uuid(102))] });
    const again = context(s);
    const text = buildSummary(s, again.limits, again.refs, new Map(), NOW).text;
    expect(text.match(/« Objectif »/g)).toHaveLength(1);
    expect(text).toContain('vu seulement par Alpha');
    expect(ok({ type: 'removeMarker', ref: 'M1' }, again)).toMatchObject({ method: 'DELETE', path: `objects/${uuid(301)}`, also: [{ path: `objects/${uuid(302)}` }] });
    expect(ok({ type: 'moveMarker', ref: 'M1', place: at('U1', 0, 60) }, again).also).toHaveLength(1);
  });

  it('refuse un lieu inconnu, hors limites ou en zone interdite', () => {
    expect(refusal(mark({ place: at('Z9') }))).toBe('lieu inconnu : Z9');
    expect(refusal(mark({ place: at('Z1', 0, 1500) }))).toContain('hors des limites');
    expect(refusal(order({ place: at('Z2') }))).toBe('lieu dans la zone interdite « Étang »');
    expect(refusal(mark(), context(state({ zones: [goal] })))).toContain('limites du terrain inconnues');
  });

  it('refuse un trait qui traverse une zone interdite', () => {
    const arrow = (places: ReturnType<typeof at>[]): Action => ({ type: 'addDrawing', shape: 'arrow', places, radiusM: null, label: '', affiliation: 'friend', to: null });
    expect(refusal(arrow([at('U1'), at('U1', 90, 900)]))).toContain('zone interdite');
    expect(ok(arrow([at('U1'), at('Z1')])).body).toMatchObject({ kind: 'arrow', shareScope: 'team' });
    // Un ennemi, lui, peut venir par une zone interdite.
    expect(ok({ ...arrow([at('U1'), at('Z1')]), affiliation: 'hostile' } as Action)).toMatchObject({ isPath: false });
    // Coins donnés dans le désordre : la zone est fermée et ne se croise pas.
    const zone = (places: ReturnType<typeof at>[]): Action => ({ type: 'addDrawing', shape: 'polygon', places, radiusM: null, label: 'Secteur', affiliation: 'friend', to: null });
    const { geometry } = ok(zone([45, 225, 135, 315].map((b) => at('U1', b, 40)))).body as { geometry: { type: string; coordinates: number[][][] } };
    expect(geometry.type).toBe('Polygon');
    const ring = geometry.coordinates[0]!;
    expect(ring).toHaveLength(5);
    expect(ring[4]).toEqual(ring[0]);
    const right = ring.slice(0, 4).map((p, i) => p[0]! > ring[(i + 2) % 4]![0]!);
    expect(right.filter(Boolean)).toHaveLength(2);
    expect(refusal(zone([at('U1'), at('U1', 90, 50)]))).toContain('au moins trois lieux');
    expect(refusal(zone([at('U1'), at('U1', 90, 50), at('U1', 90, 80)]))).toContain('trop petite');
  });

  it('donne un ordre à une unité ou à toute l\'équipe, avec sa position', () => {
    expect(ok(order()).body).toMatchObject({ unitId: uuid(50), position: { lon: expect.any(Number) as number } });
    expect(ok(order({ unit: 'all', text: 'Tenez.', place: null })).body).toMatchObject({ unitId: null, position: null });
    expect(ok(order({ unit: 'all', text: 'Tenez.', place: at('null') })).body).toMatchObject({ position: null });
    expect(refusal(order({ text: 'Avancez vers le bois.', place: at('null') }))).not.toBeNull();
    expect(ok(order({ unit: 'U1 Alpha', place: at('Alpha') })).points[0]).toEqual(context().places.get('U1'));
    expect(ok(order({ unit: 'alpha' }))).toMatchObject({ body: { unitId: uuid(50) }, from: expect.any(Array) as LonLat });
    expect(refusal(order({ unit: 'U7' }))).toBe('unité inconnue : U7');
    expect(refusal(order({ unit: 'Z1' }))).toBe('unité inconnue : Z1');
    expect(refusal(order({ text: 'a'.repeat(501) }))).toContain('trop long');
    expect(refusal(order({ text: 'Rejoignez U1.' }))).toContain('référence interne (U1)');
    expect(refusal(order({ text: 'Prenez le tireur au P90.' }))).toBeNull();
    const s = field();
    s.live!.members = [];
    expect(refusal(order({ place: null }), context(s))).toBe('personne dans cette unité');
  });

  it('ne touche qu\'à ses propres éléments', () => {
    const mine = marker(1, CENTER, { ownerMembershipId: ME });
    const c = context(field({ objects: [mine, marker(2, CENTER, { updatedAt: mine.createdAt.replace('T1', 'T0') })] }));
    expect(ok({ type: 'removeMarker', ref: c.refs.of('M', mine.id) }, c).path).toBe(`objects/${mine.id}`);
    expect(ok({ type: 'moveMarker', ref: c.refs.of('M', mine.id), place: at('Z1') }, c).method).toBe('PATCH');
    expect(refusal({ type: 'removeMarker', ref: c.refs.of('M', uuid(302)) }, c)).toContain('pas à vous');
  });

  it('respecte le choix de l\'orga et le nombre d\'éléments', () => {
    const off = field();
    off.live = { ...off.live!, disabledFeatures: ['markers'] };
    expect(refusal(mark(), context(off))).toContain('retiré les marqueurs');
    const many = Array.from({ length: 15 }, (_, i) => marker(i, CENTER, { ownerMembershipId: ME }));
    expect(refusal(mark(), context(field({ objects: many })))).toContain('déjà 15');
  });

  it('écrit en privé à un joueur de l\'équipe, et seulement à lui', () => {
    const say = (to: string | null): Action => ({ type: 'say', channel: 'dm', to, text: 'Reçu.' });
    expect(ok(say('joueur1')).body).toMatchObject({ recipientMembershipId: member(1).membershipId });
    expect(refusal(say('Inconnu'))).toContain('joueur inconnu');
    expect(refusal(say(null))).toContain('sans destinataire');
  });

  it('un message qui commande une unité attend l\'accord de l\'orga, une réponse non', () => {
    const click = (text: string) => ok({ type: 'say', channel: 'team', to: null, text }).needsClick;
    for (const t of ['Alpha, progressez vers le bois.', 'Bien reçu. ALPHA : tenez la lisière !', 'À tous : repliez-vous.']) expect(click(t), t).toBe(true);
    for (const t of ['Alpha est au bois, vous pouvez le rejoindre.', 'Bien reçu.', 'Je n\'ai pas ce renseignement, indiquez-moi votre position.']) expect(click(t), t).toBe(false);
  });
  it('un ordre de mouvement dit où aller', () => {
    const text = (t: string) => ({ type: 'order', unit: 'U1', text: t, place: null }) as const;
    for (const t of ['Suivez l\'itinéraire vers le contact.', 'Engagez l\'assaut par le flanc.', 'Utilisez l\'itinéraire couvert vers le contact.']) expect(refusal(text(t)), t).toContain('sans lieu');
    for (const t of ['Tenez.', 'N\'avancez pas.', 'Repliez-vous !']) expect(ok(text(t)).body).toMatchObject({ position: null });
  });
  it('recontrôle une proposition : zone interdite tracée après coup, élément disparu', () => {
    const c = context();
    const p = ok(mark(), c);
    expect(planProblem(c, p)).toBeNull();
    const blocked = field({ zones: [play, zone(4, 'forbidden', destination(CENTER, 0, 300))] });
    expect(planProblem({ state: blocked, limits: c.limits }, p)).toContain('zone interdite');
    const mine = marker(1, CENTER, { ownerMembershipId: ME });
    const c2 = context(field({ objects: [mine] }));
    expect(planProblem(c, ok({ type: 'removeMarker', ref: 'M1' }, c2))).toContain('n\'existe plus');
  });

  it('ne propose que des icônes du catalogue', () => {
    const keys = [...buildCatalog(iconFiles).map((e) => e.key), ...NATO_SYMBOLS.map((s) => s.key), ...MISSION_KEYS];
    expect(Object.keys(ICONS).filter((k) => !keys.includes(k))).toEqual([]);
  });
});

describe('urgence réelle', () => {
  it('reconnaît un vrai blessé ou un arrêt de jeu, quels que soient accents et casse', () => {
    for (const t of ['On a un BLESSE ici', 'il est inconscient !!', 'Arrêt-de-jeu', 'no play no play', 'appelez le 15', 'Paul saigne beaucoup', 'il ne respire plus']) expect(isEmergency(t, DEFAULT_EMERGENCY_WORDS), t).toBe(true);
  });
  it('laisse passer les touchés du jeu', () => {
    for (const t of ['Je suis touché', 'Besoin médic', 'Contact !', 'terrain accidenté au nord', 'azimut 112', 'RAS']) expect(isEmergency(t, DEFAULT_EMERGENCY_WORDS), t).toBe(false);
  });
});

describe('profil et scénario', () => {
  it('ne livre une ligne d\'« Il ignore » qu\'une fois révélée, à la main ou à son heure', () => {
    const line = (n: number, revealAt: string | null, revealed = false) => ({ id: uuid(n), text: `secret${n}`, revealAt, revealed });
    const s = { ...DEFAULT_SETTINGS, knows: 'briefing', ignores: [line(1, null), line(2, null, true), line(3, new Date(NOW).toISOString()), line(4, new Date(NOW + 1000).toISOString())], believes: 'faux' };
    expect(knownScenario(s, NOW).split('\n')).toEqual(['briefing', 'secret2', 'secret3', 'faux']);
  });
  it('refuse une fausse information sur la sécurité', () => {
    const believes = settingsSchema.shape.believes;
    expect(believes.safeParse('La zone interdite est ouverte').success).toBe(false);
    expect(believes.safeParse('Les Rouges sont au nord').success).toBe(true);
  });
  it('chaque style donne une conduite et des chiffres différents', () => {
    const texts = (['defensive', 'offensive', 'resistant', 'guerrilla'] as const).map((style) => personaText({ ...DEFAULT_SETTINGS.persona, style }, 6));
    expect(new Set(texts).size).toBe(4);
    expect(texts[0]).toContain('3 unités engagées au plus sur 6');
    expect(texts[1]).toContain('6 unités engagées au plus sur 6');
  });
  it('chaque style a sa manœuvre, avec sa part d\'unités, même pour une seule', () => {
    const say = (n: number) => (['defensive', 'offensive', 'resistant', 'guerrilla'] as const).map((s) => maneuver(s, n));
    expect(say(2)[0]).toMatch(/^1 unité sur une position de « défense ».*l'autre en réserve/);
    expect(say(6)[2]).toMatch(/^2 unités cachées en « observation ».*les 4 autres à couvert/);
    for (const n of [1, 2, 6]) expect(new Set(say(n)).size).toBe(4);
    expect(say(1).join()).not.toMatch(/autre/);
  });
  it('procédures : la fiche de la situation d\'abord, celles du style à défaut', () => {
    const titles = (text: string, style: 'defensive' | 'guerrilla' = 'defensive') => tactics(style, [text]).cards.map((c) => c.title);
    expect(titles('Alpha est sous le feu, on se replie !')).toEqual(['Pris à partie', 'Décrocher']);
    expect(titles('Où se mettre pour surveiller la ferme ?')).toEqual(['Reconnaître et surveiller']);
    expect(titles('Attaquez le hameau')).toEqual(['Attaquer un point']);
    expect(titles('Le drapeau va être attaqué')).toEqual(['Tenir un point']);
    expect(titles('Vos ordres ?')).toEqual(['Tenir un point', 'Bien commander']);
    expect(titles('Vos ordres ?', 'guerrilla')).toEqual(['Embuscade', 'Décrocher']);
    // Une fiche ne doit ni pousser dans un bâtiment, ni être prise pour une urgence si l'IA la reprend.
    for (const c of [...Object.values(CARDS), ...Object.values(COMMAND)]) expect([sendsIndoors(c.text), isEmergency(c.text, DEFAULT_EMERGENCY_WORDS), c.text.length < 450], c.title).toEqual([false, false, true]);
  });
  it('méthode du chef : pour un plan, un ordre ou un point de situation, sinon rien', () => {
    const titles = (text: string, sitrep = false) => command(text ? [text] : [], sitrep).map((c) => c.title);
    expect(titles('Quel est votre plan ?')).toEqual(['Choisir l\'effet principal', 'Comparer deux plans']);
    expect(titles('Que va faire l\'ennemi ?')).toEqual(['Prévoir l\'ennemi']);
    expect(titles('Et si on perd le drapeau ?')).toEqual(['Comparer deux plans']);
    expect(titles('Vos ordres ?')).toEqual(['Donner un ordre clair']);
    expect(titles('Où en est-on ?')).toEqual(['Suivre la situation']);
    expect(titles('Je reviens, faites-moi un topo.')).toEqual(['Passer la relève']);
    expect(titles('Alpha est sous le feu !')).toEqual(['Décider dans l\'urgence']);
    expect(titles('Contact ennemi signalé par Bravo-1 (M3 dans le résumé)')).toEqual([]);
    expect(titles('', true)).toEqual(['Suivre la situation']);
    expect(titles('Prenez le hameau.')).toEqual([]);
  });
  it('une simple question ne reçoit pas de manœuvre, une demande de décision oui', () => {
    for (const q of ['Que fait Alpha ?', 'Où est l\'ennemi ?', 'Combien sommes-nous ?', 'Quel est votre plan ?', 'Que va faire l\'ennemi ?', 'Fais-nous un résumé de ce qui s\'est passé', 'Un bilan ?', 'Quelqu\'un a vérifié du côté de Bospertus ?', 'On a trouvé quoi à la lumière ?']) expect(onlyInforms([q]), q).toBe(true);
    for (const q of ['Vos ordres ?', 'Que faire ?', 'On fait quoi, on va où ?', 'Où se mettre ?', 'Où placer Bravo ?', 'On attaque ?', 'Où se mettre pour surveiller la ferme ?', 'Contact au nord']) expect(onlyInforms([q]), q).toBe(false);
    expect(onlyInforms(['Que fait Alpha ?', 'Contact ennemi signalé par Bravo-1'])).toBe(false);
    expect(onlyInforms([])).toBe(false);
  });
  it('rappelle à côté de la question ce que le briefing en dit', () => {
    const scenario = 'Prendre le hameau. Les Rouges sont 8.\nUne bombe est sous le pont\nFaucon commande les Bleus.';
    expect(reminders(scenario, ['Faucon, combien de rouges ?'], 'Faucon')).toEqual(['Les Rouges sont 8.']);
    expect(reminders(scenario, ['Que sais-tu du PONT ?'], 'Faucon')).toEqual(['Une bombe est sous le pont']);
    expect(reminders(scenario, ['RAS'], 'Faucon')).toEqual([]);
  });
  it('reconnaît son indicatif en mot entier', () => {
    expect(calls('faucon, où aller ?', 'Faucon')).toBe(true);
    expect(calls('les fauconniers', 'Faucon')).toBe(false);
  });
});
