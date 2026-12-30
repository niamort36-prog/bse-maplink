import { plain } from './emergency';
import type { Style } from './profile';

/*
 * Procédures tirées de manuels militaires publics, résumées et adaptées à l'airsoft : ni armement, ni explosifs, ni rien
 * qui dépasse le jeu. Le code choisit la fiche ; tout donner à chaque appel noierait la demande. Sources :
 *   RFT  Précis de tactique générale, RFT 3.2.1, armée de Terre (CDEC), 2022
 *   TTA  TTA 150 titre IV, Le combat PROTERRE en milieu ouvert, armée de Terre, 2012
 *   FT05 L'exercice du commandement en opérations pour les chefs tactiques, armée de Terre, 2010
 *   MCDP MCDP 6, Command and Control, US Marine Corps, 1996
 *   CALL CALL Newsletter 95-7, Tactical Operations Center, US Army, 1995
 *   RH   Ranger Handbook, SH 21-76, US Army, 2000
 */

interface Card {
  title: string;
  /** Début de mots, sans accents, qui appellent cette fiche. */
  when: RegExp;
  source: string;
  text: string;
}

/** Du plus pressant au plus général : les premières trouvées l'emportent. */
export const CARDS = {
  contact: {
    title: 'Pris à partie',
    when: /\b(?:sous le feu|on nous tire|nous tirent|ca tire|pris a partie|accroche|au contact|embusques|tombes? dans une embuscade)\b/,
    source: 'RH 6-8, Battle Drill 2 ; TTA, réagir à une embuscade',
    text: 'L\'unité prise à partie se met à couvert et riposte sur place. Demandez-lui où est l\'ennemi et combien ils sont. Une autre unité cherche un flanc par un chemin couvert. Si l\'ennemi est trop fort, faites décrocher.',
  },
  withdraw: {
    title: 'Décrocher',
    when: /\b(?:decroche\w*|repli\w*|recul\w*|deborde[es]?|encercle\w*|trop nombreux|submerge\w*|evacue\w*)\b/,
    source: 'RH 6-9, Battle Drill 3 ; TTA, surveiller, composante « se replier »',
    text: 'Jamais tous en même temps : une unité couvre pendant que l\'autre recule jusqu\'à un point que vous nommez, puis on inverse. Changez de direction une fois hors de vue. Regroupement au point fixé, on se compte, on rend compte.',
  },
  ambush: {
    title: 'Embuscade',
    when: /\b(?:embuscade|embusque[rz]?|piege\w*|intercept\w*)\b/,
    source: 'RH 5-14 à 5-19',
    text: 'Position cachée au bord d\'un passage obligé, de préférence sur le flanc de l\'ennemi. Un guetteur de chaque côté prévient. Personne ne tire avant le signal du chef, quand le gros du groupe ennemi est engagé dans le passage. Tir court, puis repli par un chemin reconnu vers un point de regroupement déjà fixé.',
  },
  hold: {
    title: 'Tenir un point',
    when: /\b(?:teni[rz]|defend(?:re|ez|ons)|defense|protege[rz]?|garde[rz]|etre attaque|attaquent|(?:nous|ennemi) attaque|arrivent sur|menace\w*)\b/,
    source: 'TTA, mission tenir ; RFT p. 20',
    text: 'Deux échelons : une unité avancée qui voit arriver et prévient, une autre en appui derrière, qui sert aussi de réserve. Surveillez tous les accès, d\'abord le plus dangereux. Laissez l\'ennemi s\'épuiser, puis contre-attaquez court et revenez. Prévoyez une position de rechange et un chemin de repli.',
  },
  attack: {
    title: 'Attaquer un point',
    when: /\b(?:(?<!(?:etre|nous|ennemi) )attaqu(?:e[rz]?|ons)|assaut|prendre|prenez le (?:drapeau|hameau|point)|prise de|capture[rz]?|reprendre|reprenez|empare\w*|offensive|conquer\w*)\b/,
    source: 'RFT p. 20 et 135-136 ; RH 5-16',
    text: 'Trois temps. Ouvrir : une unité en appui, à couvert, prend le contact et fixe l\'ennemi de face. Frapper : l\'autre arrive par le flanc, par un chemin caché, tous les efforts sur un seul point. Parer : le point pris, on se met aussitôt en garde vers où l\'ennemi peut revenir. L\'appui cesse de tirer quand l\'assaut arrive.',
  },
  block: {
    title: 'Interdire un passage',
    when: /\b(?:interdi(?:re|sez)|bloque[rz]?|barre[rz]?|empeche[rz]?|coupe[rz]? la (?:route|voie)|boucle[rz]?)\b/,
    source: 'TTA, missions interdire et boucler',
    text: 'Placez l\'unité en avant du passage, pas dessus, pour gagner du temps. Gardez une réserve en arrière et un chemin de repli. Mission courte : dites jusqu\'à quand.',
  },
  recon: {
    title: 'Reconnaître et surveiller',
    when: /\b(?:reconn\w*|eclair\w*|surveill\w*|observ\w*|renseign\w*|verifie[rz]?|espion\w*|guet\w*)\b/,
    source: 'RH 5-6 ; TTA, surveiller et éclairer',
    text: 'Voir sans être vu et sans engager le combat. Observer de loin, à couvert, à l\'écart du point le plus visible, et bouger le moins possible près de l\'ennemi. Dites ce que vous voulez savoir : combien, où, que font-ils. Compte rendu régulier, même « rien à signaler ». Une unité repérée change de place.',
  },
  support: {
    title: 'Appuyer',
    when: /\b(?:appu(?:i|ie|ies|yer|yez)|couvr(?:ir|ez)|soutien|soutenir|soutenez|renfort\w*)\b/,
    source: 'TTA, mission appuyer',
    text: 'L\'unité en appui voit à la fois l\'objectif et les amis, et reste abritée. L\'unité appuyée lui dit où elle est. L\'appui s\'arrête ou se déplace dès que les amis approchent de l\'objectif.',
  },
  move: {
    title: 'Se déplacer',
    when: /\b(?:avance[rz]?|progress\w*|deplace\w*|rejoin\w*|rejoignez|traverse[rz]?|bouge[rz]?|itineraire|passer par)\b/,
    source: 'RH 4-2 à 4-4',
    text: 'Contact improbable : on avance groupé et vite. Contact possible : une équipe loin devant, le reste derrière, à vue. Contact probable, ou terrain découvert à traverser : par bonds, une équipe bouge pendant que l\'autre la couvre. Donnez toujours un point de regroupement.',
  },
  order: {
    title: 'Bien commander',
    when: /\b(?:tactiqu\w*|organis\w*)\b/,
    source: 'RFT p. 20 à 24 ; RH 5-1',
    text: 'Un effort principal, le reste à l\'économie : vouloir être partout, c\'est n\'être fort nulle part. Gardez de quoi réagir à l\'imprévu. Plan simple : qui, où, pour quoi faire, que faire si ça tourne mal. Confirmez ce que vous croyez savoir avant d\'engager tout le monde.',
  },
} satisfies Record<string, Card>;
type Topic = keyof typeof CARDS;

