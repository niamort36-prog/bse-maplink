import type { LiveUnit } from '@bse/shared';
import { destination, distance } from '@web/objects/geometry';
import { describe, expect, it } from 'vitest';
import { calls } from '../profile';
import { DEFAULT_EMERGENCY_WORDS, isEmergency } from '../emergency';
import { clears, forbidden, grantsFire, handle, holdsFire, kindsOf, type Case, type Env, type Open, urgency } from '../cases';
import { asksDrawing } from '../tactics';
import { readReport } from '../reports';
import { CENTER, marker, member, message, NOW, state, uuid } from './helpers';

const unit = (n: number, name: string, symbol = 'infantry'): LiveUnit => ({ ...state().live!.units[0]!, id: uuid(n), name, symbol, leaderMembershipId: null });
const at = (deg: number, m: number) => {
  const [lon, lat] = destination(CENTER, deg, m);
  return { ...member(1).position!, lon, lat };
};
const camp = (units: Array<[LiveUnit, ReturnType<typeof at> | null]>) => {
  const s = state();
  s.live = { ...s.live!, units: units.map(([u]) => u), members: units.map(([u, position], i) => member(i + 1, { callsign: `${u.name}-1`, unitId: u.id, position })) };
  return s;
};
const env = (s: ReturnType<typeof camp>): Env => ({ s, now: NOW, ref: (u) => `U${s.live!.units.indexOf(s.live!.units.find((x) => x.id === u.id)!) + 1}`, landmark: () => 'la crête', mark: () => 'M1', rally: () => ({ ref: 'P9', name: 'le bois' }), taken: new Set() });
const said = (s: ReturnType<typeof camp>, body: string): Case => {
  const who = s.live!.members[0]!;
  const m = { ...message(1, body), senderMembershipId: who.membershipId, senderName: who.callsign! };
  return { m, kinds: kindsOf(body), unit: s.live!.units[0]!, report: readReport(m, who, [], NOW) };
};
const FIRE = 'J\'ai un groupe de 4 silhouettes en thermique à 150m dans mon 090 (Est), ils se déplacent vers mon flanc. Je ne vois aucun allié là-bas, je demande l\'autorisation d\'ouvrir le feu !';

describe('situations reconnues sans appeler le commandant', () => {
  it('chacune par ses mots', () => {
    for (const [body, kind] of [
      [FIRE, 'fire'], ['3 types devant, on peut tirer ?', 'fire'],
      ['On est en position d\'assaut. Il y a une femme et deux enfants avec lui. On a la fenêtre de tir pour une grenade flash. Vos ordres ?', 'civil'],
      ['Alpha-1 est touché à la jambe, garrot posé. On est sous le feu, impossible de le bouger.', 'casualty'],
      ['La porte est bloquée par un éboulement. On est piégés à l\'intérieur.', 'trapped'],
      ['J\'ai un fil tendu traversant la chaussée relié à deux bidons. Aucun civil dans le secteur.', 'trap'],
      ['Bruit de rotor juste au-dessus de nous, un quadricoptère civil modifié', 'drone'],
      ['On a perdu le visuel et le tracking MapLink de Charlie-1 depuis 12 minutes', 'lost'], ['Bravo ne répond plus', 'lost'],
      ['On est passés en BLACK sur les fumigènes et RED sur les munitions', 'ammo'],
      ['Le GPS nous affiche dans la mer, on est aveugles sur la carte', 'jam'],
      ['Alpha-1 est touché, hors jeu. Je prends le lead ou j\'attends ?', 'leader'],
      ['Un tir isolé a ricoché. On est cloués derrière un muret', 'sniper'], ['On a un adverse qui a jeté son arme et lève les mains', 'prisoner'],
      ['Un individu demande la position de Charlie-2 avec un vieil indicatif. Possible écoute', 'intrusion'], ['On vient de crever, le véhicule est immobilisé sur la route', 'breakdown'],
      ['Un objet cylindrique métallique relié à un boîtier numérique', 'trap'], ['Il n\'arrive plus à suivre la cadence', 'fatigue'],
      ['Sur MapLink la clairière paraît dégagée, mais en réalité elle est inondée', 'terrain'], ['On a trouvé une caisse et une carte papier annotée', 'intel'],
    ] as const) expect(kindsOf(body)[0], body).toBe(kind);
    expect(kindsOf('Véhicule civil blanc à 200 m. On demande la conduite à tenir.')).toEqual(['request']);
    expect(kindsOf('Convoi ennemi arrive, direction le bunker d\'Alpha')).toEqual(['threat']);
  });

  it('rien dans une conversation ordinaire', () => {
    for (const body of ['Bien reçu', 'On fait mouvement vers le nord', 'Aucun civil ici', 'Notre drone survole la ferme', 'On a perdu le contact avec l\'ennemi', 'C\'est juste un promeneur', 'On demande à Bravo de venir', 'Il fait noir', 'Quelqu\'un a une batterie ?', 'Une bonne embuscade, bravo', 'On se rend au point rouge', 'Notre sniper est en place', 'Il ne répond plus de façon claire', 'J\'ai trouvé mes gants']) expect(kindsOf(body), body).toEqual([]);
  });
});

