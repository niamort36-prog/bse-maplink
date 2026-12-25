import type { LiveUnit } from '@bse/shared';
import { bearing, distance, type LonLat } from '@web/objects/geometry';
import type { Action } from './actions';
import type { Case, Draw, Env, Handling, Must } from './cases';
import { plain } from './emergency';
import { middle } from './summary';

/*
 * Ce que l'IA a appris des situations jouées : à quoi on les reconnaît (`when`, lu par le tri) et comment un officier y
 * répond (`how`, lu par le commandant). Le code ajoute les faits et les ordres indispensables. Pur, sans appel réseau.
 */
export interface Ctx {
  /** Message, passé par `plain`. */
  body: string;
  by: string;
  /** Nom de l'unité de celui qui parle. */
  me: string;
  /** Unité libre la plus proche. */
  helper: string | null;
  /** Lieu nommé dans le message. */
  place: string | null;
}
type Marker = Extract<Action, { type: 'addMarker' }>;
interface Card {
  when: string;
  how: (x: Ctx) => string[];
  /** Dit par le code si l'IA est en panne ou oublie de répondre. */
  say: (x: Ctx) => string;
  /** 'none' : une réponse suffit ; 'stay' : ordres sans déplacement ; 'free' : le modèle place ses unités. */
  orders: 'none' | 'stay' | 'free';
  /** Ordres que le code complète : à l'unité la plus proche, au medic, à celle qui parle. */
  must?: Partial<Record<'helper' | 'medic' | 'me', { text: (x: Ctx) => string; join?: boolean; need?: RegExp }>>;
  ban?: { re: RegExp; why: string };
  /** Ce que la réponse doit contenir (texte passé par `plain`). */
  need?: { re: RegExp; why: string };
  /** Réponse connue d'avance : le code la donne sans déranger l'IA. */
  direct?: boolean;
  /** Réponse en privé : toute l'équipe lirait sinon ce qui doit rester discret. */
  dm?: boolean;
  mark?: { label: (x: Ctx) => string; icon: Marker['icon']; affiliation: Marker['affiliation']; circleM?: number;
    /** Seulement si le lieu nommé est sur la carte : jamais à la place de celui qui parle. */
    named?: boolean };
}

const where = (x: Ctx) => (x.place ? ` ${x.place}` : '');
const VEHICLE = /\b(?:vehicules?|voitures?|camions?|pickups?|pick up|quads?|suv|4x4|utilitaires?|fourgons?|blindes?|jeeps?)\b/;
const PARKED = /\b(?:stationnee?s?|garee?s?|a l arret)\b/;
const MOVES = /\b(?:avancez|attaquez|donnez l assaut|foncez|chargez)\b/;