/** Ce que chaque style a le plus de chances de faire, quand la demande ne dit rien de précis. */
const USUAL: Record<Style, readonly Topic[]> = { defensive: ['hold', 'order'], offensive: ['attack', 'order'], resistant: ['recon', 'withdraw'], guerrilla: ['ambush', 'withdraw'] };
const MAX_CARDS = 2;

/** Fiches que la demande appelle ; à défaut, celles du style. Essayé : une fiche de plus, hors sujet, affaiblit la bonne. */
export function tactics(style: Style, asked: readonly string[]): { precise: boolean; cards: Card[] } {
  const text = asked.map(plain).join(' ');
  const called = (Object.keys(CARDS) as Topic[]).filter((t) => CARDS[t].when.test(text));
  return { precise: called.length > 0, cards: (called.length ? called : USUAL[style]).slice(0, MAX_CARDS).map((t) => CARDS[t]) };
}

/** Fiches du chef et de son poste de commandement : comment raisonner, et non quoi faire sur le terrain. */
export const COMMAND = {
  crisis: {
    title: 'Décider dans l\'urgence',
    when: /\b(?:sous le feu|on nous tire|nous tirent|ca tire|pris a partie|encercle\w*|trop nombreux|submerge\w*)\b/,
    source: 'FT05 p. 22 à 27 ; MCDP ch. 2 et 3',
    text: 'Une bonne décision maintenant vaut mieux qu\'une parfaite trop tard. Deux ordres courts. À l\'unité en danger : tenir à couvert, ou décrocher si l\'ennemi est trop nombreux, avec le lieu du repli. À une autre unité : la couvrir, avec le lieu d\'où le faire. Vos questions tiennent dans le premier ordre.',
  },
  handover: {
    title: 'Passer la relève',
    when: /\b(?:releve|topo|briefing|briefez|resume[rz]|un resume|je reviens|j arrive|rattrap\w*)\b/,
    source: 'CALL section IV',
    text: 'Un seul "say", 400 caractères au plus : « But : … Nous : … Ennemi : … En cours : … À décider : … ». En cours = ordres donnés, et ceux sans accusé. À décider = la prochaine décision qui attend quelqu\'un.',
  },
  goal: {
    title: 'Choisir l\'effet principal',
    when: /\b(?:plans?|strateg\w*|priorites?|objectif principal|gagner|victoire)\b/,
    source: 'RFT p. 39-40',
    text: 'Partez du but de la partie, pas de l\'ennemi. Trouvez la seule condition qui, une fois remplie, fait basculer la partie : c\'est l\'effet principal. Tout le reste le prépare, le protège ou l\'exploite.',
  },
  options: {
    title: 'Comparer deux plans',
    when: /\b(?:plans?|options?|et si|risques?|hypotheses?)\b/,
    source: 'RFT p. 41 ; RH 2-3',
    text: 'Opposez dans votre tête deux plans vraiment différents à ce que l\'ennemi peut faire de plus probable, puis de plus dangereux ; gardez celui qui tient dans les deux cas. N\'en annoncez qu\'un : « Mon plan : … Le risque : … S\'il arrive : … ».',
  },
  enemy: {
    title: 'Prévoir l\'ennemi',
    when: /\b(?:que (?:va|vont|fera|ferait|peut|peuvent) (?:faire )?(?:l ennemi|ils)|(?:l ennemi|ils) (?:va|vont|peut|peuvent) faire|intentions?)\b/,
    source: 'RFT p. 41 ; MCDP ch. 2',
    text: 'Répondez par "say", sans ordre : « Estimation. Le plus probable : … Le plus dangereux : … Notre parade : … ». Partez des contacts signalés, du but de l\'ennemi et des chemins qu\'il peut prendre.',
  },
  brief: {
    title: 'Donner un ordre clair',
    when: /\b(?:ordres?|consignes?|plans?)\b/,
    source: 'RFT p. 43 ; RH 2-7 à 2-15',
    text: 'Chaque texte d\'"order" tient en deux phrases : « Afin de [but], [ce que l\'unité doit obtenir, et où]. Si [imprévu], [quoi faire]. » Laissez-lui le choix du comment. Tout est dans l\'ordre : pas de "say" qui le répète.',
  },
  track: {
    title: 'Suivre la situation',
    when: /\b(?:situation|bilan|faites le point|ou en (?:est|sont|sommes)|que sait on|que savez vous|sitrep)\b/,
    source: 'RFT p. 42 à 44 ; RH 5-1',
    text: 'Un seul "say", en trois temps : « Sûr : … Signalé : … À savoir : … ». Sûr = positions des unités et état des drapeaux du résumé. Signalé = contacts ennemis, avec leur ancienneté. À savoir = l\'information qui manque le plus pour le but de la partie.',
  },
} satisfies Record<string, Card>;