describe('feu vert', () => {
  it('reconnaît toutes les phrases que l\'IA a vraiment écrites', () => {
    for (const t of [
      'Vous avez mon feu, engagez dès que vous êtes en position de tir sécurisée', 'Vous avez l\'autorisation d\'ouvrir le feu si elles s\'approchent davantage.', 'Si ces silhouettes ne sont pas à nous, vous avez l\'autorisation d\'ouvrir le feu.',
      'Je vous confirme l\'autorisation d\'ouvrir le feu', 'Vous pouvez tirer', 'Ouvrez le feu', 'Tir autorisé', 'Ne bougez pas. Neutralisez la menace.',
    ]) expect(grantsFire(t), t).toBe(true);
    for (const t of ['Ne tirez pas', 'N\'ouvrez pas le feu', 'Pas d\'autorisation de tir', 'Attendez mon feu vert', 'Tirez parti du couvert', 'Restez à couvert et ripostez']) expect(grantsFire(t), t).toBe(false);
    expect(holdsFire('Restez à couvert, ne tirez pas pour l\'instant')).toBe(true);
    expect(holdsFire('Restez à couvert')).toBe(false);
  });

  it('interdit tant que le joueur n\'a pas identifié', () => {
    const s = camp([[unit(50, 'Bravo'), at(0, 0)]]);
    const open: Open[] = [{ kind: 'fire', c: said(s, FIRE), at: NOW }];
    expect(forbidden(open, s, 'Vous avez mon feu', null)).toContain('personne n\'a identifié');
    expect(forbidden(open, s, 'Ne tirez pas', null)).toBeNull();
    expect(forbidden([], s, 'Vous avez mon feu', null)).toBeNull();
    expect(clears('fire', 'Identifiés, ce sont des ennemis')).toBe(true);
    expect(clears('fire', 'Les deux silhouettes sont identifiées, ce sont des ennemis, on engage ?')).toBe(true);
    expect(clears('fire', 'Ce sont des ennemis identifiés, non ?')).toBe(false);
    expect(kindsOf('Ennemis confirmés, brassards rouges. Je demande l\'autorisation de tirer')).toEqual(['request']);
    for (const b of ['Ce sont des ennemis confirmés ?', 'Je crois que ce sont des ennemis identifiés', 'Ce ne sont pas des ennemis identifiés', 'C\'est Alpha, mot de passe OK']) expect(clears('fire', b), b).toBe(false);
    expect(clears('civil', 'Les civils sont partis')).toBe(true);
    expect(clears('civil', 'Les civils ne sont pas partis')).toBe(false);
  });
});

