/*
 * Démos de l'accueil (D110) : des visites pas à pas sur de vrais écrans de l'app, photographiés par
 * `npm run demo:shots` (web/scripts/demo-shots.mjs). Une étape = un écran (`shot`), le bouton mis en
 * valeur (`target`, sa place vient de shots.json) et son explication dans les deux langues.
 * Les textes restent ici plutôt que dans fr.json : ils ne se chargent qu'avec la page des démos.
 */
interface Text {
  fr: string;
  en: string;
}
export interface Step {
  shot: string;
  target?: string;
  title: Text;
  text: Text;
}
export interface Tour {
  id: string;
  title: Text;
  steps: Step[];
}
export interface Category {
  id: string;
  title: Text;
  hint: Text;
  tours: Tour[];
}

const x = (fr: string, en: string): Text => ({ fr, en });
const s = (shot: string, target: string | undefined, title: Text, text: Text): Step => ({ shot, target, title, text });

export const CATEGORIES: Category[] = [
  {
    id: 'intro',
    title: x("Présentation de l'app", 'About the app'),
    hint: x('À quoi sert MapLink et par où commencer', 'What MapLink does and where to start'),
    tours: [
      {
        id: 'discover',
        title: x('Découvrir MapLink', 'Discover MapLink'),
        steps: [
          s('soldier', undefined, x('Une carte partagée en direct', 'A live shared map'), x("MapLink montre votre équipe sur une carte, en temps réel. Chaque joueur voit ses équipiers en bleu, les marqueurs, les zones et les objectifs. L'équipe adverse, elle, reste invisible tant qu'elle n'est pas révélée.", 'MapLink shows your team on a map, in real time. Each player sees teammates in blue, plus markers, zones and objectives. The opposing team stays hidden until it is revealed.')),
          s('home', 'join', x('Vous êtes joueur', 'You are a player'), x("« Rejoindre une partie » : vous scannez le QR remis par l'orga ou votre chef. Aucun compte à créer.", '“Join a game”: scan the QR code given by the organiser or your leader. No account needed.')),
          s('home', 'orga', x('Vous êtes organisateur', 'You are an organiser'), x('« Console orga » : vous créez une partie, préparez le terrain et les équipes, puis suivez tout en direct. Il faut un compte.', '“Organiser console”: create a game, prepare the field and teams, then follow everything live. An account is required.')),
          s('home', 'map', x('Vous sortez entre amis', 'You are out with friends'), x('« Ouvrir la carte » : la carte seule, sans partie. Vous pouvez aussi y inviter des amis pour vous voir les uns les autres.', '“Open the map”: just the map, without a game. You can also invite friends from there to see each other.')),
          s('home', 'settings', x("Les réglages de l'appareil", 'Device settings'), x("La roue dentée : langue, écran toujours allumé, économie de batterie, et le manuel complet en PDF.", 'The gear: language, keep the screen on, battery saving, and the full PDF manual.')),
        ],
      },
      {
        id: 'screen',
        title: x("Lire l'écran de la carte", 'Reading the map screen'),
        steps: [
          s('soldier', 'hud', x('Qui et où vous êtes', 'Who and where you are'), x("En haut à gauche : l'état de la connexion, votre indicatif, votre grade, votre unité, puis vos coordonnées et leur précision. Touchez les coordonnées pour changer de format.", 'Top left: connection status, your callsign, rank and unit, then your coordinates and their accuracy. Tap the coordinates to change format.')),
          s('soldier', undefined, x('Les symboles', 'The symbols'), x("Chaque joueur a un symbole militaire selon son rôle, avec son indicatif dessous. Une croix signale un joueur touché. Au dézoom, une escouade se replie sur un seul symbole.", 'Each player has a military symbol based on their role, with their callsign below. A cross marks a player who is hit. When you zoom out, a squad folds into a single symbol.')),
          s('soldier', 'column', x('La colonne de boutons', 'The button column'), x('À droite, de haut en bas : menu, messages et ordres, fond de carte, me suivre, orientation, mode nuit et réglages.', 'On the right, top to bottom: menu, messages and orders, base map, follow me, orientation, night mode and settings.')),
          s('soldier', 'status', x('Votre statut', 'Your status'), x("En bas à gauche : dites en un geste que vous êtes touché ou que vous demandez un médic. L'équipe le voit aussitôt.", 'Bottom left: tell your team in one tap that you are hit or need a medic. They see it at once.')),
          s('wheel', undefined, x('La roue', 'The wheel'), x("Un appui long sur la carte (clic droit à la souris) ouvre la roue : c'est par là qu'on pose un marqueur, qu'on dessine ou qu'on mesure.", 'A long press on the map (right-click with a mouse) opens the wheel: this is where you place markers, draw or measure.')),
        ],
      },
    ],
  },
  {
    id: 'orga',
    title: x('Orga', 'Organiser'),
    hint: x('Préparer, lancer et suivre une partie depuis la console', 'Prepare, start and follow a game from the console'),
    tours: [
      {
        id: 'create',
        title: x('Créer une partie', 'Create a game'),
        steps: [
          s('login', 'register', x('Un compte organisateur', 'An organiser account'), x('Accueil → « Console orga ». La première fois, créez votre compte ; ensuite, connectez-vous.', 'Home → “Organiser console”. The first time, create your account; after that, just log in.')),
          s('console', 'name', x('Donner un nom', 'Give it a name'), x('Sous « Nouvelle partie », écrivez le nom de la partie. Les joueurs le verront en la rejoignant.', 'Under “New game”, type the name of the game. Players see it when they join.')),
          s('console', 'create', x('Créer', 'Create'), x("Touchez « Créer ». La partie naît en brouillon : personne ne peut encore entrer, vous avez le temps de tout préparer.", 'Tap “Create”. The game starts as a draft: nobody can join yet, so you can prepare everything.')),
          s('general', 'tabs', x('Le menu', 'The menu'), x("Toute la partie se règle ici : préparer, régler le jeu, puis jouer. Sur téléphone, le menu défile de côté ; sur ordinateur, il est à gauche.", 'Everything is set here: prepare, tune the game, then play. On a phone the menu scrolls sideways; on a computer it sits on the left.')),
          s('general', 'prep', x('Ce qu\'il reste à préparer', 'What is left to prepare'), x('Chaque ligne se coche quand elle est prête. Touchez-en une pour ouvrir sa fenêtre.', 'Each line gets ticked when it is ready. Tap one to open its window.')),
          s('general-dates', 'dates', x('Les dates et le fond de carte', 'Dates and base map'), x("Sous « La partie » : description, début, fin, et le fond de carte qu'auront les joueurs en arrivant. N'oubliez pas « Enregistrer », plus bas.", 'Under “The game”: description, start, end, and the base map players get when they arrive. Remember to press “Save” further down.')),
          s('general-bounds', 'map', x('Cadrer le terrain', 'Frame the field'), x('Déplacez et zoomez la carte jusqu\'à voir tout votre terrain.', 'Move and zoom the map until your whole field is visible.')),
          s('general-bounds', 'use', x("Enregistrer l'emprise", 'Save the field area'), x("« Utiliser la vue actuelle » : le cadre doré devient l'emprise du terrain. La carte des joueurs s'ouvrira dessus.", '“Use current view”: the gold frame becomes the field area. Players\' maps will open on it.')),
          s('general-status', 'open', x('Ouvrir aux joueurs', 'Open to players'), x("Quand tout est prêt, touchez « Ouverte » sous le nom de la partie : les QR fonctionnent. Le jour J, passez-la « En cours » pour lancer le partage des positions.", 'When all is ready, tap “Open” under the name of the game: QR codes now work. On game day, switch it to “Running” to start sharing positions.')),
        ],
      },
      {
        id: 'teams',
        title: x('Équipes et ORBAT', 'Teams and ORBAT'),
        steps: [
          s('teams', 'name', x('Ajouter une équipe', 'Add a team'), x("« Équipes et grades » : un nom, une couleur, puis « Ajouter l'équipe ».", '“Teams and ranks”: a name, a colour, then add the team.')),
          s('teams', 'color', x('La couleur est pour vous', 'The colour is for you'), x('Elle ne sert que dans la console. Sur son téléphone, chaque joueur voit toujours son camp en bleu et le camp adverse en rouge.', 'It is only used in the console. On their phones, players always see their own side in blue and the enemy in red.')),
          s('orbat', 'unit', x('Les unités', 'Units'), x("Onglet « ORBAT » : l'arbre de chaque équipe, avec ses sections et ses groupes. Touchez une unité pour régler son nom, son symbole, sa couleur, sa fréquence radio et son chef.", 'ORBAT tab: the tree of each team, with its sections and squads. Tap a unit to set its name, symbol, colour, radio frequency and leader.')),
          s('orbat', 'grip', x('Placer les joueurs', 'Place the players'), x('Glissez la poignée ⠿ d\'un joueur sur l\'unité voulue. Sans glisser : touchez le joueur, puis « Placer dans… ».', 'Drag a player\'s ⠿ handle onto the unit you want. Without dragging: tap the player, then “Move to…”.')),
          s('orbat', 'add', x('Ajouter une sous-unité', 'Add a sub-unit'), x('« + Sous-unité » crée un groupe ou une équipe de feu sous cette unité. Chaque changement arrive en direct chez les joueurs.', '“+ Sub-unit” creates a squad or fire team below this unit. Players receive every change live.')),
        ],
      },
      {
        id: 'invites',
        title: x('Inviter les joueurs par QR', 'Invite players by QR'),
        steps: [
          s('invites', 'level', x('Choisir le grade', 'Choose the rank'), x("Onglet « Invitations ». Un QR place le joueur directement au bon endroit. Commencez par le grade : commandant, capitaine, chef de groupe ou soldat. On peut aussi inviter un co-organisateur ou un Marshall (arbitre).", 'Invitations tab. A QR code puts the player straight where they belong. Start with the rank: commander, captain, squad leader or soldier. You can also invite a co-organiser or a Marshal (referee).')),
          s('invites', 'team', x("L'équipe et l'unité", 'Team and unit'), x("Choisissez l'équipe, et l'unité si vous la connaissez déjà.", 'Choose the team, and the unit if you already know it.')),
          s('invites', 'limits', x('Limiter le QR', 'Limit the QR code'), x("Facultatif : un nombre d'utilisations et une date d'expiration.", 'Optional: a number of uses and an expiry date.')),
          s('invites', 'create', x('Générer', 'Generate'), x("« Générer le QR » l'affiche aussitôt en plein écran.", 'Generating the QR code shows it full screen right away.')),
          s('invite-qr', 'qr', x('Faire scanner', 'Have it scanned'), x("Le joueur le scanne depuis MapLink ou avec l'appareil photo de son téléphone. Touchez l'écran pour fermer.", 'The player scans it from MapLink or with their phone camera. Tap the screen to close.')),
          s('invites-list', 'copy', x('Envoyer à distance', 'Send it remotely'), x('« Copier le lien » pour l\'envoyer par message. « Révoquer » rend le QR inutilisable ; les joueurs déjà entrés restent.', 'Copy the link to send it by message. Revoking makes the QR code unusable; players already in stay in.')),
          s('invites-list', 'print', x('Imprimer', 'Print'), x('« Imprimer la planche » : tous les QR actifs avec leur légende, à afficher à l\'accueil du terrain.', 'Print a sheet with every active QR code and its label, to display at the field entrance.')),
        ],
      },
      {
        id: 'live',
        title: x('Suivre la partie en direct', 'Follow the game live'),
        steps: [
          s('live', 'map', x('Vous voyez tout', 'You see everything'), x("Onglet « Direct » : les deux camps, les objectifs et les perks, en temps réel. Appui long (ou clic droit) sur la carte : la même roue que les joueurs, pour poser vos marqueurs.", 'Live tab: both sides, objectives and perks, in real time. Long press (or right-click) on the map: the same wheel as players, to place your own markers.')),
          s('live', 'tabs', x('Les sous-onglets', 'The sub-tabs'), x('Joueurs, messages, ordres, zones, images, drapeaux, journal et signalements. Sur ordinateur, ils sont à droite de la carte.', 'Players, messages, orders, zones, images, flags, log and reports. On a computer they sit to the right of the map.')),
          s('live-players', 'team', x('Les joueurs', 'Players'), x('Par équipe : unité, rôle et connexion ; « vu il y a… » apparaît quand la position date. Vous pouvez aussi retirer un joueur de la partie.', 'By team: unit, role and connection; the age of the position shows when it is old. You can also remove a player from the game.')),
          s('live-chat', 'composer', x('Parler aux joueurs', 'Talk to players'), x('Dans « Messages », envoyez une annonce à toutes les équipes ou à une seule. « Écoute » permet de lire tous les canaux.', 'In “Messages”, send an announcement to all teams or just one. The listening tab lets you read every channel.')),
          s('live-journal', 'list', x('Le journal', 'The log'), x('Tout ce qui se passe, heure par heure : arrivées, joueurs touchés, zones, perks, drapeaux.', 'Everything that happens, with the time: arrivals, hits, zones, perks, flags.')),
        ],
      },
      {
        id: 'zones',
        title: x('Tracer une zone et une alerte', 'Draw a zone and an alert'),
        steps: [
          s('zones', 'tools', x('Choisir une forme', 'Pick a shape'), x('Direct → « Zones ». Choisissez la forme, puis touchez la carte pour la tracer. Le quadrillage découpe le terrain en carrés A1, B1…', 'Live → “Zones”. Pick a shape, then tap the map to draw it. The grid divides the field into squares A1, B1…')),
          s('zone-form', 'name', x('La nommer', 'Name it'), x('Le nom s\'affiche sur la carte. Vous pouvez le cacher aux joueurs.', 'The name appears on the map. You can hide it from players.')),
          s('zone-form', 'type', x('Son type', 'Its type'), x("Zone de jeu, zone interdite, respawn, objectif… Vous choisissez aussi qui la voit : toutes les équipes, certaines, ou l'orga seulement.", 'Playing area, forbidden area, respawn, objective… You also choose who sees it: all teams, some teams, or organisers only.')),
          s('zone-trigger', 'when', x('Ajouter une alerte', 'Add an alert'), x("Un déclencheur prévient quand un joueur entre ou sort. Sans déclencheur, la zone est seulement visuelle.", 'A trigger warns you when a player enters or leaves. Without one, the zone is only visual.')),
          s('zone-trigger', 'alerted', x('Qui prévenir', 'Who to warn'), x("L'orga, le joueur lui-même, son équipe, son commandement ou les adversaires. Plusieurs choix possibles.", 'The organiser, the player, their team, their command or the opponents. You can pick several.')),
          s('zone-trigger', 'message', x('Le message', 'The message'), x("Écrivez le texte de l'alerte. {joueur}, {equipe}, {zone} et {heure} se remplissent tout seuls. Puis « Enregistrer ».", 'Write the alert text. {joueur} (player), {equipe} (team), {zone} and {heure} (time) fill in by themselves. Then save.')),
        ],
      },
      {
        id: 'modes',
        title: x('Perks, drapeaux et missions', 'Perks, flags and missions'),
        steps: [
          s('perks', undefined, x('Accorder des perks', 'Grant perks'), x("« Perks » : dans la liste, cochez drone, brouilleur, satellite… pour chaque équipe. Touchez un perk pour régler le nombre d'utilisations, la recharge et les grades qui peuvent les lancer.", '“Perks”: in the list, tick drone, jammer, satellite… for each team. Tap a perk to set the number of uses, the cooldown and the ranks allowed to launch them.')),
          s('modes', 'mode', x('Activer un mode de jeu', 'Turn on a game mode'), x("« Modes de jeu » : capture de drapeaux, escorte, Ruée ou Battle Royale. L'interrupteur l'active pour les joueurs ; la case dit s'il est prêt ou ce qui manque.", '“Game modes”: flag capture, escort, Rush or Battle Royale. The switch turns it on for players; the box says whether it is ready or what is missing.')),
          s('flags', 'place', x('Poser les drapeaux', 'Place the flags'), x("Touchez ce bouton, puis la carte. Chaque drapeau a son QR, à imprimer et à fixer sur place : les joueurs le scannent pour le capturer.", 'Tap this button, then the map. Each flag has its own QR code to print and fix on site: players scan it to capture the flag.')),
          s('missions', 'create', x('Donner une mission', 'Give a mission'), x("Onglet « Missions » : un titre, des phases avec leurs photos et leurs icônes, un point sur la carte. Une fois attribuée, elle s'épingle en haut du chat des joueurs concernés.", 'Missions tab: a title, phases with their photos and icons, a point on the map. Once assigned, it is pinned at the top of the chat of the players concerned.')),
        ],
      },
      {
        id: 'replay',
        title: x('Revoir la partie', 'Replay the game'),
        steps: [
          s('replay', 'view', x('Choisir le point de vue', 'Choose the viewpoint'), x("« ▶ Replay », en haut de la partie. Revoyez tout, ou exactement ce qu'une équipe voyait sur sa carte.", '“▶ Replay”, at the top of the game. Watch everything, or exactly what one team saw on its map.')),
          s('replay-time', 'play', x('Lire', 'Play'), x('Lecture et pause. À côté : reculer ou avancer de 10 secondes ou d\'une minute.', 'Play and pause. Next to it: go back or forward 10 seconds or one minute.')),
          s('replay-time', 'speeds', x('La vitesse', 'Speed'), x('De ×1 à ×60. Pour un débriefing, ×30 donne vite une vue d\'ensemble.', 'From ×1 to ×60. For a debrief, ×30 quickly gives the big picture.')),
          s('replay-time', 'track', x('La frise', 'The timeline'), x("Glissez le curseur vers n'importe quel moment. Les repères de couleur sont les événements : touchez-en un pour y aller.", 'Drag the cursor to any moment. Coloured marks are events: tap one to jump to it.')),
          s('replay-side', 'tabs', x('Journal, chat et bilan', 'Log, chat and report'), x("Le journal et les messages suivent l'instant affiché. « Bilan » résume la partie : distances, objectifs, MVP. « Bilan PDF » l'imprime.", 'The log and messages follow the displayed moment. The report sums up the game: distances, objectives, MVP. You can also print it as a PDF.')),
        ],
      },
    ],
  },
  {
    id: 'join',
    title: x('Rejoindre une partie', 'Join a game'),
    hint: x("Entrer dans la partie, puis jouer selon son rôle", 'Get into the game, then play your role'),
    tours: [
      {
        id: 'enter',
        title: x('Entrer dans la partie', 'Get into the game'),
        steps: [
          s('home', 'join', x("Depuis l'accueil", 'From the home screen'), x('Touchez « Rejoindre une partie ».', 'Tap “Join a game”.')),
          s('join', 'scan', x('Scanner le QR', 'Scan the QR code'), x("Visez le QR de l'orga ou de votre chef. Le téléphone demande l'accès à la caméra la première fois.", 'Aim at the QR code from the organiser or your leader. The phone asks for camera access the first time.')),
          s('join', 'link', x('Ou coller un lien', 'Or paste a link'), x("Reçu par message ? Collez-le ici, puis « Ouvrir ».", 'Received it by message? Paste it here, then open it.')),
          s('join-form', 'where', x('Vérifier', 'Check'), x("L'écran confirme où vous allez : équipe, grade et unité.", 'The screen confirms where you are going: team, rank and unit.')),
          s('join-form', 'callsign', x('Pseudo et indicatif', 'Nickname and callsign'), x("Le pseudo est obligatoire. L'indicatif radio est facultatif : s'il est rempli, c'est lui qui s'affiche sur la carte.", 'The nickname is required. The radio callsign is optional: if set, it is the name shown on the map.')),
          s('join-form', 'role', x('Votre rôle', 'Your role'), x('Fusilier, médic, tireur d\'élite… Il choisit votre symbole sur la carte.', 'Rifleman, medic, sniper… It sets your symbol on the map.')),
          s('join-form', 'submit', x("C'est parti", 'Off you go'), x("Validez et autorisez la position. Si vous fermez l'app, « Reprendre la partie » vous ramène dedans sans rescanner.", 'Confirm and allow location. If you close the app, “Resume game” brings you back without scanning again.')),
        ],
      },
      {
        id: 'soldier',
        title: x('Soldat', 'Soldier'),
        steps: [
          s('soldier', 'follow', x('Me suivre', 'Follow me'), x('Garde la carte centrée sur vous. Faire glisser la carte arrête le suivi.', 'Keeps the map centred on you. Dragging the map stops following.')),
          s('soldier-status', 'hit', x('Vous êtes touché', 'You are hit'), x('Touchez votre statut en bas à gauche, puis « Touché ». Votre symbole porte une croix, l\'équipe le voit.', 'Tap your status at the bottom left, then “Hit”. Your symbol gets a cross and the team sees it.')),
          s('soldier-status', 'medic', x('Demander un médic', 'Ask for a medic'), x('« Médic demandé » : le médic sait où vous trouver. Revenez à « Vivant » une fois en jeu.', '“Medic needed”: the medic knows where to find you. Go back to “Alive” when you are in play again.')),
          s('wheel', 'enemy', x('Signaler un ennemi', 'Report an enemy'), x('Appui long à l\'endroit voulu, puis « Ennemi » : le marqueur est posé tout de suite pour l\'équipe.', 'Long press where you saw them, then “Enemy”: the marker is placed for the team at once.')),
          s('markers', 'panel', x('Poser un autre marqueur', 'Place another marker'), x('Roue → « Marqueurs ». Choisissez un symbole dans les onglets (ou cherchez-le), réglez ses options, puis « Poser ».', 'Wheel → “Markers”. Pick a symbol from the tabs (or search for it), set its options, then place it.')),
          s('chat', 'channels', x('Les canaux', 'Channels'), x("Bouton enveloppe. Parlez à toute l'équipe, à votre escouade, à l'orga, ou en privé.", 'Envelope button. Talk to the whole team, your squad, the organiser, or privately.')),
          s('chat', 'composer', x('Écrire vite', 'Write quickly'), x("Touchez un message rapide pour l'envoyer d'un geste, ou écrivez. Le repère à gauche joint votre position.", 'Tap a quick message to send it in one go, or type. The pin on the left attaches your position.')),
          s('chat', 'mission', x('Votre mission', 'Your mission'), x("Une mission reçue s'épingle ici. Touchez son titre pour les détails, puis « Bien reçu ». Le chef valide chaque phase et envoie le compte rendu.", 'A mission you receive is pinned here. Tap its title for details, then acknowledge it. The leader ticks each phase and sends the report.')),
          s('soldier-menu', 'leave', x('Quitter pour de bon', 'Leave for good'), x("Menu ☰ → « Quitter la partie », deux fois : vous disparaissez de la carte et il faudra un nouveau QR. Pour une simple pause, choisissez « Aller à l'accueil ».", 'Menu ☰ → “Leave the game”, twice: you vanish from the map and need a new QR code to return. For a short break, choose “Go to the home screen”.')),
        ],
      },
      {
        id: 'leader',
        title: x('Chef de groupe', 'Squad leader'),
        steps: [
          s('order-alert', 'ack', x('Recevoir un ordre', 'Receive an order'), x("Il arrive par-dessus la carte, avec une vibration. « Bien reçu » prévient votre chef que vous l'avez lu.", 'It pops up over the map, with a vibration. Acknowledging tells your leader you have read it.')),
          s('orders', 'channel', x('Donner un ordre', 'Give an order'), x('Dans les messages, choisissez la discussion : l\'ordre ira aux hommes de votre groupe qui la lisent, même dans « Équipe ».', 'In messages, choose the conversation: the order goes to the members of your own squad reading it, even in “Team”.')),
          s('orders', 'give', x('« Ordre » au lieu d\'« Envoyer »', '“Order” instead of “Send”'), x('Écrivez, joignez votre position si utile, puis touchez « Ordre » : chacun devra répondre « Bien reçu ».', 'Type it, attach your position if useful, then tap “Order”: everyone will have to acknowledge it.')),
          s('leader-menu', 'invite', x('Faire entrer un joueur', 'Bring a player in'), x('Menu ☰ → « Inviter » : générez un QR pour votre groupe, à faire scanner sur votre téléphone.', 'Menu ☰ → “Invite”: generate a QR code for your squad and have it scanned from your phone.')),
          s('leader-invite', 'level', x('À un grade inférieur', 'At a lower rank'), x('Un chef invite seulement dans sa branche, et à un grade inférieur au sien.', 'A leader can only invite into their own branch, at a rank below their own.')),
          s('team-orbat', 'unit', x("L'ORBAT de l'équipe", "The team's ORBAT"), x("Menu ☰ → « ORBAT de l'équipe » : qui est où, et sur quelle fréquence. Le crayon d'une unité permet de la régler si elle est sous vos ordres.", 'Menu ☰ → team ORBAT: who is where, and on which frequency. The pencil on a unit lets you edit it if it is under your command.')),
        ],
      },
      {
        id: 'commander',
        title: x('Commandant', 'Commander'),
        steps: [
          s('command-chat', 'tab', x('Le canal Commandement', 'The Command channel'), x("Réservé aux commandants et aux capitaines : préparez la manœuvre sans encombrer le canal d'équipe.", 'Reserved for commanders and captains: plan the move without crowding the team channel.')),
          s('command-orders', 'channel', x("Commander toute l'équipe", 'Command the whole team'), x("Un ordre dans « Équipe » peut viser tous les groupes ; dans « Commandement », les capitaines ; dans « Privés », un seul homme.", 'An order in “Team” can reach every squad; in “Command”, the captains; in “Private”, one person.')),
          s('command-groups', 'groups', x('Choisir les groupes', 'Pick the squads'), x("Quand la discussion réunit plusieurs groupes sous vos ordres, « Ordre » demande lesquels : touchez-les, ou « Tous ». Les autres ne verront pas l'ordre.", 'When the conversation brings together several squads under you, “Order” asks which ones: tap them, or “All”. The others will not see the order.')),
          s('command-orders', 'acks', x('Suivre les accusés', 'Track acknowledgements'), x('Dans la discussion, sous chaque ordre, le nombre de « reçus ». Touchez-le pour voir qui manque.', 'In the conversation, under each order, the number of acknowledgements. Tap it to see who is missing.')),
          s('perks-wheel', 'drone', x('Lancer un perk', 'Launch a perk'), x('Appui long sur la carte → « Perks ». Le chiffre est le nombre d\'utilisations restantes. Le drone révèle les ennemis du cercle.', 'Long press on the map → “Perks”. The number is how many uses are left. The drone reveals enemies inside the circle.')),
          s('drone', 'chip', x('Suivre un perk', 'Track a perk'), x('Une pastille montre le temps restant. Les ennemis révélés apparaissent en rouge pour toute l\'équipe.', 'A chip shows the time left. Revealed enemies appear in red for the whole team.')),
          s('perks-wheel', 'jammer', x('Brouiller', 'Jam'), x("Le brouilleur neutralise les drones adverses dans sa zone. L'orga choisit les perks de chaque équipe.", 'The jammer disables enemy drones in its area. The organiser chooses which perks each team gets.')),
        ],
      },
      {
        id: 'marshal',
        title: x('Marshall (arbitre)', 'Marshal (referee)'),
        steps: [
          s('marshal', undefined, x('Vous voyez les deux camps', 'You see both sides'), x("Le Marshall entre avec un QR spécial de l'orga. Il n'a pas d'équipe et voit toute la carte.", 'The Marshal joins with a special QR code from the organiser. They have no team and see the whole map.')),
          s('marshal', 'whistle', x('Le sifflet', 'The whistle'), x("Il ouvre « Arbitrage ». L'enveloppe, au-dessus, donne les canaux Orga et Staff.", 'It opens the refereeing panel. The envelope above gives access to the Organiser and Staff channels.')),
          s('referee', 'visible', x('Être visible ou non', 'Visible or not'), x('Coché, les joueurs voient votre symbole « MP » sur leur carte.', 'When ticked, players see your “MP” symbol on their map.')),
          s('referee', 'pick', x('Noter un joueur', 'Rate a player'), x("Touchez un joueur ou une unité, écrivez un motif si besoin, puis « Bon point » ou « Avertissement ». L'orga garde la trace.", 'Tap a player or a unit, add a reason if needed, then give a good point or a warning. The organiser keeps a record.')),
        ],
      },
    ],
  },
  {
    id: 'map',
    title: x('Carte ouverte', 'Open map'),
    hint: x('La carte sans partie, seul ou entre amis', 'The map without a game, alone or with friends'),
    tours: [
      {
        id: 'solo',
        title: x('Utiliser la carte seul', 'Use the map on your own'),
        steps: [
          s('home', 'map', x('Ouvrir la carte', 'Open the map'), x("Depuis l'accueil. Ni compte, ni partie.", 'From the home screen. No account, no game.')),
          s('map', 'coords', x('Votre position', 'Your position'), x('Vos coordonnées et leur précision. Touchez-les pour changer de format (MGRS, degrés, UTM).', 'Your coordinates and their accuracy. Tap them to change format (MGRS, degrees, UTM).')),
          s('map-layers', 'basemaps', x('Changer de fond', 'Change the base map'), x('Bouton ▦ : plan, photo satellite, relief, ou OpenStreetMap en secours.', '▦ button: plan, satellite photo, relief, or OpenStreetMap as a backup.')),
          s('map-layers', 'terrain', x('Voir le relief', 'See the terrain'), x('« Relief 3D » : inclinez la carte avec deux doigts vers le haut. Ici aussi : la boussole et la grille MGRS.', '“3D terrain”: tilt the map with two fingers upwards. Also here: the compass and the MGRS grid.')),
          s('map-offline', 'download', x('Partir sans réseau', 'Go without network'), x('Bouton ▦ → « Carte hors ligne » : cadrez le terrain, choisissez le détail, téléchargez. À faire avant de partir.', '▦ button → “Offline map”: frame the field, choose the detail, download. Do it before you leave.')),
          s('map', 'night', x('Mode nuit', 'Night mode'), x("Écran rouge et sombre : il préserve votre vision de nuit et vous rend plus discret.", 'Dark red screen: it preserves your night vision and keeps you discreet.')),
        ],
      },
      {
        id: 'friends',
        title: x('Sortie rapide entre amis', 'Quick outing with friends'),
        steps: [
          s('map', 'invite', x('Inviter des amis', 'Invite friends'), x('Sur la carte, touchez le bouton doré.', 'On the map, tap the gold button.')),
          s('quick', 'nick', x('Vous présenter', 'Introduce yourself'), x('Votre pseudo, un indicatif si vous voulez, et votre rôle.', 'Your nickname, a callsign if you like, and your role.')),
          s('quick', 'create', x('Créer le groupe', 'Create the group'), x('Vous devenez commandant et un QR s\'ouvre : vos amis le scannent et apparaissent sur votre carte.', 'You become commander and a QR code opens: your friends scan it and appear on your map.')),
          s('quick', undefined, x('Les limites', 'The limits'), x("Une seule équipe, sans perks ni zones. Menu ☰ → « Terminer la sortie » efface tout ; sinon elle s'efface seule après 72 h.", 'One team only, no perks or zones. Menu ☰ → end the outing to erase everything; otherwise it is erased after 72 h.')),
        ],
      },
    ],
  },
];

export const TOURS = CATEGORIES.flatMap((c) => c.tours.map((tour) => ({ ...tour, category: c.id })));