/** Fiches de commandement que la demande appelle ; un point de situation appelle toujours la sienne. */
export function command(asked: readonly string[], sitrep: boolean): Card[] {
  const text = asked.map(plain).join(' ');
  return Object.values(COMMAND).filter((c) => (sitrep && c === COMMAND.track) || c.when.test(text)).slice(0, MAX_CARDS);
}

/** « Fais-nous un résumé » : une question sur le passé, même dite comme un ordre. */
export const asksRecap = (text: string): boolean => /\b(?:resume[rz]?|resumes|bilan|recapitule[rz]?|recap|qu est ce qui s est passe|ce qui s est passe|que s est il passe|il s est passe quoi)\b/.test(plain(text));

/** Demande-t-on ce qui s'est déjà passé ? « Quelqu'un a vérifié la ferme ? » n'appelle pas d'ordre. Seule compte la question elle-même. */
export const asksPast = (text: string): boolean =>
  asksRecap(text) || (/\?\s*$/.test(text) && /\b(?:a|as|ont|avons|avez) (?:deja |on |t on |vous |nous )*(?:verifie|trouve|vu|entendu|fouille|reconnu|observe|identifie|perdu|pris|croise)\b/.test(plain(text.trim().split(/(?<=[.!?])\s+/).at(-1)!)));

/** « Tracez-nous une zone », « mets les axes sur la carte » : on attend un dessin. */
/** « Pouvez-vous marquer la carte ? », « aucun marqueur sur la carte » : il attend un repère. Un ennemi à marquer est un signalement. */
export const asksMark = (text: string): boolean => {
  const t = plain(text);
  return /\bmarqu(?:e|er|es|ez)\b.{0,30}\bcarte\b|\b(?:aucun\w*|pas (?:de|vu|d)|vois (?:pas|rien)|ou (?:est|sont))\b.{0,25}\bmarqu\w*/.test(t) && !/\b(?:ennemi\w*|contacts?|hostiles?|\d+ m(?:etres?)?)\b/.test(t);
};
export const asksDrawing = (text: string): boolean => asksMark(text) || /\b(?:(?:trac|dessin|mett|marqu|indiqu|montr)\w*|mets?|pose[rz]?|posez)\b.{0,50}\b(?:zones?|secteurs?|axes?|fleches?|polygones?|perimetres?|direction|itineraires?)\b/.test(plain(text));

const TO_DECIDE = /\b(?:ordres?|consignes?|faire|fait on|fais|faut il|doit on|on (?:va|part|bouge)|mettre|met on|placer|poster|installer|aller|envoyer)\b/;
/**
 * Demande-t-on seulement une information ? Essayé avec gemma4:26b : la manœuvre du style, placée à côté de « Que fait
 * Alpha ? », le fait ordonner au lieu de répondre.
 */
export const onlyInforms = (asked: readonly string[]): boolean => asked.length > 0 && asked.every((t) => asksPast(t) || (/\?\s*$/.test(t) && (COMMAND.enemy.when.test(plain(t)) || !TO_DECIDE.test(plain(t))) && !tactics('defensive', [t]).precise));