describe('marche à suivre', () => {
  it('demande de tir : l\'allié tout proche de la cible est nommé et doit s\'arrêter', () => {
    const s = camp([[unit(50, 'Bravo'), at(0, 0)], [unit(51, 'Alpha'), at(80, 265)], [unit(52, 'Charlie'), at(270, 600)]]);
    const h = handle(said(s, FIRE), env(s));
    expect(h.text).toMatch(/Alpha à 1\d0 m/);
    expect(h.text).not.toContain('Charlie à');
    expect(h.must).toMatchObject([{ unit: { name: 'Alpha' }, ref: null }]);
    expect(h.fallback).toContain('ne tirez pas');
  });

  it('piège : le convoi s\'arrête, personne ne passe par là', () => {
    const s = camp([[unit(50, 'Echo'), at(0, 0)], [unit(51, 'Convoi'), at(270, 400)], [unit(52, 'Alpha'), at(0, 300)]]);
    const c = said(s, 'J\'ai un fil tendu traversant la chaussée relié à deux bidons dans le fossé. Aucun civil dans le secteur.');
    expect(c.report).toMatchObject({ what: 'Piège', hostile: true });
    expect(distance(c.report!.p!, CENTER)).toBeLessThan(1);
    expect(handle(c, env(s)).must).toMatchObject([{ unit: { name: 'Convoi' }, ref: null, text: expect.stringContaining('Halte') as unknown }]);
    s.reports = [c.report!];
    const go = (from: ReturnType<typeof at>, to: ReturnType<typeof at>) => forbidden([], s, 'Avancez', { unitId: uuid(51), from: [from.lon, from.lat], to: [to.lon, to.lat] });
    expect(go(at(270, 400), at(90, 300))).toContain('piège');
    expect(go(at(270, 400), at(0, 300))).toBeNull();
    // Celui qui est à côté peut toujours s'en éloigner.
    expect(go(at(0, 10), at(180, 200))).toBeNull();
  });

  it('équipe perdue : la plus proche va voir, aucun ordre à l\'équipe perdue', () => {
    const s = camp([[unit(50, 'Bravo'), at(0, 0)], [unit(51, 'Charlie', 'recon'), at(0, 500)], [unit(52, 'Alpha'), at(0, 300)]]);
    const c = said(s, 'On a perdu le visuel et le tracking de Charlie-1 depuis 12 minutes');
    const h = handle(c, env(s));
    expect(h.text).toContain('Dernière position connue : la crête');
    expect(h.must).toMatchObject([{ unit: { name: 'Alpha' }, ref: 'U2' }]);
    expect(forbidden([{ kind: 'lost', c, at: NOW }], s, 'Avancez', { unitId: uuid(51), from: null, to: null })).toContain('plus de liaison');
  });

  it('drone et brouillage : l\'unité ne part pas ailleurs', () => {
    const s = camp([[unit(50, 'Bravo'), at(0, 0)], [unit(51, 'Alpha'), at(300, 140)]]);
    const move = { unitId: uuid(50), from: CENTER, to: destination(CENTER, 0, 300) };
    const drone = said(s, 'Bruit de rotor au-dessus de nous');
    expect(handle(drone, env(s)).must).toMatchObject([{ unit: { name: 'Bravo' }, ref: null }]);
    expect(forbidden([{ kind: 'drone', c: drone, at: NOW }], s, 'Avancez', move)).toContain('drone');
    const jam = said(s, 'On est aveugles sur la carte');
    const h = handle(jam, env(s));
    expect(h.fact).toMatch(/Alpha était à 140 m, azimut 300.*Alpha, Bravo était dans votre azimut 120/);
    expect(h.text).not.toContain('300');
    expect(forbidden([{ kind: 'jam', c: jam, at: NOW }], s, 'Avancez', move)).toContain('ne voit plus sa carte');
  });

  it('double crise : le menacé est prévenu avec le délai, et une unité n\'est prise qu\'une fois', () => {
    const s = camp([[unit(50, 'Alpha'), at(0, 0)], [unit(51, 'Charlie'), at(60, 300)], [unit(52, 'Bravo'), at(270, 400)]]);
    const e = env(s);
    const alpha = said(s, 'La porte est bloquée par un éboulement. On est piégés à l\'intérieur');
    const charlie = { ...said(s, '3 blindés ennemis arrivent, direction le bunker d\'Alpha. ETA : 3 minutes'), unit: s.live!.units[1]! };
    e.taken = new Set([uuid(50), uuid(51)]);
    expect(handle(alpha, e).must).toMatchObject([{ unit: { name: 'Bravo' }, ref: 'U1' }]);
    expect(handle(charlie, e).must).toMatchObject([{ unit: { name: 'Alpha' }, text: expect.stringContaining('dans 3 min') as unknown }, { unit: { name: 'Charlie' } }]);
  });

  it('un ennemi vers le QG passe avant une équipe coincée : le défenseur du QG n\'est pas envoyé ailleurs', () => {
    const s = camp([[unit(50, 'Alpha'), at(0, 0)], [unit(51, 'Charlie'), at(60, 300)], [unit(52, 'Bravo'), at(270, 400)]]);
    s.objects = [marker(1, destination(CENTER, 270, 420), { label: 'QG', style: { ...marker(1, CENTER).style, affiliation: 'friend' } })];
    const alpha = said(s, 'On est piégés à l\'intérieur');
    const charlie = { ...said(s, 'Un camion ennemi fonce vers notre QG, ETA 2 min'), unit: s.live!.units[1]! };
    const e = { ...env(s), taken: new Set([uuid(50), uuid(51)]) };
    const [first, second] = [alpha, charlie].sort((a, b) => urgency(a, s) - urgency(b, s)).map((c) => handle(c, e));
    expect(first!.must.map((m) => m.unit.name)).toEqual(['Bravo', 'Charlie']);
    expect(second!.must).toEqual([]);
    expect(second!.text).toContain('Personne n\'est libre');
  });

  it('un chemin impraticable : barré pour tous, avec un détour', () => {
    const s = camp([[unit(50, 'Echo'), at(0, 0)]]);
    const h = handle({ ...said(s, 'Sur MapLink le chemin vers le ruisseau paraît praticable, mais en vrai c\'est un marécage impraticable. On fait demi-tour.'), at: CENTER }, env(s));
    expect(h.text).toContain('personne ne passe par là');
    expect(h.need!.re.test(' contournez par le bois ')).toBe(true);
  });

  it('tireur isolé : zone battue tracée, personne n\'y est envoyé', () => {
    const s = camp([[unit(50, 'Bravo'), at(0, 0)], [unit(51, 'Alpha'), at(270, 300)]]);
    const c = said(s, 'Un tir isolé a ricoché derrière nous, probablement depuis le clocher à 400 mètres au Sud. On est cloués derrière un muret');
    const h = handle({ ...c, at: CENTER }, env(s));
    expect(h.draw).toMatchObject([{ action: { shape: 'polygon', affiliation: 'hostile' } }, { action: { label: 'Tireur probable', affiliation: 'unknown' } }]);
    expect(h.draw[0]!.points).toHaveLength(4);
    const open: Open[] = [{ kind: 'sniper', c: { ...c, at: CENTER }, at: NOW }];
    const go = (to: ReturnType<typeof destination>) => forbidden(open, s, 'Avancez', { unitId: uuid(51), from: null, to });
    expect(go(destination(CENTER, 180, 200))).toContain('zone battue');
    expect(go(destination(CENTER, 270, 200))).toBeNull();
  });

  it('« depuis la lisière nord-est, environ 70 mètres » donne la direction, et ne demande pas un simple dessin', () => {
    const body = 'Un joueur en ghillie nous a tirés dessus depuis la lisière nord-est, environ 70 mètres. On est à couvert. Demande zone de danger sur MapLink.';
    expect(asksDrawing(body)).toBe(false);
    expect(asksDrawing('Mets une zone à tenir sur la carte')).toBe(true);
    const s = camp([[unit(50, 'Bravo'), at(0, 0)]]);
    expect(handle({ ...said(s, body), kinds: ['sniper'], at: CENTER }, env(s)).draw[1]!.points).toEqual([destination(CENTER, 45, 70)]);
  });

  it('prisonnier : jamais laissé seul', () => {
    const s = camp([[unit(50, 'Alpha'), at(0, 0)], [unit(51, 'Bravo'), at(270, 200)]]);
    const h = handle(said(s, 'Un adverse a jeté son arme et lève les mains. On en fait quoi ?'), env(s));
    expect(h.must).toMatchObject([{ unit: { name: 'Alpha' }, ref: null }, { unit: { name: 'Bravo' }, ref: 'U1' }]);
    for (const t of [' laissez le sur place ', ' ne perdez pas de temps avec lui ']) expect(h.ban!.re.test(t), t).toBe(true);
    for (const t of [' laissez le assis ', ' ne le laissez pas seul ']) expect(h.ban!.re.test(t), t).toBe(false);
  });

  it('débordement : flèche de l\'ennemi, le menacé fait face, le guetteur guide, un autre prend de côté', () => {
    const s = camp([[unit(50, 'Charlie'), at(20, 260)], [unit(51, 'Alpha'), at(0, 0)], [unit(52, 'Bravo'), at(270, 150)]]);
    s.objects = [marker(1, destination(CENTER, 0, 200), { style: { ...marker(1, CENTER).style, affiliation: 'hostile' } })];
    const h = handle(said(s, 'Les hostiles se replient non pas vers la vallée, mais vers le flanc droit d\'Alpha. Alpha ne peut pas les voir. Au contact d\'Alpha dans moins de 2 minutes !'), env(s));
    expect(h.must.map((m) => m.unit.name)).toEqual(['Alpha', 'Charlie', 'Bravo']);
    expect(h.must[0]!.text).toMatch(/dans 2 min.*flanc droit/);
    expect(h.draw).toMatchObject([{ action: { shape: 'arrow', affiliation: 'hostile', label: 'Axe ennemi vers Alpha' } }]);
  });

  it('la carte est fausse : ancien lieu impraticable, nouveau lieu calculé, aucun véhicule inventé', () => {
    const s = camp([[unit(50, 'Echo'), at(0, 0)]]);
    s.objects = [];
    const c = said(s, 'Sur MapLink la clairière au point d\'extraction paraît dégagée, mais en réalité elle est inondée et traversée par des lignes électriques. Impossible d\'y faire poser un véhicule. On a un champ sec à 300 mètres au Nord-Ouest, mais moins abrité.');
    expect(c.report).toBeNull();
    const h = handle({ ...c, at: CENTER }, env(s));
    expect(h.draw.map((d) => ('label' in d.action ? d.action.label : ''))).toEqual(['Impraticable (vu sur place)', 'Extraction : nouveau lieu, à reconnaître']);
    expect(Math.round(distance(CENTER, h.must[0]!.at!))).toBe(300);
    expect(h.text).toContain('danger');
  });

  it('chef hors combat : celui qui parle commande ; un joueur sonné reste une urgence réelle', () => {
    const s = camp([[unit(50, 'Alpha'), at(0, 0)], [unit(51, 'Bravo'), at(270, 150)]]);
    const h = handle(said(s, 'Alpha-2 est touché, hors jeu. Je prends le lead ou j\'attends ?'), env(s));
    expect(h.must[0]!.text).toContain('Alpha-1 prend le commandement');
    expect(h.fallback).toContain('vous prenez le commandement');
    expect(isEmergency('il est sonné et ne répond plus de façon cohérente', DEFAULT_EMERGENCY_WORDS)).toBe(true);
    expect(isEmergency('la cloche sonne', DEFAULT_EMERGENCY_WORDS)).toBe(false);
  });
});