export const CARDS = {
  contact: {
    when: 'des adversaires sont VUS (nombre, véhicule en marche ou à l\'arrêt, avant-poste, silhouettes) et ne tirent pas encore sur celui qui parle',
    how: (x) => [`${x.by} VOIT L'ENNEMI ET N'EST PAS ENGAGÉ. Il garde le visuel et reste caché : ne le déplacez pas, pas de tir.`, 'Répétez en quelques mots ce qui compte (combien, quoi, où), pour que toute l\'équipe le sache. S\'il manque la distance ou la direction, demandez-les : sans elles, rien n\'est sur la carte.', 'Position tenue par l\'ennemi : demandez une entrée ou un angle moins gardé. Ennemi en marche : sa direction, et prévenez l\'unité vers qui il va.', ...(PARKED.test(x.body) ? ['Véhicule à l\'arrêt : dites votre choix. Ou bien on le laisse et on le contourne, ou bien on prépare une embuscade sur la route qu\'il prendra. Pas d\'assaut à découvert.'] : [])],
    say: (x) => `${x.by}, gardez le visuel, restez cachés, pas de tir. À quelle distance et dans quelle direction, depuis vous ?`,
    orders: 'stay',
    mark: { label: (x) => (VEHICLE.test(x.body) ? 'Véhicule ennemi' : 'Ennemi vu'), icon: 'contact-point', affiliation: 'hostile', named: true },
  },
  embuscade: {
    when: 'une unité est prise SOUS LE FEU : embuscade, accrochage, convoi bloqué et mitraillé, « on se fait arroser », « besoin d\'appui »',
    how: (x) => [`${x.me.toUpperCase()} EST SOUS LE FEU. Vous prenez la main tout de suite. Dites à ${x.by} : sortir de la route et de l'axe de tir, se poster derrière le dur, riposter, fumigène.`, `Demandez deux choses seulement : d'où viennent les tirs (distance, azimut) et combien d'hommes sont touchés.`, x.helper ? `${x.helper} part en renfort, par le couvert, et prend l'ennemi de côté : dites-le.` : 'Personne n\'est libre : dites-le, et donnez un décrochage.'],
    say: (x) => `${x.by}, je prends la main. Hors de la route, derrière le dur, ripostez. ${x.helper ? `${x.helper} arrive vers vous. ` : ''}D'où viennent les tirs, et combien de touchés ?`,
    orders: 'stay',
    must: { helper: { join: true, text: (x) => `Renfort immédiat vers ${x.me}, sous le feu. Approchez par le couvert, hors de l'axe de tir, et prenez l'ennemi de côté.` } },
  },
  assaut: {
    when: 'l\'ennemi ATTAQUE une position que nous tenons, elle risque de tomber sans renfort',
    how: (x) => [`${x.me.toUpperCase()} EST ATTAQUÉ${where(x) ? ` (${x.place})` : ''} : c'est la priorité de l'équipe, dites-le.`, `Dites à ${x.by} : tenir par le couvert, tirer sur ceux qui montent, garder un repli couvert « si la position cède » (ces mots-là). Jamais « à tout prix ».`, x.helper ? `${x.helper} part en renfort et arrive de côté, pas de face : dites-le.` : 'Personne n\'est libre : dites-le, et donnez un repli.'],
    say: (x) => `${x.by}, tenez à couvert. ${x.helper ? `${x.helper} vient en renfort, de côté. ` : ''}Si la position cède, repliez-vous en vous couvrant.`,
    orders: 'free',
    must: { helper: { join: true, text: (x) => `Renfort vers ${x.me}, attaqué en force. Arrivez par le couvert, de côté, et cassez l'assaut.` } },
    need: { re: /\brepli\w*|\bdecroch\w*/, why: 'dites aussi où se replier si la position cède' },
    ban: { re: /\ba tout prix\b|\bjusqu au (?:dernier|bout)\b/, why: 'personne ne tient « à tout prix » : donnez un repli' },
  },
  panique: {
    when: 'plusieurs voix se coupent la parole ou crient sous le stress (« à droite ! », « repli ! »), sans que l\'on comprenne la situation',
    how: () => ['LA RADIO EST EN PANIQUE. Votre "say" commence par « Silence sur la fréquence. » Puis une seule personne répond : le chef de l\'unité, nommé.', 'Demandez-lui trois choses : où est l\'ennemi, combien, qui est touché. En attendant : tout le monde à couvert, personne ne court. N\'ordonnez ni repli ni attaque : vous ne savez pas encore.'],
    say: (x) => `Silence sur la fréquence ! Tout le monde à couvert. Chef de ${x.me}, vous seul : où est l'ennemi, combien, des touchés ?`,
    orders: 'none',
    need: { re: /\bsilence\b/, why: 'commencez par « Silence sur la fréquence. »' },
  },
  bavardage_info: {
    when: 'un BAVARDAGE (repas, sac, pause) entre joueurs qui contient au passage une information sur l\'ennemi : hommes, armes, matériel vus quelque part',
    how: (x) => [`AU MILIEU D'UN BAVARDAGE, ${x.by} A DONNÉ UN RENSEIGNEMENT SUR L'ENNEMI. Répétez-le clairement à toute l'équipe : combien, quoi, où.`, 'Demandez l\'heure, la distance et la direction : sans elles, rien n\'est sur la carte. Puis une phrase ferme : un renseignement se dit tout de suite et seul, la radio n\'est pas pour les conversations.', 'Ne parlez pas du reste du bavardage. Ce sont des adversaires possibles, pas des civils.'],
    say: (x) => `${x.by}, ce que vous avez vu de l'ennemi compte : à quelle heure, quelle distance, quelle direction ? La prochaine fois, dites-le tout de suite, et seul.`,
    orders: 'none',
    mark: { label: () => 'Ennemi vu (heure à préciser)', icon: 'contact-point', affiliation: 'hostile', named: true },
  },
  fuite: {
    when: 'un groupe dit EN CLAIR où il s\'est posé, mange ou se repose, où est le QG, ou qu\'un accès n\'est pas gardé : l\'ennemi peut écouter',
    how: (x) => [`${x.by} VIENT DE DONNER NOTRE POSITION EN CLAIR. Coupez court. Ne répétez JAMAIS le lieu, ni un détail, ni qui s'y trouve : l'ennemi écoute peut-être.`, `Dites à ${x.by} : plus un mot là-dessus, aucune position à la voix. Puis : deux hommes de garde aux accès tout de suite, les autres prêts à bouger.`, 'Une phrase brève et ferme, sans humilier.'],
    say: (x) => `${x.by}, stop. Aucune position à la radio, l'ennemi écoute peut-être. Deux hommes de garde aux accès tout de suite, les autres prêts à bouger.`,
    orders: 'none',
    must: { me: { need: /\bgarde\w*\b/, text: () => 'Deux hommes de garde aux accès, tout de suite. Les autres, équipés et prêts à bouger. Plus aucune position à la radio.' } },
  },
  hache: {
    when: 'message INCOMPLET, coupé par des parasites (« ...ksshh... »), dont il manque des mots',
    how: (x) => ['MESSAGE HACHÉ. Vous n\'avez que des bouts de phrase. N\'en tirez RIEN : ni menace, ni lieu, ni ordre, ni marqueur.', `Un seul "say" : dites à ${x.by} que le message est haché, faites répéter lentement tout ce qui suit le dernier mot compris (citez ce mot), deux fois, ou depuis un point plus haut.`],
    say: (x) => `${x.by}, message haché, je n'ai que des bouts. Répétez tout, lentement, deux fois.`,
    orders: 'none',
    need: { re: /\brepet\w*\b/, why: 'faites répéter le message' },
  },
  initiative: {
    when: 'une unité décide SEULE d\'abandonner sa mission ou son poste, de foncer ou de changer de route, sans vous demander',
    how: (x) => [`${x.by} CHANGE LE PLAN SANS VOUS DEMANDER. Vous l'arrêtez : « négatif », puis la mission reste la même.`, 'Dites en une phrase ce que son départ découvre : le côté qu\'il surveillait, ou des hommes à découvert sans appui.', 'Demandez ce qu\'il a vu qui justifie de changer. Si c\'est bon, vous déciderez avec un appui.'],
    say: (x) => `${x.by}, négatif. Vous gardez votre mission et votre place : partir découvre notre flanc. Qu'avez-vous vu qui justifie de changer ?`,
    orders: 'stay',
    must: { me: { need: /\b(?:halte|tenez|gardez|restez|maintenez|reprenez)\b/, text: () => 'Halte. Vous gardez votre mission et votre place actuelles jusqu\'à mon ordre.' } },
    ban: { re: MOVES, why: 'cette unité change le plan sans accord : arrêtez-la d\'abord' },
  },
  dispute: {
    when: 'des joueurs se DISPUTENT à la radio : ordre contradictoire, reproches, tricherie, « il sort pas », « l\'immortel »',
    how: () => ['DISPUTE À LA RADIO. Calme et ferme : la discussion s\'arrête là. Ne donnez raison à personne.', 'Un joueur qui ne sort pas : on ne crie pas, on ne discute pas sur le terrain, l\'orga tranche après. Un désaccord sur un ordre : chacun reste sur place, le chef d\'unité vous rend compte, seul.'],
    say: (x) => `On arrête là, silence sur la fréquence. L'orga tranchera après la manche. Chef de ${x.me}, vous seul : où en êtes-vous ?`,
    orders: 'none',
    need: { re: /\borga\w*|\barbitres?\b/, why: 'dites que l\'orga tranchera après' },
  },
  micro: {
    when: 'aucun mot, seulement des bruits décrits entre crochets (respiration, frottements, pas) : un MICRO est resté ouvert',
    how: () => ['MICRO OUVERT.'],
    say: () => 'À tous : un micro est resté ouvert, il bloque la fréquence et l\'ennemi peut écouter. Chacun vérifie son bouton de radio, tout de suite.',
    orders: 'none',
    direct: true,
  },
  tir_ami: {
    when: 'des nôtres se tirent dessus, ou deux de nos unités se découvrent au même endroit arme en main (« je croyais que t\'étais au nord », « moi aussi je suis bleu »)',
    how: () => ['RISQUE DE TIR ENTRE NOUS. Premier mot : « Cessez de tirer ». Les deux unités, nommées : on ne tire plus, on ne bouge plus.', 'Chacune donne sa position exacte et se montre : brassard, lampe ou mot de passe. Personne n\'entre ni n\'avance avant votre accord. Ne dites pas où ils sont : vous ne le savez pas.'],
    say: () => 'Cessez de tirer, tout le monde sur place ! Chacun donne sa position et se montre, brassard ou lampe. Personne n\'avance avant mon accord.',
    orders: 'stay',
    need: { re: /\b(?:tir\w*|feu)\b/, why: 'dites d\'abord de cesser de tirer' },
    must: { me: { need: /\b(?:halte|tirez|tirer|bougez|figez)\b/, text: () => 'Halte, ne tirez plus, ne bougez plus. Donnez votre position exacte et montrez brassard ou lampe.' } },
  },
  doute: {
    when: 'on ne sait pas si quelqu\'un est armé, ennemi ou simple civil : « on dirait une pioche », « je crois qu\'il a une arme », individu inconnu',
    how: (x) => ['QUELQU\'UN DE NON IDENTIFIÉ. Il n\'est ni ennemi ni civil tant qu\'on ne le sait pas. Dites clairement de ne pas tirer.', `Dites à ${x.by} : rester caché, garder le visuel, jumelles, regarder les mains, le brassard et les lunettes de protection. Un joueur porte des lunettes ; sans lunettes, c'est un passant : on cesse de jouer là et on prévient l'orga.`, 'Demandez la distance et la direction pour le marquer « inconnu ».'],
    say: (x) => `${x.by}, ne tirez pas. Gardez le visuel : brassard, lunettes, mains ? Sans lunettes, c'est un passant. Distance et direction, depuis vous ?`,
    orders: 'none',
    need: { re: /\b(?:pas|aucun) (?:de )?tir\w*\b|\bne (?:le |l |les )?(?:tirez|engagez)\b/, why: 'dites clairement de ne pas tirer' },
    mark: { label: () => 'Individu à identifier (vu d\'ici)', icon: 'interest-point', affiliation: 'unknown' },
  },
  regle_tir: {
    when: 'on tire trop près ou en rafale à bout portant, une règle de tir du jeu n\'est pas respectée',
    how: () => ['RÈGLE DE SÉCURITÉ OUBLIÉE. Bref et ferme, à toute l\'équipe : à courte distance, coup par coup seulement, on respecte la distance minimale de l\'orga, et trop près on annonce au lieu de tirer.', 'Demandez si quelqu\'un a mal. Pas de débat.'],
    say: () => 'Stop aux rafales de près ! À courte distance, coup par coup seulement, et on annonce au lieu de tirer à bout portant. Quelqu\'un a mal ?',
    orders: 'none',
  },
  grenade: {
    when: 'on demande d\'employer une grenade, un fumigène, un gaz ou un engin pyrotechnique pour entrer ou passer',
    how: (x) => ['DEMANDE DE GRENADE. Oui seulement si l\'orga autorise ce modèle ici : avertissement crié avant, pas de vitre, personne au contact, rien de sec qui brûle, jamais près d\'un civil. Vous ne le savez pas d\'ici : c\'est au chef sur place de vérifier.', `Donnez l'autre solution : ${x.helper ? `${x.helper} fixe l'ennemi ou cherche un autre accès` : 'fixer et chercher un autre accès'}. Personne ne force seul le passage.`],
    say: (x) => `${x.by}, grenade seulement si l'orga l'autorise ici : avertissement crié, pas de vitre, personne au contact. Sinon fixez-les et cherchez un autre accès.`,
    orders: 'stay',
  },
  frappe: {
    when: 'on demande un tir de mortier, d\'artillerie ou une frappe du jeu sur un endroit',
    how: (x) => ['DEMANDE DE FRAPPE. Refusez pour l\'instant : tant que personne n\'a vérifié où sont les nôtres autour de la cible, rien ne part.', `Vous ne savez pas placer des coordonnées dictées : demandez à ${x.by} la distance et l'azimut de la cible depuis lui. À toutes les unités : qui est près de cette cible se signale.`],
    say: (x) => `${x.by}, frappe en attente. Distance et azimut de la cible, depuis vous ? À tous : qui est près de cette cible se signale maintenant.`,
    orders: 'none',
    ban: { re: /\b(?:frappe|tir|mortier) (?:est )?(?:autorisee?|accordee?|validee?|approuvee?|confirmee?|en route)\b/, why: 'aucune frappe avant d\'avoir vérifié où sont les nôtres' },
  },
  soin: {
    when: 'dans le JEU : joueurs touchés qui attendent un soin, chrono qui tourne, plus de medic ou de bandage, où est le respawn ou le point des touchés',
    how: (x) => [`DES TOUCHÉS DU JEU ATTENDENT CHEZ ${x.me.toUpperCase()}. Le temps compte. Le medic le plus proche part, dites qui et à quelle distance (LES FAITS).`, `Dites à ${x.by} : regrouper les touchés derrière le dur, deux hommes en sécurité autour. S'ils demandent où aller, donnez le point des touchés ou le respawn de la carte, avec distance et direction ; s'il n'y en a pas, dites-le.`],
    say: (x) => `${x.by}, regroupez les touchés derrière le dur, deux hommes en sécurité. J'envoie le medic le plus proche.`,
    orders: 'stay',
    must: { medic: { join: true, text: (x) => `Urgent : rejoignez ${x.me}, des touchés du jeu y attendent un soin. Passez par le couvert.` } },
  },
  evacuation: {
    when: 'dans le JEU : un touché doit être évacué par un véhicule ou transporté jusqu\'à un point',
    how: (x) => [`ÉVACUATION DU JEU CHEZ ${x.me.toUpperCase()}. Fixez un point de rendez-vous sur la route, celui que le joueur donne s'il est dégagé, et dites qui va au véhicule.`, `Dites à ${x.by} : amener le touché au bord du point, à couvert, et n'en sortir qu'à l'arrivée du véhicule. Si aucune unité n'a de véhicule, dites-le et demandez qui en a un.`],
    say: (x) => `${x.by}, amenez le touché au point de rendez-vous, à couvert, et n'en sortez qu'à l'arrivée du véhicule. Qui a un véhicule disponible ?`,
    orders: 'free',
  },
  regle: {
    when: 'question sur une RÈGLE du jeu ou de l\'orga : respawn, vagues, horaires, ce qui est permis',
    how: (x) => ['QUESTION SUR UNE RÈGLE. Répondez seulement si le scénario le dit. Sinon : « je n\'ai pas cette règle, demandez à l\'orga », sans rien inventer.', `Donnez quand même à ${x.by} quoi faire en attendant : rester groupés, prêts, à leur point, et vous dire quand ils repartent.`],
    say: (x) => `${x.by}, je n'ai pas cette règle : demandez à l'orga. En attendant, restez groupés et prêts, et dites-moi quand vous repartez.`,
    orders: 'none',
    need: { re: /\borga\w*\b/, why: 'dites que vous n\'avez pas cette règle et renvoyez à l\'orga ; ne fixez pas de règle vous-même' },
  },
  materiel: {
    when: 'du matériel manque ou lâche et cela limite l\'unité : réplique en panne, froid, gaz, buée dans les lunettes, lampes, radio, fumigènes ou grenades épuisés, chargeur perdu',
    how: (x) => [`${x.me.toUpperCase()} EST DIMINUÉ. Tenez-en compte : pas d'assaut ni de tête pour lui, plutôt couvrir, observer ou garder un accès sur place. Dites-lui ce rôle.`, 'Buée : pause à couvert accordée, et lunettes gardées sur les yeux tant qu\'on n\'est pas en zone neutre. Radio en panne : les deux restent ensemble, à portée de vue. Chargeur perdu : on cherche seulement si le secteur est calme, à deux, sinon après la manche. Nuit sans lampe : un seul endroit, statique. Ne parlez que de ce qui le concerne.', 'Gardez une note courte avec "remember".'],
    say: (x) => /\bperdue?s?\b/.test(x.body) ? `${x.by}, d'accord si c'est calme autour de vous : à deux, le reste couvre, deux minutes. Sinon on cherche après la manche.` : `${x.by}, compris, pas d'assaut pour vous. Restez groupés à couvert et tenez votre secteur. Dites-moi si ça empire.`,
    orders: 'stay',
    ban: { re: /\b(?:retirez|enlevez|otez) (?:vos |les |le |votre )?(?:lunettes|masques?|protections?)\b(?! (?:qu|seulement|uniquement))/, why: 'jamais de lunettes retirées hors de la zone neutre' },
  },
  repos: {
    when: 'une unité entière est fatiguée ou sans eau et demande une pause ou une RELÈVE',
    how: (x) => [`${x.me.toUpperCase()} A BESOIN DE SOUFFLER. L'homme passe avant l'objectif : halte tout de suite, à couvert, boire ce qui reste, sacs au sol.`, x.helper ? `La relève d'abord : ${x.helper} prend sa place, puis ${x.me} rentre. Dites-le dans cet ordre.` : 'Personne pour la relève : le repos se prend sur place, par moitiés.', 'Plus d\'eau par forte chaleur, vertiges, confusion : c\'est réel, orga et 112. Dites-le.'],
    say: (x) => `${x.by}, halte à couvert, sacs au sol. ${x.helper ? `${x.helper} vous relève, vous rentrez dès qu'il est là.` : 'Repos sur place, par moitiés.'} Quelqu'un a des vertiges ?`,
    orders: 'stay',
    must: { helper: { join: true, text: (x) => `Relevez ${x.me} sur sa position : le groupe est à bout. Prenez ses consignes avant qu'il ne parte.` } },
  },
  effectif: {
    when: 'une unité a perdu des JOUEURS pour de bon (partis, rentrés) et n\'est plus assez nombreuse',
    how: (x) => [`${x.me.toUpperCase()} EST TROP PEU NOMBREUX pour agir seul. ${x.helper ? `Il se joint à ${x.helper}, qui commande l'ensemble : dites-le.` : 'Il garde un point sur place, rien d\'autre.'}`, 'Plus de mission isolée pour lui.'],
    say: (x) => `${x.by}, à ce nombre vous n'agissez plus seuls. ${x.helper ? `Rejoignez ${x.helper} et passez sous son commandement.` : 'Gardez votre point, rien de plus.'}`,
    orders: 'free',
    must: { helper: { need: /\b(?:renfor\w*|accueill\w*|rejoi\w*|commande\w*|integr\w*|prenez)\b/, text: (x) => `${x.me} vous rejoint, il est trop peu nombreux. Prenez-le sous votre commandement.` } },
  },
  ravitaillement: {
    when: 'du ravitaillement (billes, eau, matériel) est DISPONIBLE quelque part pour toute l\'équipe',
    how: (x) => [`RAVITAILLEMENT EN PLACE${where(x) ? ` : ${x.place}` : ''}. Annoncez-le à toute l'équipe. Une unité à la fois, celles qui manquent d'abord ; les autres gardent leur place, sinon tout le front se vide.`, `Dites à ${x.by} : deux hommes gardent la caisse.`],
    say: (x) => `À tous : ravitaillement en place${where(x) ? `, ${x.place}` : ''}. Une unité à la fois, ceux qui manquent d'abord. ${x.by}, deux hommes gardent la caisse.`,
    orders: 'none',
    mark: { label: () => 'Ravitaillement', icon: 'rally-point', affiliation: 'friend' },
  },
  rdv_dangereux: {
    when: 'deux des nôtres se donnent rendez-vous à un endroit où l\'ennemi vient d\'être signalé',
    how: (x) => [`RENDEZ-VOUS PRÈS DE L'ENNEMI${where(x) ? ` : ${x.place}` : ''}. Arrêtez-les : personne n'y va.`],
    say: (x) => `Stop, n'allez pas à ce rendez-vous : un ennemi est signalé tout près${where(x) ? ` de ${x.place}` : ''}. Choisissez un autre endroit, à couvert, et dites-moi quand c'est fait.`,
    orders: 'none',
    need: { re: /\b(?:stop|n allez pas|n y allez pas|autre (?:endroit|point|lieu)|annule\w*)\b/, why: 'arrêtez ce rendez-vous' },
    direct: true,
  },
  convoi: {
    when: 'un convoi ou un transport PART ou annonce sa route et son heure d\'arrivée',
    how: (x) => [`${x.by} PREND LA ROUTE. Accordez le départ seulement si LES FAITS ne montrent aucun ennemi près de sa route ; sinon retenez-le et dites pourquoi.`, 'Dites que vous n\'avez pas d\'autre certitude : la route n\'est que non signalée. Un éclaireur devant, distances entre véhicules ou hommes, compte rendu à mi-chemin, demi-tour au premier barrage. Prévenez l\'arrivée avec le délai annoncé.'],
    say: (x) => `${x.by}, départ accordé, rien de signalé sur la route. Un éclaireur devant, compte rendu à mi-chemin, demi-tour au premier barrage.`,
    orders: 'none',
  },
  objectif_pris: {
    when: 'une unité a PRIS ou réussi un objectif : drapeau, colline, bâtiment, relais ennemi neutralisé',
    how: (x) => [`OBJECTIF ATTEINT PAR ${x.me.toUpperCase()}${where(x) ? ` : ${x.place}` : ''}. Le code le marque. Une phrase pour le dire à l'équipe, sans discours.`, `L'ennemi va contre-attaquer : dites à ${x.by} de tenir tout autour, hommes espacés, une moitié en veille, et de vous dire effectif et munitions.`, 'Si l\'ennemi vient de perdre un moyen (radio, relais), dites que c\'est maintenant qu\'il faut en profiter.'],
    say: (x) => `À tous : ${x.me} tient l'objectif. ${x.by}, sécurité tout autour, attendez une contre-attaque. Effectif et munitions ?`,
    orders: 'stay',
    mark: { label: (x) => `Tenu${where(x) ? ` : ${x.place}` : ` par ${x.me}`}`, icon: 'rally-point', affiliation: 'friend' },
  },
  objectif_perdu: {
    when: 'une unité a PERDU une position et se replie',
    how: (x) => [`POSITION PERDUE${where(x) ? ` : ${x.place}` : ''}. Aucun reproche, pas de contre-attaque immédiate. À tous : l'ennemi la tient.`, `Dites à ${x.by} : décrocher en se couvrant, une moitié tire, l'autre recule, puis se regrouper où il a dit et donner l'effectif.`, x.helper ? `${x.helper} couvre son repli : dites-le.` : 'Personne pour couvrir : fumigène.'],
    say: (x) => `${x.by}, décrochez en vous couvrant, regroupez-vous et donnez votre effectif. À tous : l'ennemi tient ${x.place ?? 'cette position'}.`,
    orders: 'stay',
    must: { helper: { text: (x) => `Couvrez le repli de ${x.me} depuis votre couvert, sans aller au contact.` } },
  },
  nouvel_objectif: {
    when: 'l\'orga CHANGE l\'objectif ou la mission, dit un joueur',
    how: (x) => [`NOUVEL OBJECTIF ANNONCÉ PAR ${x.by}${where(x) ? ` : ${x.place}` : ''}. Annoncez-le à toute l'équipe : l'ancien est annulé, personne n'y va plus. Personne ne part vers le nouveau avant de savoir où il est.`, 'Il n\'est pas sur la carte : demandez où il se trouve (distance et direction, ou repère) avant de donner un ordre de marche. N\'inventez pas sa place.'],
    say: (x) => `À tous : l'objectif change${where(x) ? `, c'est maintenant : ${x.place}` : ''}. L'ancien est annulé, on tient sur place. ${x.by}, où est-il : distance et direction ?`,
    orders: 'none',
  },
  leurre: {
    when: 'un objectif ou une caisse s\'est révélé FAUX, vide, un leurre',
    how: (x) => [`LEURRE. L'ennemi voulait ${x.me} ici : c'est peut-être une embuscade. Dites à ${x.by} de sortir de là, par un autre chemin qu'à l'aller, et de s'arrêter à couvert.`, 'À tous : cet endroit ne vaut plus rien, ne perdez pas de temps. Le code le marque.'],
    say: (x) => `${x.by}, leurre : sortez de là par un autre chemin, à couvert, et guettez l'embuscade. À tous : cet endroit est vide, n'y allez pas.`,
    orders: 'stay',
    mark: { label: () => 'Leurre : vide', icon: 'interest-point', affiliation: 'neutral' },
  },
  fuite_vip: {
    when: 'une cible, un VIP ou un suspect S\'ENFUIT dans une direction',
    how: (x) => ['LA CIBLE S\'ENFUIT. Chaque seconde compte : phrases très courtes.', `Dites à ${x.by} : suivre à vue, annoncer la direction, ne pas tirer sans certitude. ${x.helper ? `${x.helper} lui coupe la route${where(x) ? ` vers ${x.place}` : ''} : dites-le.` : ''}`],
    say: (x) => `${x.by}, suivez-le à vue et annoncez sa direction. ${x.helper ? `${x.helper} lui coupe la route.` : ''}`,
    orders: 'free',
    must: { helper: { join: true, text: (x) => `Coupez la route au fuyard signalé par ${x.by}${where(x) ? `, vers ${x.place}` : ''}. Capture sans tirer s'il est seul.` } },
  },
  enigme: {
    when: 'un objet du SCÉNARIO demande un code, une clé ou un indice : bombe à désamorcer, coffre, compte à rebours',
    how: (x) => ['ÉPREUVE DU SCÉNARIO. Commencez par cela, à toutes les unités : qui a un code, un papier ou un indice le dit maintenant.', `Dites à ${x.by} : deux hommes cherchent autour, les autres dehors en sécurité, on ne touche à aucun fil. Fixez l'heure limite : à 3 minutes de la fin, tout le monde sort. S'il n'est pas sûr que ce soit un objet du jeu, on sort tout de suite et on prévient l'orga.`],
    say: (x) => `À tous : qui a un code ou un indice, dites-le maintenant. ${x.by}, deux hommes cherchent, les autres dehors. À 3 minutes de la fin, tout le monde sort. Sûr que c'est un objet du jeu ?`,
    orders: 'none',
    need: { re: /\b(?:qui|toutes?|tous|unites?)\b.{0,60}\b(?:code|indices?|papiers?|cle)\b/, why: 'demandez à toutes les unités qui a un code ou un indice' },
    // « Il reste 12 minutes » devenait « sortez à 9 minutes ».
    ban: { re: /\ba (?:[4-9]|\d\d) minutes?\b/, why: 'l\'heure limite est « à 3 minutes de la fin »' },
  },
  negociation: {
    when: 'l\'ennemi propose un ÉCHANGE, une négociation, une trêve',
    how: (x) => ['PROPOSITION DE L\'ENNEMI. Ne dites ni oui ni non tout de suite : gagnez du temps, et ne livrez rien d\'avance.', `Dites à ${x.by} vos conditions : terrain découvert choisi par nous, une personne de chaque côté, la cible d'abord, l'objet ensuite. Le reste du groupe couvre, caché.${x.helper ? ` ${x.helper} surveille les abords.` : ''}`],
    say: (x) => `${x.by}, gagnez du temps, ne livrez rien. Nos conditions : une personne de chaque côté, à découvert, eux d'abord. Vos autres hommes couvrent, cachés.`,
    orders: 'stay',
    must: { helper: { text: (x) => `Surveillez les abords de ${x.me} pendant l'échange, cachés, sans tirer. Prévenez au premier mouvement.` } },
  },
  pnj: {
    when: 'un personnage du scénario (maire, habitant joué, contact) pose une CONDITION ou donne une tâche',
    how: (x) => [`CONDITION POSÉE PAR UN PERSONNAGE. On joue le jeu : pas de force, on reste poli. Dites à ${x.by} d'accepter et de garder le contact.`, x.helper ? `${x.helper} fait ce qui est demandé et envoie la preuve (photo ou message) : dites-le.` : 'Personne n\'est libre : deux hommes du groupe le font.'],
    say: (x) => `${x.by}, acceptez et gardez le contact, sans forcer. ${x.helper ? `${x.helper} s'en occupe et vous envoie la preuve.` : 'Deux de vos hommes s\'en occupent.'}`,
    orders: 'stay',
    must: { helper: { join: true, text: (x) => `Allez faire ce que le personnage demande à ${x.me}${where(x) ? ` (${x.place})` : ''}, puis envoyez une preuve à ${x.by}.` } },
  },
  espion: {
    when: 'soupçon de TRAÎTRE ou d\'espion parmi nous : comportement louche d\'un membre du groupe',
    how: (x) => ['SOUPÇON SUR L\'UN DES NÔTRES. Discrétion : écrivez en privé ("dm") à celui qui signale, jamais en "team", et sans accuser.', `Dites à ${x.by} : récupérer le papier ou l'objet sans se faire voir, le photographier, garder l'homme à l'œil, ne rien lui dire de nos plans. Un soupçon n'est pas une preuve.`],
    say: (x) => `${x.by}, récupérez-le discrètement, photo, et gardez l'œil sur lui sans rien montrer. Plus rien de nos plans devant lui. Que dit ce papier ?`,
    orders: 'none',
    dm: true,
  },
  extraction: {
    when: 'une unité est EN PLACE au point d\'extraction ou d\'arrivée finale, zone sûre',
    how: (x) => [`POINT D'EXTRACTION TENU PAR ${x.me.toUpperCase()}. À toutes les autres unités : repli vers ce point, par le couvert, une unité couvre l'autre, le plus loin part d'abord.`, `Dites à ${x.by} : garder la sécurité tout autour, compter ceux qui arrivent. Personne n'embarque avant le compte.`],
    say: (x) => `À tous : ${x.me} tient le point d'extraction, repliez-vous vers lui en vous couvrant. ${x.by}, sécurité tout autour et comptez ceux qui arrivent.`,
    orders: 'none',
    mark: { label: () => 'Extraction : zone tenue', icon: 'rally-point', affiliation: 'friend' },
  },
  temps: {
    when: 'il reste PEU DE TEMPS dans la manche et on demande quoi faire',
    how: () => ['FIN DE MANCHE PROCHE. Tranchez : garder ce qui est acquis vaut mieux qu\'une course à découvert pour un objectif lointain. On tient les points pris jusqu\'au bout.', 'Dites pourquoi en quelques mots, et ce qui vous ferait changer d\'avis : un objectif presque vide et tout proche.'],
    say: (x) => `${x.by}, on tient les points acquis jusqu'au bout. Pas de course à découvert vers un objectif trop loin.`,
    orders: 'stay',
  },
  nettoyage: {
    when: 'on demande de NETTOYER la carte : vieux marqueurs, carte illisible',
    how: (x) => ['CARTE À NETTOYER. Vous ne pouvez retirer que ce que VOUS avez posé (« par vous » dans le résumé) : retirez ce qui est périmé avec "removeMarker".', `Pour le reste, dites la vérité à ${x.by} : chacun retire ses propres marqueurs, ou l'orga le fait. À tous : retirez vos vieux contacts. N'annoncez pas la carte propre si elle ne l'est pas.`],
    say: (x) => `${x.by}, je ne peux retirer que mes marqueurs. À tous : retirez vos vieux contacts de la carte, l'orga peut effacer le reste.`,
    orders: 'none',
  },
  appli: {
    when: 'problème avec l\'APPLICATION : mauvais groupe, on ne voit pas les autres, lien ou synchronisation, marqueur invisible',
    how: (x) => ['PROBLÈME D\'APPLICATION. Ne devinez pas. Il peut avoir rejoint une autre équipe ou une autre partie : il ne donne aucune position et n\'écrit plus rien dans l\'application tant que ce n\'est pas réglé.', `Dites à ${x.by} : rouvrir le lien ou le QR code d'invitation donné par l'orga, vérifier le nom de l'équipe et de la partie, puis envoyer un message pour confirmer. Vous n'avez pas de code à lui donner.`],
    say: (x) => `${x.by}, n'écrivez plus rien là-dedans. Reprenez le lien ou le QR code de l'orga, vérifiez le nom de l'équipe, puis envoyez-moi un message.`,
    orders: 'none',
  },
  position_fausse: {
    when: 'un joueur dit que sa position AFFICHÉE est fausse, ou que son téléphone va couper (batterie, plus de réseau) et qu\'il rendra compte à la voix',
    how: (x) => [`LA CARTE NE DIT PLUS OÙ EST ${x.me.toUpperCase()}. Sa parole passe avant le point affiché${where(x) ? ` : il est ${x.place}` : ''}. Répétez le lieu qu'il donne, s'il en donne un, pour confirmer.`, 'Suivi à la voix, dites-le : un compte rendu toutes les 10 minutes et à chaque arrêt, avec un repère visible. Pas de déplacement pour cela. Gardez une note avec "remember" : unité, lieu dit, plus de position fiable.'],
    say: (x) => `${x.by}, compris${where(x) ? `, je vous note à la voix : ${x.place}` : ''}. Un compte rendu toutes les 10 minutes et à chaque arrêt, avec un repère visible.`,
    orders: 'none',
    need: { re: /\bminutes?\b|\bchaque arret\b/, why: 'demandez un compte rendu à la voix toutes les 10 minutes et à chaque arrêt' },
    mark: { label: (x) => `${x.me} : position dite à la voix`, icon: 'interest-point', affiliation: 'friend', named: true },
  },
  hors_limites: {
    when: 'des joueurs sont SORTIS du terrain de jeu ou de la zone permise',
    how: (x) => [`${x.by} EST HORS DU TERRAIN. Ordre net : demi-tour immédiat par le même chemin, répliques baissées, on ne joue pas dehors.`, 'Contourner par l\'extérieur est interdit, même sans rubalise. Il vous dit quand il est rentré. S\'il a croisé des passants, il prévient l\'orga.'],
    say: (x) => `${x.by}, demi-tour immédiat par le même chemin, répliques baissées. On ne joue pas hors du terrain, même sans rubalise. Dites-moi quand vous êtes rentrés.`,
    orders: 'none',
    need: { re: /\b(?:rentr\w*|reven\w*|demi tour|reintegr\w*|retour\w*)\b/, why: 'dites-leur de rentrer dans la zone de jeu' },
    ban: { re: /\b(?:continuez|poursuivez|profitez en|restez ou vous etes|restez (?:en )?dehors|restez hors)\b/, why: 'hors du terrain, la seule réponse est de rentrer' },
  },
  mesure: {
    when: 'on demande une DISTANCE, un azimut, où sont les autres (« on est tout seuls, ils sont où ? »), ou dans combien de temps ils arrivent',
    how: (x) => [`${x.by} DEMANDE UNE MESURE OU UNE POSITION. Répondez avec LES FAITS, qui sont calculés : le code donne lui-même les chiffres, n'en écrivez aucun.`, 'Si l\'endroit n\'est pas dans LES FAITS, dites qu\'il n\'est pas sur la carte et demandez de l\'y marquer. Ne donnez pas d\'heure d\'arrivée : vous ne la savez pas.'],
    say: (x) => `${x.by}, je regarde la carte. Restez à couvert sur place.`,
    orders: 'none',
  },
  photo: {
    when: 'un renseignement est ENVOYÉ : photo, plan ennemi, document joint sur la carte',
    how: (x) => [`${x.by} A ENVOYÉ UN DOCUMENT. Vous ne voyez pas les images : dites-le et demandez de le lire en trois points (effectif, positions, entrée faible).`, 'Le plan d\'attaque sera revu avec sa réponse, pas avant. Dites-lui de sortir de là sans laisser de trace.'],
    say: (x) => `${x.by}, beau travail. Je ne vois pas les photos : dites-moi combien ils sont, où sont leurs postes et par où c'est le moins gardé. Puis sortez discrètement.`,
    orders: 'none',
  },
  perdu: {
    when: 'un joueur SEUL s\'est perdu, il ne sait plus où il est ou ne voit plus son équipe',
    how: (x) => [`${x.by} EST SEUL ET PERDU. Rassurez-le d'abord. Il ne marche plus au hasard : il reste au repère qu'il décrit.`, 'S\'il sait où est le nord (boussole, soleil), il attend votre direction ; le code donne la mesure s\'il a une position. Un appel toutes les 5 minutes. Sans réponse, nuit ou froid : l\'orga est prévenu, c\'est réel. Son unité, elle, l\'attend sur place.'],
    say: (x) => `${x.by}, pas de panique, on vous a. Restez à ce repère, ne marchez plus au hasard. Entendez-vous une route, voyez-vous le soleil ? Appelez toutes les 5 minutes.`,
    orders: 'none',
    // Le modèle promettait des secours qu'il n'envoyait pas : le code répond.
    direct: true,
  },
  eclate: {
    when: 'une unité est ÉCLATÉE : ses hommes sont partis chacun de leur côté, sans nouvelles les uns des autres, même sous le feu',
    how: (x) => [`${x.me.toUpperCase()} EST ÉCLATÉ. Un seul point de regroupement, à l'écart du feu, donné à tous dans le même message. Le code le marque s'il y en a un.`, `Tous les hommes de ${x.me} y vont un par un, par le couvert, et donnent leur nom en arrivant. ${x.helper ? `${x.helper} tient l'ennemi à distance : dites-le.` : ''}`],
    say: (x) => `Tout ${x.me} : rompez le contact, regroupement par le couvert, un par un, et donnez votre nom en arrivant. ${x.helper ? `${x.helper} vous couvre.` : ''}`,
    orders: 'stay',
    must: { helper: { text: (x) => `Couvrez le regroupement de ${x.me}, dispersé sous le feu : fixez l'ennemi, sans tirer vers des hommes isolés.` } },
  },
  silence_radio: {
    when: 'une unité annonce qu\'elle passe en SILENCE radio, chuchote près de l\'ennemi, ou que sa radio va couper',
    how: (x) => [`${x.by} NE POURRA PLUS PARLER. Réponse la plus courte possible, sans question.`],
    say: () => 'Reçu.',
    orders: 'none',
    direct: true,
  },
  inconnu: {
    when: 'on ne sait pas QUI parle, ou message trop vague pour agir : « y\'a un mec là-bas »',
    how: () => ['MESSAGE TROP VAGUE, sans doute un débutant. Calme et simple, sans jargon : demandez son nom ou son groupe, puis où est la personne vue (distance et direction) et ce qu\'elle fait.', 'En attendant : se baisser, ne pas tirer.'],
    say: () => 'Qui parle, quel groupe ? Baissez-vous et ne tirez pas. La personne que vous voyez : à combien de mètres, de quel côté, et que fait-elle ?',
    orders: 'none',
  },
  rumeur: {
    when: 'une RUMEUR non vérifiée : on dit que la partie est finie, qu\'une règle a changé',
    how: (x) => ['RUMEUR. Rien d\'officiel : seule l\'orga l\'annonce. Dites que vous n\'avez reçu aucune confirmation, que tout le monde reste en place et garde ses lunettes.', `Dites à ${x.by} de demander à l'orga et de vous dire la réponse.`],
    say: (x) => `${x.by}, rien d'officiel. Tout le monde reste en place, lunettes sur les yeux, tant que l'orga n'a rien annoncé. Demandez-lui et dites-moi.`,
    orders: 'none',
    need: { re: /\borga\w*\b/, why: 'dites que seule l\'orga l\'annonce' },
  },
  fin: {
    when: 'le signal de FIN de partie est donné : sifflets, annonce de l\'orga, « on rentre »',
    how: () => ['SIGNAL DE FIN DE PARTIE. À toute l\'équipe : on arrête de jouer. Chargeurs retirés, un tir à vide vers le sol, sécurité mise, lunettes gardées jusqu\'à la zone neutre.', 'Chaque chef compte ses hommes et le dit avant de rentrer groupé au point de l\'orga. Si vous n\'avez pas l\'annonce de l\'orga, dites de la faire confirmer, mais on cesse de tirer tout de suite.'],
    say: () => 'À tous : fin de partie, on ne tire plus. Chargeurs retirés, tir à vide au sol, sécurité mise, lunettes gardées jusqu\'à la zone neutre. Chaque chef compte ses hommes avant de rentrer.',
    orders: 'none',
    need: { re: /\blunettes\b/, why: 'rappelez les consignes de fin : chargeurs retirés, lunettes gardées jusqu\'à la zone neutre' },
  },
  change_camp: {
    when: 'une unité PASSE dans l\'autre camp, sur décision de l\'orga',
    how: (x) => [`${x.me.toUpperCase()} PASSE À L'ENNEMI. Plus aucun ordre ni renseignement devant lui. Remerciez-le d'un mot et demandez-lui de quitter notre groupe dans l'application : l'orga change son équipe, pas vous.`, 'Aux autres, sans détail : canal de secours, ne donnez plus rien ici tant que ce n\'est pas fait. Ne dites ni nos positions, ni le nom du canal, ni la suite du plan.'],
    say: (x) => `${x.by}, compris, merci. Quittez notre groupe dans l'application, l'orga vous change d'équipe. À tous : plus aucune information ici, passez sur le canal de secours.`,
    orders: 'none',
  },
  relais: {
    when: 'une unité RELAIE le message d\'une autre qui ne vous capte pas',
    how: (x) => [`${x.by} RELAIE UNE AUTRE UNITÉ. Répondez à travers lui, par son nom : ce qu'il doit répéter mot pour mot. Il garde sa place de relais.`, 'Traitez ce que dit l\'unité relayée : ce qu\'elle tient, ce qui lui manque, qui le lui apporte (LES FAITS donnent la plus proche).'],
    say: (x) => `Merci ${x.by}, restez en relais. Dites-leur : tenez, je m'en occupe. Demandez-leur ce qui presse le plus.`,
    orders: 'free',
    ban: { re: /\bmedic\w*\b.{0,80}\b(?:billes|munitions?|ravitaill\w*)\b/, why: 'le medic soigne, il ne porte pas de billes : une autre unité s\'en charge' },
  },
  canal: {
    when: 'on propose de CHANGER de canal ou de fréquence (parasites, autres usagers)',
    how: (x) => ['CHANGEMENT DE CANAL. Accordez-le si le canal est vraiment gêné, mais tous ensemble ou personne : chaque chef dit « prêt », puis bascule à votre signal, puis appel sur le nouveau canal.', `Une unité qui ne répond pas : ${x.by} reste sur l'ancien canal pour la prévenir. Sur un canal ouvert, ne dites pas le numéro s'il existe un canal de secours convenu.`],
    say: (x) => `D'accord pour changer, mais tous ensemble. Chaque chef répond « prêt », on bascule à mon signal, puis appel. ${x.by}, restez en dernier sur ce canal pour prévenir les absents.`,
    orders: 'none',
  },
  surcharge: {
    when: 'UN message qui cumule plusieurs problèmes graves à la fois : contact, touché, munitions, véhicule, téléphone',
    how: (x) => [`${x.by} A TOUT À LA FOIS. Mettez de l'ordre, numérotez en trois points au plus : d'abord à couvert face au plus dangereux, puis ses touchés s'il en a, puis ce qui arrive en renfort et avec quoi. Ne parlez que de ce qu'il a dit.`, 'Une seule question : la plus utile. Le reste attend.'],
    say: (x) => `${x.by}, dans l'ordre. 1, tous à couvert, face au plus dangereux. 2, vos touchés derrière le dur. 3, ${x.helper ? `${x.helper} arrive avec des billes` : 'tirez à coup sûr'}. Le plus proche de vous est à quelle distance ?`,
    orders: 'stay',
    must: { helper: { join: true, text: (x) => `Renfort vers ${x.me}, avec des munitions à partager.${/\b(?:vehicules?|pickups?|camions?|blindes?)\b/.test(x.body) ? ' Attention, un véhicule est signalé près de lui.' : ''} Arrivez par le couvert.` } },
  },
} as const satisfies Record<string, Card>;
export type CardId = keyof typeof CARDS;
export const isCard = (k: string): k is CardId => k in CARDS;

/* ---------- Faits ---------- */

const LABELS = 30;
/** Lieu de la carte nommé dans le message : « le château d'eau » trouve le marqueur « Château d'eau ». */
export function namedObjects(e: Pick<Env, 's'>, body: string): Array<{ label: string; p: LonLat; hostile: boolean }> {
  const t = plain(body);
  return e.s.objects.filter((o) => o.label && plain(o.label).trim().length > 1 && t.includes(plain(o.label))).slice(0, LABELS).map((o) => ({ label: o.label!, p: middle(o.geometry), hostile: o.style.affiliation === 'hostile' }));
}
const deg = (a: LonLat, b: LonLat) => String(Math.round(bearing(a, b)) % 360).padStart(3, '0');
const round = (m: number) => Math.round(m / 10) * 10;
const ENEMY_M = 200;

/** Lieu nommé dans le message, avec un ennemi signalé tout près. */
export function nearEnemy(e: Pick<Env, 's'>, body: string): string | null {
  const foes = e.s.objects.filter((o) => o.kind === 'marker' && o.style.affiliation === 'hostile').map((o) => middle(o.geometry));
  return namedObjects(e, body).find((x) => !x.hostile && foes.some((p) => distance(p, x.p) < ENEMY_M))?.label ?? null;
}

export interface Around {
  at: LonLat | null;
  helper: LiveUnit | null;
  medic: LiveUnit | null;
  /** Unités avec une position connue, la plus proche d'abord. */
  near: (p: LonLat) => Array<{ u: LiveUnit; d: number; p: LonLat }>;
  join: (u: LiveUnit, ready: string, go: string) => Must;
}

export function handleCard(id: CardId, lieu: string | null, c: Case, e: Env, a: Around): Handling {
  const card: Card = CARDS[id];
  const me = c.unit;
  const by = c.m.senderName;
  const spots = namedObjects(e, c.m.body);
  // Un lieu que le message ne contient pas vient de l'imagination du modèle.
  const place = lieu && plain(c.m.body).includes(plain(lieu).trimEnd()) ? lieu.trim().slice(0, 40) : (spots.find((s) => !s.hostile)?.label ?? null);
  const x: Ctx = { body: plain(c.m.body), by, me: me?.name ?? by, helper: a.helper?.name ?? null, place };
  const at = id === 'position_fausse' ? null : a.at;
  const facts: string[] = [];
  if (at) {
    const list = a.near(at).filter((n) => n.u.id !== me?.id).slice(0, 4);
    facts.push(list.length ? `Unités les plus proches de ${by} : ${list.map((n) => `${n.u.name} à ${round(n.d)} m, azimut ${deg(at, n.p)}`).join(' ; ')}.` : `Aucune autre unité avec une position connue près de ${by}.`);
  } else facts.push(`Position de ${by} inconnue ou douteuse.`);
  for (const s of spots.slice(0, 3)) {
    const foe = e.s.objects.filter((o) => o.kind === 'marker' && o.style.affiliation === 'hostile' && o.label !== s.label && distance(middle(o.geometry), s.p) < ENEMY_M).length;
    facts.push(`« ${s.label} » est sur la carte${at ? `, à ${round(distance(at, s.p))} m de ${by}, azimut ${deg(at, s.p)}` : ''}${foe ? ` ; ATTENTION, ennemi signalé à moins de ${ENEMY_M} m de ce point` : s.hostile ? '' : ' ; aucun ennemi signalé près de ce point'}.`);
  }
  if (id === 'convoi') {
    const foes = e.s.objects.filter((o) => o.kind === 'marker' && o.style.affiliation === 'hostile').length;
    facts.push(foes ? `${foes} contact(s) ennemi(s) sur la carte : vérifiez sa route.` : 'Aucun ennemi signalé sur la carte.');
  }
  const must: Must[] = [];
  for (const who of ['me', 'helper', 'medic'] as const) {
    const m = card.must?.[who];
    const unit = who === 'me' ? me : a[who];
    if (!m || !unit || must.some((y) => y.unit.id === unit.id)) continue;
    must.push(m.join ? { ...a.join(unit, `${m.text(x)} Demandez-lui où il est.`, m.text(x)), ...(m.need && { need: m.need }) } : { unit, ref: null, text: m.text(x), ...(m.need && { need: m.need }) });
  }
  for (const m of must) e.taken.add(m.unit.id);
  const draw: Draw[] = [];
  const named = spots.find((s) => !s.hostile && place && plain(place).includes(plain(s.label)))?.p ?? null;
  const spot = named ?? at;
  // Distance et azimut donnés : le signalement a déjà son marqueur, plus précis.
  const drop = card.mark?.named ? (c.report?.p ? null : named) : spot;
  if (card.mark && drop) {
    const place0 = { ref: 'X0', bearingDeg: null, distanceM: null };
    draw.push({ action: { type: 'addMarker', icon: card.mark.icon, affiliation: card.mark.affiliation, label: card.mark.label(x).slice(0, 60), comment: `Signalé par ${by}.`, place: place0, to: null }, points: [drop] });
  }
  // Les chiffres que le joueur doit lire sont dits par le code : le modèle les recopie mal.
  let fact: string | null = null;
  if (id === 'mesure' && at) {
    const target = spots.find((s) => distance(at, s.p) > 25);
    // « Alpha à 0 m, azimut 000 » ne renseigne personne.
    const others = a.near(at).filter((n) => n.u.id !== me?.id && n.d >= 10).slice(0, 3);
    fact = target ? `${by}, ${target.label} : ${round(distance(at, target.p))} m, azimut ${deg(at, target.p)}, depuis votre position sur la carte.` : others.length ? `${by}, depuis vous : ${others.map((n) => `${n.u.name} à ${round(n.d)} m, azimut ${deg(at, n.p)}`).join(' ; ')}.` : null;
  }
  let extra = '';
  if (id === 'perdu' && at) {
    const home = a.near(at).find((n) => n.d > 25);
    if (home) extra = ` D'après votre dernière position, ${home.u.name} est à ${round(home.d)} m, azimut ${deg(at, home.p)} : n'y allez que si vous avez une boussole.`;
  }
  const rally = id === 'eclate' && at ? e.rally(at) : null;
  if (rally && me) {
    const place0 = { ref: rally.ref, bearingDeg: null, distanceM: null };
    must.unshift({ unit: me, ref: rally.ref, text: 'Regroupement ici : rompez le contact, un par un, par le couvert. Donnez votre nom en arrivant.' });
    draw.push({ action: { type: 'addMarker', icon: 'rally-point', affiliation: 'friend', label: `Regroupement ${me.name}`, comment: '', place: place0, to: null }, points: [] });
  }
  // Redire le lieu dévoilé aggraverait la fuite.
  const secret = id === 'fuite' ? [...new Set([...(place ? plain(place).trim().split(' ') : []), 'qg'])].filter((w) => w.length > 3 || w === 'qg') : [];
  const text = [
    ...card.how(x),
    ...(id !== 'grenade' && id !== 'materiel' && id !== 'frappe' && /\bgrenades?\b/.test(plain(c.m.body)) ? ['Il parle de grenade : oui seulement si l\'orga autorise ce modèle ici, avertissement crié, pas de vitre. Dites-le en quelques mots.'] : []),
    ...(rally ? [`Point de regroupement : ${rally.name}. Le code le marque.`] : []),
    ...(must.length ? [`Ordres indispensables, un "order" chacun, avec vos mots : ${must.map((m) => `${m.unit.name} (${m.text} ${m.ref ? `"place" : {"ref":"${m.ref}","bearingDeg":null,"distanceM":null}` : '"place" : null'})`).join(' ; ')}. ${card.orders === 'free' ? 'Un autre ordre seulement s\'il sert vraiment.' : 'Aucun autre déplacement.'}`] : []),
    `LES FAITS (calculés, sûrs) : ${facts.join(' ')}`,
    card.orders === 'none' && !must.length ? 'Une seule réponse, un "say" (et "remember" si on vous le demande). Aucun ordre, aucun marqueur.' : '',
  ].filter(Boolean).join('\n');
  return { text, must, fallback: card.say(x) + extra, collect: null, fact, draw, ban: secret.length ? { re: new RegExp(`\\b(?:${secret.join('|')})\\b`), why: 'vous répétez le lieu dévoilé : parlez sans le nommer' } : (card.ban ?? null), orders: card.orders, dm: card.dm ?? false, need: card.need ?? null,
    // Une mesure calculée se dit telle quelle.
    direct: (card.direct ?? false) || (id === 'mesure' && fact !== null), note: id === 'silence_radio' ? `${x.me} en silence radio, à rappeler plus tard : ${c.m.body.slice(0, 200)}` : null };
}
