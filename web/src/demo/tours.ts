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
          s('soldier', 'column', x('La colonne de boutons', 'The button column'), x('À droite, de haut en bas : menu, messages et ordres, fond de carte, me suivre, orientation, réglages et alerte à l\'orga.', 'On the right, top to bottom: menu, messages and orders, base map, follow me, orientation, settings and organiser alert.')),
          s('soldier', 'status', x('Votre statut', 'Your status'), x("En bas à gauche : dites en un geste que vous êtes touché ou que vous demandez un médic. L'équipe le voit aussitôt.", 'Bottom left: tell your team in one tap that you are hit or need a medic. They see it at once.')),
          s('wheel', undefined, x('La roue', 'The wheel'), x("Un appui long sur la carte (clic droit à la souris) ouvre la roue : c'est par là qu'on pose un marqueur, qu'on dessine ou qu'on mesure.", 'A long press on the map (right-click with a mouse) opens the wheel: this is where you place markers, draw or measure.')),
        ],
      },
      {
        id: 'landscape',
        title: x('Téléphone couché et réglages', 'Landscape and settings'),
        steps: [
          s('soldier-wide', undefined, x('Tournez le téléphone', 'Turn the phone'), x("Couché, le téléphone montre plus de carte : l'encadré du joueur laisse la place à un bandeau fin.", 'In landscape the phone shows more map: the player box gives way to a thin bar.')),
          s('soldier-wide', 'strip', x("Le bandeau d'état", 'The status bar'), x("De gauche à droite : batterie, azimut avec le point cardinal, coordonnées, réseau, GPS, serveur et heure. Touchez les coordonnées pour changer de format.", 'Left to right: battery, azimuth with the cardinal point, coordinates, network, GPS, server and time. Tap the coordinates to change format.')),
          s('soldier-wide', 'lamps', x('Les pastilles', 'The lights'), x("Le satellite est le GPS, la prise le serveur. Vert : tout va bien ; ambre : en cours ; rouge : coupé. Touchez une icône pour le détail. Le logo Meshtastic s'ajoute si un module radio est relié.", 'The satellite is the GPS, the plug is the server. Green: all good; amber: in progress; red: cut off. Tap an icon for details. The Meshtastic logo appears when a radio module is connected.')),
          s('settings', 'groups', x('Les réglages de la carte', 'The map settings'), x("Le bouton ⚙ de la colonne. Tout est rangé en menus déroulants : unités, carte et marqueurs, bandeau, écran et batterie, langue. En ouvrir un referme l'autre.", 'The ⚙ button in the column. Everything is sorted into drop-down menus: units, map and markers, top bar, screen and battery, language. Opening one closes the other.')),
          s('settings-strip', 'choice', x('Choisir le contenu du bandeau', 'Choose what the bar shows'), x('Décochez ce qui ne vous sert pas. Tout décoché : plus de bandeau du tout.', 'Untick what you do not need. Nothing ticked: no bar at all.')),
        ],
      },
      {
        id: 'orbat',
        title: x("Comprendre l'ORBAT", 'Understanding the ORBAT'),
        steps: [
          s('team-orbat', undefined, x("L'organigramme de l'équipe", "The team's structure"), x("L'ORBAT (ordre de bataille) dit qui commande qui : le commandement en haut, puis les sections, les groupes et leurs hommes. Il change en direct chez tout le monde.", 'The ORBAT (order of battle) shows who commands whom: command at the top, then sections, squads and their members. It updates live for everyone.')),
          s('leader-menu', 'orbat', x('Où le trouver', 'Where to find it'), x("Menu ☰ → « ORBAT de l'équipe ». Tous les joueurs peuvent le lire ; seuls les chefs le modifient.", 'Menu ☰ → team ORBAT. Every player can read it; only leaders can change it.')),
          s('team-orbat', 'unit', x('Lire une unité', 'Read a unit'), x('Son symbole, son nom, son type et sa fréquence radio. Sa couleur se retrouve sur la carte.', 'Its symbol, name, type and radio frequency. Its colour is also used on the map.')),
          s('team-orbat', 'members', x('Les hommes', 'The members'), x("Sous l'unité : l'indicatif, le grade et la fonction de chacun. L'étoile ★ marque le chef.", "Below the unit: each member's callsign, rank and function. The ★ star marks the leader.")),
          s('soldier', undefined, x('Le lien avec la carte', 'The link with the map'), x("L'ORBAT décide du groupe affiché sur la carte, de la discussion « Escouade », et de qui reçoit les ordres. D'où l'intérêt d'être au bon endroit.", 'The ORBAT sets the squad shown on the map, the “Squad” conversation, and who receives orders. So it matters to be in the right place.')),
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
        title: x('Créer les équipes', 'Create the teams'),
        steps: [
          s('teams', 'name', x('Ajouter une équipe', 'Add a team'), x("« Équipes et grades » : un nom, une couleur, puis « Ajouter l'équipe ».", '“Teams and ranks”: a name, a colour, then add the team.')),
          s('teams', 'color', x('La couleur est pour vous', 'The colour is for you'), x('Elle ne sert que dans la console. Sur son téléphone, chaque joueur voit toujours son camp en bleu et le camp adverse en rouge.', 'It is only used in the console. On their phones, players always see their own side in blue and the enemy in red.')),
        ],
      },
      {
        id: 'orga-orbat',
        title: x("Construire l'ORBAT", 'Build the ORBAT'),
        steps: [
          s('orbat', 'unit', x("L'arbre de chaque équipe", "Each team's tree"), x('Onglet « ORBAT » : les sections, leurs groupes et les joueurs. Vous modifiez toutes les équipes.', 'ORBAT tab: sections, their squads and the players. You can edit every team.')),
          s('orbat-new', 'form', x('Créer une unité', 'Create a unit'), x("« + Ajouter l'unité » en bas d'une équipe : un nom, un type (section, groupe ou équipe de feu), puis « Créer ».", '“+ Add unit” at the bottom of a team: a name, a type (section, squad or fire team), then create it.')),
          s('orbat', 'add', x('Ajouter une sous-unité', 'Add a sub-unit'), x('« + Sous-unité » crée un groupe sous une section, ou une équipe de feu sous un groupe.', '“+ Sub-unit” creates a squad below a section, or a fire team below a squad.')),
          s('orbat-unit', 'name', x('Régler une unité', 'Set up a unit'), x('Touchez une unité pour ouvrir sa fiche : nom, type, symbole et couleur.', 'Tap a unit to open its form: name, type, symbol and colour.')),
          s('orbat-unit', 'radio', x('Sa fréquence radio', 'Its radio frequency'), x("Elle s'affiche dans l'ORBAT et à côté du groupe sur la carte.", 'It is shown in the ORBAT and next to the squad on the map.')),
          s('orbat-unit', 'leader', x('Nommer le chef', 'Appoint the leader'), x("Choisissez-le parmi les hommes de l'unité. Il reçoit le grade qui va avec : capitaine pour une section, chef de groupe sinon.", "Pick them from the unit's members. They get the matching rank: captain for a section, squad leader otherwise.")),
          s('orbat', 'grip', x('Déplacer', 'Move'), x("Glissez la poignée ⠿ d'un joueur, ou d'une unité entière, sur l'unité voulue.", 'Drag the ⠿ handle of a player, or of a whole unit, onto the unit you want.')),
          s('orbat-place', 'list', x('Sans glisser', 'Without dragging'), x("Touchez le nom d'un joueur, puis choisissez l'unité dans la liste.", "Tap a player's name, then pick the unit from the list.")),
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
          s('live-orders', 'form', x('Donner un ordre', 'Give an order'), x("« Ordres » : choisissez l'équipe, puis toute l'équipe ou une unité. L'ordre descend à tous ceux du dessous.", '“Orders”: choose the team, then the whole team or one unit. The order goes down to everyone below.')),
          s('live-orders', 'acks', x('Voir qui a reçu', 'See who got it'), x('Tous les ordres de la partie sont ici, ceux des chefs compris, avec leurs accusés de réception.', 'Every order of the game is here, including those from leaders, with their acknowledgements.')),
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
        title: x('Perks et drapeaux', 'Perks and flags'),
        steps: [
          s('perks', undefined, x('Accorder des perks', 'Grant perks'), x("« Perks » : dans la liste, cochez drone, brouilleur, satellite… pour chaque équipe. Touchez un perk pour régler le nombre d'utilisations, la recharge et les grades qui peuvent les lancer.", '“Perks”: in the list, tick drone, jammer, satellite… for each team. Tap a perk to set the number of uses, the cooldown and the ranks allowed to launch them.')),
          s('modes', 'mode', x('Activer un mode de jeu', 'Turn on a game mode'), x("« Modes de jeu » : capture de drapeaux, escorte, Ruée ou Battle Royale. L'interrupteur l'active pour les joueurs ; la case dit s'il est prêt ou ce qui manque.", '“Game modes”: flag capture, escort, Rush or Battle Royale. The switch turns it on for players; the box says whether it is ready or what is missing.')),
          s('flags', 'place', x('Poser les drapeaux', 'Place the flags'), x("Touchez ce bouton, puis la carte. Chaque drapeau a son QR, à imprimer et à fixer sur place : les joueurs le scannent pour le capturer.", 'Tap this button, then the map. Each flag has its own QR code to print and fix on site: players scan it to capture the flag.')),
        ],
      },
      {
        id: 'orga-missions',
        title: x('Préparer et suivre une mission', 'Prepare and follow a mission'),
        steps: [
          s('missions', 'create', x('Nouvelle mission', 'New mission'), x("Onglet « Missions ». Tant qu'elle n'est pas attribuée, les joueurs ne la voient pas.", 'Missions tab. Players do not see a mission until it is assigned.')),
          s('mission-brief', 'title', x('Le briefing', 'The briefing'), x('Un titre, une description, puis plus bas les phases, chacune avec ses photos et ses icônes.', 'A title, a description, then further down the phases, each with its photos and icons.')),
          s('mission-brief', 'point', x('Le lieu', 'The place'), x('Posez un point sur la carte : seuls les destinataires le verront.', 'Put a point on the map: only the recipients will see it.')),
          s('mission-send', 'target', x('À qui', 'To whom'), x('« Attribuer » : une équipe, son commandement, une unité ou un seul joueur.', '“Assign”: a team, its command, a unit or a single player.')),
          s('mission-send', 'launch', x('Quand', 'When'), x("À la main, à une heure donnée, après une autre mission, à la prise d'un drapeau ou à l'entrée dans une zone.", 'By hand, at a set time, after another mission, when a flag is taken or when a zone is entered.')),
          s('mission-follow', 'remind', x('Le suivi', 'Follow-up'), x("« Suivi » montre qui l'a lue. « Relancer » prévient ceux qui n'ont pas répondu.", 'The follow-up tab shows who has read it. You can remind those who have not answered.')),
          s('mission-follow', 'verdict', x('Le verdict', 'The verdict'), x("« Victoire » ou « Échec », avec les points donnés à l'équipe. La mission quitte alors le chat des joueurs.", "Success or failure, with the points given to the team. The mission then leaves the players' chat.")),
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
    hint: x('Entrer dans la partie, en sortir et la revoir', 'Get in, step away and watch it again'),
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
        id: 'games',
        title: x('Mes parties et replays', 'My games and replays'),
        steps: [
          s('soldier-menu', 'leave', x("S'absenter un moment", 'Step away for a while'), x('Menu ☰ → « Quitter la partie » propose deux choses différentes.', 'Menu ☰ → “Leave the game” offers two different things.')),
          s('leave', 'home', x("Aller à l'accueil", 'Go to the home screen'), x("Vous restez dans la partie, mais votre position n'est plus envoyée tant que vous n'y revenez pas.", 'You stay in the game, but your position is no longer sent until you come back.')),
          s('home', 'games', x('Mes parties', 'My games'), x("Depuis l'accueil : les parties en cours et celles qui sont finies.", 'From the home screen: running games and finished ones.')),
          s('games', 'enter', x('Revenir', 'Come back'), x('« Entrer » vous ramène dans la partie sans scanner de QR. Vous pouvez suivre deux parties à la fois.', '“Enter” brings you back into the game without scanning a QR code. You can be in two games at once.')),
          s('games-past', 'replay', x('Revoir une partie finie', 'Watch a finished game'), x("« Replay » s'ouvre dès que l'orga a terminé la partie.", '“Replay” becomes available as soon as the organiser ends the game.')),
          s('my-replay', 'view', x('Les deux camps', 'Both sides'), x("Vous voyez les déplacements de toutes les équipes. Les éléments réservés à l'orga n'y sont pas.", 'You see the movements of every team. Items reserved for the organiser are not included.')),
          s('games-past', 'save', x('La garder', 'Keep it'), x('Le serveur efface la partie à la date indiquée. « Enregistrer » garde le replay sur votre appareil.', 'The server erases the game on the date shown. Saving keeps the replay on your device.')),
        ],
      },
    ],
  },
  {
    id: 'soldier',
    title: x('Soldat', 'Soldier'),
    hint: x('Jouer, suivre les ordres et utiliser la carte', 'Play, follow orders and use the map'),
    tours: [
      {
        id: 'soldier',
        title: x('Les gestes de base', 'The basics'),
        steps: [
          s('soldier', 'follow', x('Me suivre', 'Follow me'), x('Garde la carte centrée sur vous. Faire glisser la carte arrête le suivi.', 'Keeps the map centred on you. Dragging the map stops following.')),
          s('soldier-status', 'hit', x('Vous êtes touché', 'You are hit'), x('Touchez votre statut en bas à gauche, puis « Touché ». Votre symbole porte une croix, l\'équipe le voit.', 'Tap your status at the bottom left, then “Hit”. Your symbol gets a cross and the team sees it.')),
          s('soldier-status', 'medic', x('Demander un médic', 'Ask for a medic'), x('« Médic demandé » : le médic sait où vous trouver. Revenez à « Vivant » une fois en jeu.', '“Medic needed”: the medic knows where to find you. Go back to “Alive” when you are in play again.')),
          s('wheel', 'enemy', x('Signaler un ennemi', 'Report an enemy'), x('Appui long à l\'endroit voulu, puis « Ennemi » : le marqueur est posé tout de suite pour l\'équipe.', 'Long press where you saw them, then “Enemy”: the marker is placed for the team at once.')),
          s('marker-wheel', 'units', x('Poser un autre marqueur', 'Place another marker'), x('Roue → « Marqueurs » : les catégories se déploient. Touchez celle du symbole voulu.', 'Wheel → “Markers”: the categories fan out. Tap the one you need.')),
          s('markers', 'panel', x('Choisir le symbole', 'Pick the symbol'), x('Touchez un symbole (ou cherchez-le), réglez ses options, puis « Poser ». Réglages de la carte → « Carte et marqueurs » → « Choix d\'un marqueur » ouvre cette liste directement.', 'Tap a symbol (or search for it), set its options, then place it. Map settings → “Choosing a marker” opens this list directly.')),
          s('chat', 'channels', x('Les canaux', 'Channels'), x("Bouton enveloppe, puis le cadre à droite de la ligne d'écriture. Parlez à toute l'équipe, à votre escouade, à l'orga, ou en privé.", 'Envelope button, then the frame right of the text line. Talk to the whole team, your squad, the organiser, or privately.')),
          s('chat', 'composer', x('Écrire vite', 'Write quickly'), x("Touchez un message rapide pour l'envoyer d'un geste, ou écrivez. Le repère à gauche joint votre position.", 'Tap a quick message to send it in one go, or type. The pin on the left attaches your position.')),
          s('chat', 'mission', x('Votre mission', 'Your mission'), x("Une mission reçue s'épingle ici. Touchez son titre pour les détails, puis « Bien reçu ». Le chef valide chaque phase et envoie le compte rendu.", 'A mission you receive is pinned here. Tap its title for details, then acknowledge it. The leader ticks each phase and sends the report.')),
          s('soldier-menu', 'leave', x('Quitter pour de bon', 'Leave for good'), x("Menu ☰ → « Quitter la partie », deux fois : vous disparaissez de la carte et il faudra un nouveau QR. Pour une simple pause, choisissez « Aller à l'accueil ».", 'Menu ☰ → “Leave the game”, twice: you vanish from the map and need a new QR code to return. For a short break, choose “Go to the home screen”.')),
        ],
      },
      {
        id: 'soldier-orders',
        title: x('Suivre son chef', 'Follow your leader'),
        steps: [
          s('order-alert', 'alert', x('Un ordre arrive', 'An order comes in'), x("Il s'affiche par-dessus la carte et le téléphone vibre.", 'It shows over the map and the phone vibrates.')),
          s('order-alert', 'ack', x('Bien reçu', 'Acknowledge'), x("Touchez « Bien reçu » : votre chef voit que vous l'avez lu.", 'Tap to acknowledge: your leader sees that you have read it.')),
          s('chat', 'mission', x('La mission du groupe', "The squad's mission"), x('Elle reste épinglée en haut des messages. Touchez son titre pour relire les phases.', 'It stays pinned at the top of the messages. Tap its title to read the phases again.')),
          s('placed', 'alert', x('Votre chef vous place', 'Your leader places you'), x('Quand il choisit une formation ou des secteurs de tir, vous êtes prévenu.', 'When they choose a formation or fire sectors, you are warned.')),
          s('placed', 'chip', x('Rejoindre sa place', 'Reach your place'), x('La distance et la direction de votre place, puis la direction à couvrir. Un symbole transparent la montre sur la carte.', 'The distance and direction to your place, then the direction to cover. A see-through symbol shows it on the map.')),
        ],
      },
      {
        id: 'tools',
        title: x('Les outils de la carte', 'Map tools'),
        steps: [
          s('wheel', 'measure', x('Mesurer', 'Measure'), x('Appui long sur la carte → « Mesure », puis touchez les points suivants.', 'Long press on the map → “Measure”, then tap the next points.')),
          s('measure', 'list', x('Distances et azimuts', 'Distances and bearings'), x("Chaque segment donne sa distance, son azimut et l'angle du virage.", 'Each leg gives its distance, bearing and turn angle.')),
          s('measure', 'profile', x('Le profil du terrain', 'The terrain profile'), x('« Profil » montre les montées et les descentes sur le trajet. Il faut du réseau.', '“Profile” shows the climbs and descents along the way. It needs network.')),
          s('route', 'go', x('Suivre un cheminement', 'Follow a route'), x("Roue → « Cheminement » : posez les points de passage dans l'ordre, puis « Partir ».", 'Wheel → “Route”: place the waypoints in order, then start.')),
          s('route-go', 'guide', x('Être guidé', 'Be guided'), x("Distance et azimut jusqu'au prochain point. Le téléphone vibre à chaque point franchi : inutile de garder l'œil dessus.", 'Distance and bearing to the next point. The phone vibrates at each point reached, so you can keep your eyes up.')),
          s('sight', 'panel', x('La ligne de vue', 'Line of sight'), x("Roue → « Ligne de vue » : en vert ce qu'on voit depuis ce point, en rouge ce que le relief cache. Ni les arbres ni les bâtiments ne comptent.", 'Wheel → “Line of sight”: green is visible from that point, red is hidden by the terrain. Trees and buildings are not taken into account.')),
          s('ally-wheel', 'distance', x('Retrouver un équipier', 'Find a teammate'), x('Touchez un allié sur la carte, puis « Distance ».', 'Tap a teammate on the map, then “Distance”.')),
          s('track', 'chip', x('Le suivre', 'Track them'), x('Sa distance et sa direction restent affichées et se mettent à jour en marchant.', 'Their distance and direction stay on screen and update as you walk.')),
        ],
      },
      {
        id: 'capture',
        title: x('Capturer un drapeau', 'Capture a flag'),
        steps: [
          s('flag-panel', undefined, x('Trouver le drapeau', 'Find the flag'), x("Si l'orga a activé ce mode, les drapeaux sont sur la carte : bleu pour votre camp, rouge pour l'adversaire. Touchez-en un.", 'If the organiser turned this mode on, flags are on the map: blue for your side, red for the enemy. Tap one.')),
          s('flag-panel', 'state', x('À qui est-il ?', 'Who holds it?'), x("La fenêtre dit qui le tient et s'il faut d'abord en prendre un autre. Sur la carte, une flèche montre cet ordre.", 'The window says who holds it and whether another one must be taken first. On the map, an arrow shows that order.')),
          s('flag-panel', 'capture', x('Le prendre', 'Take it'), x("Sur place, touchez « Capturer » et scannez le QR fixé au drapeau. Selon la partie, il faut ensuite rester dans la zone jusqu'à la fin du décompte.", 'On site, tap “Capture” and scan the QR code on the flag. Depending on the game, you then have to stay in the zone until the countdown ends.')),
        ],
      },
    ],
  },
  {
    id: 'leader',
    title: x('Chef de groupe', 'Squad leader'),
    hint: x('Ordres, ORBAT, formations et missions', 'Orders, ORBAT, formations and missions'),
    tours: [
      {
        id: 'leader',
        title: x('Ordres et invitations', 'Orders and invitations'),
        steps: [
          s('order-alert', 'ack', x('Recevoir un ordre', 'Receive an order'), x("Il arrive par-dessus la carte, avec une vibration. « Bien reçu » prévient votre chef que vous l'avez lu.", 'It pops up over the map, with a vibration. Acknowledging tells your leader you have read it.')),
          s('orders', 'channel', x('Donner un ordre', 'Give an order'), x('Dans les messages, choisissez la discussion : l\'ordre ira aux hommes de votre groupe qui la lisent, même dans « Équipe ».', 'In messages, choose the conversation: the order goes to the members of your own squad reading it, even in “Team”.')),
          s('orders', 'give', x('« Ordre » au lieu d\'« Envoyer »', '“Order” instead of “Send”'), x('Écrivez, joignez votre position si utile, puis touchez « Ordre » : chacun devra répondre « Bien reçu ».', 'Type it, attach your position if useful, then tap “Order”: everyone will have to acknowledge it.')),
          s('command-orders', 'acks', x('Qui a répondu ?', 'Who has answered?'), x("Sous l'ordre, dans la discussion : le nombre de « reçus ». Touchez-le pour voir qui manque.", 'Under the order, in the conversation: the number of acknowledgements. Tap it to see who is missing.')),
          s('leader-menu', 'invite', x('Faire entrer un joueur', 'Bring a player in'), x('Menu ☰ → « Inviter » : générez un QR pour votre groupe, à faire scanner sur votre téléphone.', 'Menu ☰ → “Invite”: generate a QR code for your squad and have it scanned from your phone.')),
          s('leader-invite', 'level', x('À un grade inférieur', 'At a lower rank'), x('Un chef invite seulement dans sa branche, et à un grade inférieur au sien.', 'A leader can only invite into their own branch, at a rank below their own.')),
        ],
      },
      {
        id: 'leader-orbat',
        title: x("L'ORBAT de son groupe", "Your squad's ORBAT"),
        steps: [
          s('leader-menu', 'orbat', x("Ouvrir l'ORBAT", 'Open the ORBAT'), x("Menu ☰ → « ORBAT de l'équipe ».", 'Menu ☰ → team ORBAT.')),
          s('team-orbat', 'mine', x('Votre groupe', 'Your squad'), x('Le crayon marque les unités que vous pouvez régler : la vôtre et celles du dessous. Touchez son nom.', 'The pencil marks the units you can set up: yours and those below it. Tap its name.')),
          s('leader-unit', 'radio', x('Régler sa fréquence', 'Set its frequency'), x("Changez le nom, la fréquence, le symbole ou la couleur. Toute l'équipe le voit après « Enregistrer ».", 'Change the name, frequency, symbol or colour. The whole team sees it once saved.')),
          s('leader-new', 'form', x('Créer une équipe de feu', 'Create a fire team'), x("« + Sous-unité », par exemple pour un binôme d'appui. Glissez ensuite vos hommes dedans par la poignée ⠿.", '“+ Sub-unit”, for example for a support pair. Then drag your members into it by the ⠿ handle.')),
          s('ally-wheel', 'details', x('Depuis la carte', 'From the map'), x('Touchez un de vos hommes, puis « Détails ».', 'Tap one of your members, then “Details”.')),
          s('member-card', 'role', x('Changer sa fonction', 'Change their function'), x("Médic, mitrailleur, tireur d'élite… Son symbole change, et sa place dans les formations aussi.", 'Medic, machine gunner, sniper… Their symbol changes, and so does their place in formations.')),
        ],
      },
      {
        id: 'formations',
        title: x('Formations et secteurs de tir', 'Formations and fire sectors'),
        steps: [
          s('self-wheel', 'formation', x('Ouvrir sa roue', 'Open your own wheel'), x('Touchez votre propre symbole sur la carte, puis « Formation ». Il faut au moins un équipier en jeu dans votre groupe.', 'Tap your own symbol on the map, then “Formation”. You need at least one squad member in play.')),
          s('formation-wheel', 'wedge', x('Choisir la forme', 'Pick the shape'), x('En ligne, en colonne, en V, V inversé ou en L.', 'Line, column, vee, wedge or L-shape.')),
          s('spacing-wheel', 'ten', x("Choisir l'écart", 'Pick the spacing'), x('De 5 à 30 m entre deux hommes.', 'From 5 to 30 m between two members.')),
          s('stance', undefined, x('Chacun a sa place', 'Everyone gets a place'), x('Des symboles transparents montrent où aller, selon la fonction de chacun. Vos hommes sont prévenus et leur téléphone les guide.', "See-through symbols show where to go, based on each member's function. Your squad is warned and their phones guide them.")),
          s('stance', 'bar', x('Suivre la mise en place', 'Watch them fall in'), x('Combien sont en place, et la direction du front. En marchant, le dispositif suit votre route.', 'How many are in place, and the direction of the front. As you walk, the formation follows your heading.')),
          s('stance', 'turn', x('Tourner', 'Turn'), x('Les flèches tournent le dispositif de 45° à gauche ou à droite.', 'The arrows turn the formation 45° left or right.')),
          s('self-wheel', 'sector', x('Secteurs de tir', 'Fire sectors'), x("À l'arrêt, « Secteur » répartit vos hommes autour de vous.", 'When halted, “Sector” spreads your squad around you.')),
          s('sector', 'bar', x('Chacun couvre une direction', 'Everyone covers a direction'), x('Les cônes montrent qui surveille quoi, sans se tirer dessus.', 'The cones show who watches what, without covering a teammate.')),
          s('stance', 'quit', x('Lever le dispositif', 'End it'), x('« Quitter » efface les places, chez vous et chez vos hommes.', '“Quit” clears the places, for you and for your squad.')),
        ],
      },
      {
        id: 'leader-mission',
        title: x('Mener une mission', 'Lead a mission'),
        steps: [
          s('mission-new', 'card', x('Une mission pour votre groupe', 'A mission for your squad'), x("Une alerte vous prévient. Elle s'épingle en haut de la discussion « Escouade » ; une mission pour toute l'équipe, dans « Équipe ».", 'An alert warns you. It is pinned at the top of the “Squad” conversation; a mission for the whole team, in “Team”.')),
          s('mission-new', 'ack', x('Accuser réception', 'Acknowledge'), x("« Bien reçu » dit à l'orga que vous l'avez lue. Puis touchez le titre pour l'ouvrir.", 'This tells the organiser you have read it. Then tap the title to open it.')),
          s('mission-place', 'map', x('Où aller', 'Where to go'), x('« Voir sur la carte » vous amène au point de la mission.', 'This takes you to the mission point on the map.')),
          s('mission-phase', 'done', x('Valider une phase', 'Complete a phase'), x('Quand elle est faite, touchez « Phase faite » : la suivante apparaît. Seul le chef le peut.', 'Once it is done, mark it: the next one appears. Only the leader can do this.')),
          s('mission-report', 'form', x('Rendre compte', 'Report back'), x("« Compte rendu à l'orga » : quelques mots, des photos et votre position. L'orga donne ensuite son verdict.", 'Report to the organiser: a few words, photos and your position. The organiser then gives a verdict.')),
        ],
      },
    ],
  },
  {
    id: 'commander',
    title: x('Commandant et capitaine', 'Commander and captain'),
    hint: x("Organiser l'équipe, donner les ordres, préparer le plan", 'Organise the team, give orders, prepare the plan'),
    tours: [
      {
        id: 'commander-orbat',
        title: x("L'ORBAT de son équipe", "Your team's ORBAT"),
        steps: [
          s('cmd-orbat', undefined, x("Toute l'équipe est à vous", 'The whole team is yours'), x("Menu ☰ → « ORBAT de l'équipe ». Le commandant modifie tout ; un capitaine, sa section et ses groupes.", 'Menu ☰ → team ORBAT. A commander can change everything; a captain, their section and its squads.')),
          s('cmd-new', 'form', x('Créer une unité', 'Create a unit'), x("En bas de la liste, « + Ajouter l'unité ». Sous une unité, « + Sous-unité ».", 'At the bottom of the list, “+ Add unit”. Below a unit, “+ Sub-unit”.')),
          s('cmd-orbat', 'grip', x('Déplacer un joueur', 'Move a player'), x('Glissez sa poignée ⠿ sur un autre groupe. Il se reconnecte quelques secondes, puis arrive dans sa nouvelle escouade.', 'Drag their ⠿ handle onto another squad. They reconnect for a few seconds, then land in their new squad.')),
          s('cmd-place', 'list', x('Sans glisser', 'Without dragging'), x("Touchez son nom, puis choisissez l'unité dans la liste.", 'Tap their name, then pick the unit from the list.')),
          s('cmd-unit', 'leader', x('Nommer un chef', 'Appoint a leader'), x("Touchez l'unité, puis « Chef ». Il reçoit le grade et peut aussitôt donner des ordres à son groupe.", 'Tap the unit, then “Leader”. They get the rank and can give orders to their squad right away.')),
          s('cmd-unit', 'radio', x('La fréquence de chacun', "Everyone's frequency"), x("Notez-la ici : elle s'affiche dans l'ORBAT et sur la carte.", 'Write it here: it shows in the ORBAT and on the map.')),
        ],
      },
      {
        id: 'commander',
        title: x('Ordres et commandement', 'Orders and command'),
        steps: [
          s('command-chat', 'tab', x('Le canal Commandement', 'The Command channel'), x("Réservé aux commandants et aux capitaines : préparez la manœuvre sans encombrer le canal d'équipe.", 'Reserved for commanders and captains: plan the move without crowding the team channel.')),
          s('command-orders', 'channel', x("Commander toute l'équipe", 'Command the whole team'), x("Un ordre dans « Équipe » peut viser tous les groupes ; dans « Commandement », les capitaines ; dans « Privés », un seul homme.", 'An order in “Team” can reach every squad; in “Command”, the captains; in “Private”, one person.')),
          s('command-groups', 'groups', x('Choisir les groupes', 'Pick the squads'), x("Quand la discussion réunit plusieurs groupes sous vos ordres, « Ordre » demande lesquels : touchez-les, ou « Tous ». Les autres ne verront pas l'ordre.", 'When the conversation brings together several squads under you, “Order” asks which ones: tap them, or “All”. The others will not see the order.')),
          s('command-orders', 'acks', x('Suivre les accusés', 'Track acknowledgements'), x('Dans la discussion, sous chaque ordre, le nombre de « reçus ». Touchez-le pour voir qui manque.', 'In the conversation, under each order, the number of acknowledgements. Tap it to see who is missing.')),
        ],
      },
      {
        id: 'commander-perks',
        title: x('Lancer les perks', 'Launch perks'),
        steps: [
          s('perks-wheel', 'drone', x('Lancer un perk', 'Launch a perk'), x('Appui long sur la carte → « Perks ». Le chiffre est le nombre d\'utilisations restantes. Le drone révèle les ennemis du cercle.', 'Long press on the map → “Perks”. The number is how many uses are left. The drone reveals enemies inside the circle.')),
          s('drone', 'chip', x('Suivre un perk', 'Track a perk'), x('Une pastille montre le temps restant. Les ennemis révélés apparaissent en rouge pour toute l\'équipe.', 'A chip shows the time left. Revealed enemies appear in red for the whole team.')),
          s('perks-wheel', 'jammer', x('Brouiller', 'Jam'), x("Le brouilleur neutralise les drones adverses dans sa zone. L'orga choisit les perks de chaque équipe.", 'The jammer disables enemy drones in its area. The organiser chooses which perks each team gets.')),
        ],
      },
      {
        id: 'commander-plan',
        title: x('Préparer un plan (Sandbox)', 'Prepare a plan (Sandbox)'),
        steps: [
          s('leader-menu', 'sandbox', x("Une carte pour s'entraîner", 'A map to plan on'), x('Menu ☰ → « Sandbox » : dessinez votre plan sans rien montrer sur la carte de la partie.', 'Menu ☰ → “Sandbox”: draw your plan without showing anything on the game map.')),
          s('sandbox-new', 'orbat', x('Choisir les invités', 'Choose who joins'), x("Donnez un nom au plan, cochez vos chefs dans l'ORBAT, puis « Ouvrir le sandbox ».", 'Name the plan, tick your leaders in the ORBAT, then open the sandbox.')),
          s('sandbox-map', undefined, x('Dessiner à plusieurs', 'Draw together'), x('Le cadre jaune rappelle que vous êtes dans le sandbox. La partie reste visible en transparence et continue de recevoir votre position.', 'The yellow frame reminds you that you are in the sandbox. The game stays visible in the background and still receives your position.')),
          s('sandbox-map', 'plan', x('Gérer le sandbox', 'Manage the sandbox'), x("Le crayon ouvre les participants, les autorisations, les plans gardés et l'impression.", 'The pencil opens the participants, permissions, saved plans and printing.')),
          s('sandbox-panel', 'back', x('Revenir à la partie', 'Return to the game'), x("MapLink vous demande alors ce qu'il faut emporter.", 'MapLink then asks what you want to bring along.')),
          s('sandbox-import', 'list', x('Importer le plan', 'Import the plan'), x('Cochez les tracés utiles : ils passent sur la carte de la partie, pour votre équipe.', 'Tick the drawings you need: they move to the game map, for your team.')),
        ],
      },
    ],
  },
  {
    id: 'marshal',
    title: x('Marshall (arbitre)', 'Marshal (referee)'),
    hint: x('Voir les deux camps et noter les joueurs', 'See both sides and rate players'),
    tours: [
      {
        id: 'marshal',
        title: x('Arbitrer une partie', 'Referee a game'),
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
          s('map-layers', 'terrain', x('Voir le relief', 'See the terrain'), x('« Relief 3D » : inclinez la carte avec deux doigts vers le haut. « Relief en couleur » : bleu en bas, brun en haut. Ici aussi : la boussole et la grille MGRS.', '“3D terrain”: tilt the map with two fingers upwards. “Colour terrain”: blue is low, brown is high. Also here: the compass and the MGRS grid.')),
          s('map-offline', 'download', x('Partir sans réseau', 'Go without network'), x('Bouton ▦ → « Carte hors ligne » : cadrez le terrain, choisissez le détail, téléchargez. À faire avant de partir.', '▦ button → “Offline map”: frame the field, choose the detail, download. Do it before you leave.')),
          s('map', 'settings', x('Mode nuit', 'Night mode'), x("Bouton ⚙ → « Carte et marqueurs » → « Mode nuit ». Écran rouge et sombre : il préserve votre vision de nuit et vous rend plus discret. Unités et marqueurs gardent leurs couleurs, atténuées.", '⚙ button → “Map and markers” → “Night mode”. Dark red screen: it preserves your night vision and keeps you discreet. Units and markers keep their colours, dimmed.')),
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
      {
        id: 'sandbox',
        title: x('Sandbox : préparer à plusieurs', 'Sandbox: plan together'),
        steps: [
          s('home', 'sandbox', x("Depuis l'accueil", 'From the home screen'), x('« Sandbox » : une carte pour préparer un plan, sans compte et sans partie.', '“Sandbox”: a map to prepare a plan, with no account and no game.')),
          s('sandbox-home', 'create', x("L'ouvrir", 'Open it'), x('Votre pseudo, un nom de plan si vous voulez, puis « Ouvrir le sandbox ». Invitez ensuite qui vous voulez par lien ou QR.', 'Your nickname, a plan name if you like, then open the sandbox. Then invite anyone by link or QR code.')),
          s('sandbox-map', 'plan', x('Le crayon', 'The pencil'), x('On dessine avec la même roue que dans une partie. Le crayon ouvre tout le reste.', 'You draw with the same wheel as in a game. The pencil opens everything else.')),
          s('sandbox-rights', 'rights', x('Ce que les invités peuvent faire', 'What guests can do'), x('Touchez une option pour la bloquer ou la permettre à tous les invités.', 'Tap an option to block or allow it for all guests.')),
          s('sandbox-panel', 'print', x('Imprimer', 'Print'), x("« Imprimer la carte » prépare des feuilles à l'échelle, avec quadrillage et coordonnées.", 'Printing prepares sheets to scale, with a grid and coordinates.')),
          s('print', 'sheets', x('Choisir les feuilles', 'Pick the sheets'), x("Réglez le format et l'échelle, touchez les feuilles voulues, puis « Télécharger le PDF ».", 'Set the paper size and scale, tap the sheets you want, then download the PDF.')),
          s('sandbox-panel', undefined, x('Garder son plan', 'Keep your plan'), x("Le sandbox s'efface après quelques jours. Dans « Plans », gardez votre travail sur l'appareil ou exportez-le en fichier.", 'The sandbox is erased after a few days. Under “Plans”, keep your work on the device or export it as a file.')),
        ],
      },
    ],
  },
];

export const TOURS = CATEGORIES.flatMap((c) => c.tours.map((tour) => ({ ...tour, category: c.id })));