describe('demande de tracé', () => {
  it('reconnaît une zone ou un axe à dessiner', () => {
    for (const t of ['Tracez-nous une zone à tenir', 'Mettez sur la carte la zone à éviter', 'Trace les axes d\'attaque', 'Dessine une flèche vers le nord']) expect(asksDrawing(t), t).toBe(true);
    for (const t of ['On est dans la zone', 'Bravo tient le secteur nord', 'On demande un marqueur hostile sur la carte']) expect(asksDrawing(t), t).toBe(false);
  });
});

describe('appelé par le nom de son poste', () => {
  it('QG, commandement, PC : seulement quand on lui parle', () => {
    for (const t of ['QG, ici Delta-1. On a trouvé un hangar', 'Commandement, on fait quoi ?', 'QG de Bravo-1, on est en place', 'Commandement ici Alpha', 'Alpha-1 pour QG, on bouge', 'On fait quoi maintenant, QG ?', 'vautour on arrive', 'commandant j\'ai rien a faire', 'commandant pouvez vous nous donner la zone a fouiller']) expect(calls(t, 'Vautour'), t).toBe(true);
    for (const t of ['On est au QG', 'On s\'est posés au QG dans le hangar', 'Le commandement a dit non', 'Alpha-1 de Bravo-1, je suis en place']) expect(calls(t, 'Vautour'), t).toBe(false);
  });
});
