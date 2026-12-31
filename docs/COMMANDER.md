# Commandant IA : installer et s'en servir (Windows)

Un ou deux commandants joués par une IA, un par équipe. Ils lisent le chat de leur équipe, répondent, donnent des ordres aux unités et
posent des marqueurs dans MapLink, comme un joueur de grade Commandant. Tout tourne sur le PC de l'orga : l'IA (Ollama) est gratuite,
rien n'est à ouvrir sur la box, et la web app ne s'ouvre que sur ce PC. Pourquoi c'est fait ainsi : D145 dans
[DECISIONS.md](DECISIONS.md).

## 1. Installer (une seule fois)

1. **Node.js 22** ou plus récent : [nodejs.org](https://nodejs.org), version LTS.
2. **Ollama** : [ollama.com/download](https://ollama.com/download). Il démarre avec Windows (icône près de l'horloge).
3. **Le modèle**, selon la mémoire de la carte graphique. Dans PowerShell :

   | Carte graphique | Commande |
   |---|---|
   | 22 Go et plus | `ollama pull qwen3.8:27b-q4_K_M` |
   | 15 à 21 Go | `ollama pull gpt-oss:20b` |
   | 11 à 14 Go | `ollama pull gemma4:12b` |
   | moins, ou pas de carte NVIDIA | `ollama pull qwen3.5:4b` |

   Seuls `qwen3.8:27b-q4_K_M` et `gemma4:26b-a4b-it-qat` ont été essayés en partie simulée. Qwen comprend nettement mieux, mais répond
   environ quatre fois plus lentement ; Gemma se choisit dans « Cerveau » si le délai gêne. Les autres sont des conseils : essayez-les avant le jour J.
   Qwen occupe environ 18 Go de la carte : fermez les jeux, sinon il devient très lent.
4. **Le programme**, dans le dossier du dépôt : `npx -y npm@11 install`. À refaire après chaque mise à jour (`git pull`).

Réglages facultatifs : copier `commander/.env.example` en `commander/.env`. Ce fichier ne part jamais dans git.

## 2. Lancer

```powershell
npm run commander
```

Puis ouvrir <http://127.0.0.1:4100>. La fenêtre PowerShell doit rester ouverte ; `Ctrl+C` arrête tout. Au lancement suivant, les
commandants reprennent leur place dans la partie. Empêchez le PC de se mettre en veille pendant le jeu.

## 3. Faire rejoindre un commandant

1. Console de MapLink → la partie → « Invitations » → « Nouvelle invitation » : l'équipe, sans unité, grade **Commandant**, un seul usage.
2. Vérifiez que la partie a une zone de type « zone de jeu », ou au moins une emprise. Sans l'une des deux, l'IA ne donne aucun lieu.
3. Commandant IA → « Commandants » : l'adresse du serveur MapLink, le lien d'invitation, un indicatif (« Faucon »), « Rejoindre la partie ».
4. Même chose pour l'autre équipe si vous voulez deux commandants. Un seul suffit.

Le terrain (IGN et relief) est alors téléchargé et analysé, puis gardé sur le PC. Faites-le **la veille** : il resservira sans ces services.

## 4. Préparer

- **Bâtiments** : tous sont interdits au départ. Cliquez ceux où l'on peut entrer (vert), ou entourez-en plusieurs. Vos choix valent pour les
  deux camps, restent sur ce PC et resservent à chaque partie au même endroit.
- **Comportement** : style, caractère, façon de parler, et rôle inspiré d'une personne. La fiche proposée peut contenir des erreurs :
  relisez-la, c'est votre version qui fait foi.

  | Style | Ce qu'il fait de ses unités |
  |---|---|
  | Défensif | la moitié tient une position de défense ou d'appui, le reste en réserve ; laisse venir |
  | Offensif | tout le monde sur le même point : une unité fixe, les autres débordent |
  | Résistant | un tiers observe, caché ; le reste à couvert ; pas d'assaut |
  | Guérilla | les deux tiers en embuscade, tir court puis repli vers un regroupement |

- **Scénario** : « Il sait » (briefing, règles, objectifs), « Il ignore » (vos notes, jamais envoyées à l'IA tant que vous ne les révélez pas),
  « Il croit à tort » (jamais sur la sécurité).
- **Zone de combat** (rubrique Initiatives) : choisissez une zone tracée dans la console de MapLink et visible de cette équipe. Le commandant
  n'envoie alors personne en dehors, sauf vers une réapparition ou une zone neutre. Il peut toujours y noter un ennemi vu plus loin. Zone
  supprimée : il reprend tout le terrain. Sans zone de jeu ni emprise, elle sert aussi de limites.
- **Initiatives** : temps entre deux points de situation, et durée de vie d'un contact non confirmé.

**Vos unités et vos hommes.** L'IA lit l'ORBAT de MapLink en direct : niveau (section, groupe, équipe de feu), icône de l'unité, chef, effectif en
jeu, et rôle de chaque joueur. Changer une icône ou un rôle pendant la partie suffit. Elle en tire l'emploi :

| Icône ou rôle | Emploi |
|---|---|
| Medic | derrière l'unité engagée, jamais à l'assaut |
| Reco, éclaireur | part devant et observe |
| Tireur d'élite | observation ou appui, de loin |
| Mitrailleur | son unité est choisie pour l'appui |
| Radio, commandement | à couvert, en retrait |
| Drone | loin derrière ; il regarde avant qu'on avance |
| Génie | prépare et tient une défense, couvert par une autre unité |

Deux équipes de feu d'un même groupe se couvrent l'une l'autre. Une unité de deux hommes ou moins n'attaque pas seule. Plus l'ORBAT est juste,
meilleurs sont les ordres : un medic laissé « fusilier » est employé comme un fusilier.

**Modes de jeu.** Rien à régler : il lit les règles, le score et les objectifs que MapLink montre à son équipe.

| Mode | Ce qu'il en fait |
|---|---|
| Drapeaux | Sait lesquels sont prenables, verrouillés ou liés à un autre ; rappelle le QR code et le temps à tenir ; suit le score |
| Ruée | Attaque ou défend le secteur actif, en nombre, et se replie sur le suivant s'il tombe |
| Escorte | Protège l'escorté d'étape en étape, ou tient les étapes s'il est en face |
| Battle Royale | N'envoie personne hors de la zone ni là où elle va se fermer ; se déclare hors jeu quand tous ses hommes le sont |

Avec « Plan de mission », une étape de prise n'est finie qu'une fois l'objectif pris. Un objectif perdu fait refaire le plan.

**Ordres reçus.** Un ordre de MapLink donné à toute son équipe ou à son unité (par l'orga ou l'autre commandant) est accusé tout de suite, puis exécuté.
Un ordre écrit dans le chat (« Vautour, envoyez Bravo au moulin ») reçoit un « reçu » avec sa décision. Il garde les six derniers ordres pendant deux heures,
en tient compte dans ses décisions et refait son plan s'ils changent la manœuvre. L'orga passe avant l'autre commandant ; la demande d'un simple joueur est suivie
si elle sert la mission. En Muet, rien n'est lu ni accusé.

**Perks.** Actifs d'office, dans tous les modes et même sans mode ; la case « Perks » d'Initiatives les coupe. L'orga doit en avoir accordé à l'équipe, pour le grade Commandant. Lancer un perk, c'est l'acheter : si
l'économie est active, son prix part des points de commandement. Il ne peut dépasser ni le nombre d'utilisations, ni le délai entre deux. En
Validation, chaque perk attend votre clic.

| Lancé sans attendre l'IA | Quand |
|---|---|
| Verrou de drapeau | Drapeau à nous menacé : alarme, ennemi vu à moins de 120 m, prise en cours (elle est annulée) |
| Alarme de drapeau | Drapeau à nous sans personne à moins de 50 m, s'il reste de quoi payer un verrou |
| Drone | Ennemi signalé et situé depuis moins de 2 min, une fois toutes les 5 min au plus |

Pour les autres (satellite, brouilleur, interception radio), l'IA choisit d'après les conseils que le code lui donne.

**Fatigue.** Le programme estime la fatigue de chaque joueur d'après ses positions : distance, montée (100 m de montée comptent comme 1 km), course,
et charge du mitrailleur. Le repos la fait baisser, d'épuisé à frais en une heure et demie. 12 km d'effort font 100 %. À partir de 60 %, l'unité est dite
fatiguée : l'IA cherche à la faire relever par une unité nettement plus fraîche et ne l'envoie plus à l'assaut. C'est une estimation sur les
déplacements seuls, pas une mesure de santé : un joueur qui se dit fatigué a raison. Seul le total est gardé sur le PC, sans les positions.

**Avec un commandant humain dans la même équipe.** C'est l'ORBAT de MapLink qui partage :

- **ORBAT séparé.** Dans la console, placez l'IA dans son groupe (ou sa section) et l'humain dans le sien. Chacun a son unité et tout ce qu'il y a
  dessous. L'IA ne donne d'ordre qu'aux siennes ; une unité placée sous aucun des deux n'est pas à elle. Pour une aide, elle s'adresse à
  l'humain dans le canal « commandement ».
- **ORBAT commun** (aucun des deux n'a de groupe). L'IA peut employer toutes les unités, mais chacun de ses ordres attend votre clic, même en Autonome.
- **Un ordre de l'humain tient 20 minutes.** L'IA n'y revient pas. Il peut lui rendre l'unité avant (« Faucon, prenez Bravo »), et vous aussi, par
  une consigne qui nomme l'unité.
- **L'IA annonce ses ordres** à l'humain dans le canal « commandement ».

**Limite.** MapLink ne montre pas à un commandant les ordres donnés par un autre avec le bouton « Ordre ». L'IA ne connaît donc que ceux que l'humain écrit
aussi dans le chat (« Bravo, tenez le pont »). Avec un ORBAT séparé, cela ne gêne presque pas : elle ne touche pas à ses unités.

**Météo et lumière.** Rien à régler : dès qu'un commandant rejoint une partie qui a une zone de jeu ou une emprise, il connaît le temps du lieu
([Open-Meteo](https://open-meteo.com/), relevé toutes les 10 min) et les prochaines heures. Jour, nuit et lune sont calculés sur ce PC, même sans
Internet. Le panneau « Météo et lumière » montre ce qu'il sait.

| Conditions | Ce qu'il fait |
|---|---|
| La nuit tombe (40 min avant) ou il fait nuit | Demande une fois à chaque chef : lampes, vision nocturne, thermique, ou rien ? |
| Une unité répond « on a deux NVG », « négatif » | Le retient et lui donne son rôle : éclairer, bonds courts, ou tenir sur place |
| Nuit sombre, unité sans rien pour y voir | Le code refuse de lui donner un ordre d'assaut |
| Matériel inconnu | Le demande avant d'envoyer l'unité quelque part |
| Orage ou rafales de 65 km/h prévus dans les 2 h | Prévient l'équipe **et l'orga**. Il n'arrête pas la partie : c'est à vous de décider |
| Brouillard, forte pluie, neige, chaleur, froid | Le dit une fois, puis adapte ses ordres (drone, bruit, pentes, relèves) |
| Soleil bas | Conseille d'attaquer avec le soleil dans le dos |

- **Clé d'API** : inutile pour un usage non commercial. Avec un abonnement Open-Meteo, écrivez-la dans `commander/.env`, ligne `WEATHER_API_KEY=`, puis
  relancez. Une clé d'un autre service ne marche pas.
- Seul part vers Open-Meteo un point arrondi au kilomètre : ni joueur, ni nom, ni partie.
- Ces annonces partent sans clic, même en Validation, mais jamais en Muet ni avant le début de la partie.

**Procédures militaires.** L'IA s'appuie sur dix fiches courtes : pris à partie, décrocher, embuscade, tenir, attaquer, interdire, reconnaître,
appuyer, se déplacer, bien commander. Le code lui donne celle que la demande appelle (« Prenez le hameau » → attaquer), sinon celles de son
style. Sept autres fiches lui apprennent à raisonner en chef de poste de commandement :

| Vous demandez | Elle répond |
|---|---|
| « Quel est votre plan ? » | Mon plan, le risque, ce qu'on fait s'il arrive |
| « Que va faire l'ennemi ? » | Une estimation : le plus probable, le plus dangereux, la parade |
| « Où en est-on ? », et les points automatiques | Ce qui est sûr, ce qui est signalé, ce qu'il faut savoir |
| « Je reviens, faites-moi un topo » | But, nous, ennemi, en cours, à décider |
| « Alpha est sous le feu, ils sont trop nombreux ! » | Deux ordres courts : tenir ou décrocher, et qui vient couvrir |
| « Vos ordres ? » | Des ordres qui disent leur but et quoi faire en cas d'imprévu |

Rien à régler ; elles sont dans `commander/src/tactics.ts`. Ce sont des résumés adaptés à l'airsoft, sans armement ni explosifs, tirés de
manuels publics :

- [Précis de tactique générale](https://www.terre.defense.gouv.fr/sites/default/files/ccf/RFT%203-2-1%20-%20Pr%C3%A9cis%20de%20tactique%20g%C3%A9n%C3%A9rale%202022.pdf),
  RFT 3.2.1, armée de Terre, 2022 ;
- [TTA 150 titre IV, Le combat PROTERRE en milieu ouvert](https://cdn.shopify.com/s/files/1/0024/4963/7442/files/TTA150TIVPROTERRE2012.pdf),
  armée de Terre, 2012 (copie hébergée par un tiers) ;
- [Ranger Handbook](https://www.atu.edu/rotc/docs/3_21-76_Ranger_HB.pdf), SH 21-76, US Army, 2000 (une édition plus récente existe) ;
- [FT-05, L'exercice du commandement en opérations pour les chefs tactiques](https://www.terre.defense.gouv.fr/sites/default/files/ccf/FT-05%20-%20l%20exercice%20du%20commandement%20en%20ope%CC%81rations%20pour%20les%20chefs%20tactiques%20-%20Octobre%202010.pdf),
  armée de Terre, 2010 ;
- [MCDP 6, Command and Control](https://irp.fas.org/doddir/usmc/mcdp6/toc.htm), US Marine Corps, 1996 (copie de la FAS) ;
- [CALL Newsletter 95-7, Tactical Operations Center](https://www.globalsecurity.org/military/library/report/call/call_95-7_sec4.htm), US Army, 1995
  (copie de GlobalSecurity).

## 5. Pendant la partie

| Mode | Effet |
|---|---|
| Muet | ne dit rien et ne lit rien, sauf une urgence réelle |
| Validation (au départ) | parle seul ; chaque ordre et marqueur attend « Valider » |
| Autonome | agit seul ; les contrôles du code restent les mêmes |

- « Couper les IA », en haut, les fait taire toutes. Après un redémarrage ou un changement de partie, un commandant
  Autonome repasse en Validation.
- Le journal dit ce que l'IA a reçu, décidé, envoyé, et ce qui a été refusé et pourquoi. « Donner une consigne au commandant » lui parle
  directement.
- « Mémoire de l'événement » : consignes, ordres, signalements, comptes rendus, pertes et drapeaux s'y notent seuls, avec l'heure ; l'IA les
  résume tous les quarts d'heure environ et les relit avant chaque décision. Un joueur peut demander « fais-nous le bilan ». Elle reste dans
  `commander/data`, sur ce PC, et s'efface quand le commandant quitte la partie ou change d'équipe. En Muet, rien n'est noté.
- Vous jouez ? « Masquer » le camp adverse, et passez-le en Autonome : ses ordres attendraient sinon un clic que vous ne voyez pas.

**À dire aux joueurs**
- Pour lui parler : son indicatif, ou « QG, », « Commandement, », « PC, » en s'adressant à lui, dans « Équipe » (« on est au QG » ne l'appelle pas), une question dans « Commandement », ou un message privé. **Il ne lit pas le canal d'une unité.**
- Un seul téléphone pour toute la squad ? Le commandant demande en privé au chef combien vous êtes en tout : répondez « 8 en tout, 1 medic,
  munitions pleines ». Si l'effectif change : « on n'est plus que 5 ». Le joueur qui tient l'application doit être dans sa squad sur MapLink.
- Vos repères (objectif, poste, patrouille, itinéraire, axe) ne sont visibles que de votre squad. Ennemis, dangers, regroupements et zones
  restent visibles de toute l'équipe. Arrivé dans la squad après un ordre ? Demandez « marque la carte ».
- Pour signaler un indice : « je vois une lumière à 300 m, azimut 276 » dans « Équipe », sans l'appeler. Le point est calculé depuis **la position
  du joueur sur la carte**, marqué « à vérifier », et une seule unité va voir. S'il manque la distance ou l'azimut, l'IA les demande.
- Envoyés voir quelque chose : répondez dans « Équipe », sans l'appeler. Il demande ce que vous voyez à votre arrivée, relance toutes les 2 min
  (3 messages au plus), et attend si vous écrivez « attendez ». « Bien reçu » ne compte pas comme un compte rendu.
- Tout ce qui s'écrit dans « Équipe » est trié par l'IA. Elle répond sans être appelée si la situation le demande : contact, embuscade,
  demande de tir, civils, « touché » sous le feu, équipe coincée, piège, drone, équipe perdue,
  munitions, brouillage, ennemi en approche, tireur isolé, prisonnier, intrusion radio, véhicule en panne, chef hors combat, carte fausse, homme épuisé,
  documents ennemis trouvés, position dite en clair, poste abandonné, dispute, tir trop près ou entre alliés, micro ouvert. Elle se tait quand deux unités
  se débrouillent entre elles (« en place », « je bouge », prêt de matériel).
- Nommez les lieux comme sur la carte : si le marqueur « Clocher » existe, « deux ennemis au clocher » y est marqué. Sinon, elle demande la
  distance et la direction. Joueur seul et perdu : restez à votre repère, elle ne vous envoie personne d'elle-même.
- « Tracez-nous une zone à tenir », « mettez les axes d'attaque sur la carte » : il dessine zones, cercles, flèches. Un ordre d'attaque avec un lieu
  trace son axe tout seul. Ses zones durent 30 min ; ce ne sont pas des zones officielles, que seul l'orga peut créer.
- **Demande de tir** : il refuse tant que vous n'avez pas dit qui c'est (« identifiés, ce sont des ennemis »). Vous pouvez toujours riposter.
- C'est une IA, qui raisonne sur une carte parfois ancienne. Ce que vous voyez sur place a raison contre elle : ne suivez jamais un ordre
  dangereux.
- Elle ne remplace ni l'orga ni les règles de sécurité.

**Dangers réels sans blessé.** Lunettes retirées, passant dans la zone, départ de feu, orage : le code écrit « STOP JEU » à l'équipe, prévient
l'orga, marque l'endroit sans attendre de clic, et l'IA attend « C'est traité ». Nid de frelons, plancher qui cède : endroit interdit, le jeu
continue ailleurs. L'endroit marqué est la position du joueur qui écrit.

**Urgence réelle.** Un message qui contient un mot de la liste (« blessé », « malaise », « arrêt de jeu »…) ne va pas à l'IA. Le joueur reçoit
« prévenez l'orga et appelez le 15 ou le 112 », le canal orga est prévenu et une alerte s'affiche. Fermez-la avec « C'est traité ». La liste se
règle dans « Commandants » → « Mots d'urgence réelle ». Le tri de l'IA rattrape souvent une urgence dite autrement, sans garantie, et pas
tant qu'une alerte est ouverte : fermez-la dès que c'est traité. « Blessé » et
« saigne » ne comptent pas si le message parle de carte médicale, de bandage de jeu, de bleedout ou de chrono de saignement. C'est une aide :
rien ne marche si le PC ou le réseau est coupé. La procédure d'urgence de l'orga reste la seule valable.

## 6. Discord (facultatif)

Un seul bot, un salon par équipe.

1. [Portail développeur Discord](https://discord.com/developers/applications) → « New Application », puis rubrique **Bot** → « Reset Token » et
   copier le jeton.
2. Dans `commander/.env`, ligne `DISCORD_TOKEN=`, coller le jeton. C'est un mot de passe : ni dans un message, ni dans git. En cas de fuite,
   refaire « Reset Token ».
3. Rubrique **OAuth2** → « URL Generator » : cocher `bot`, puis « View Channels » et « Send Messages ». Ouvrir le lien obtenu et choisir le serveur.
4. Sur le serveur, créer un salon **privé par équipe** et y ajouter le bot. **Un salon que l'adversaire peut lire lui donne vos plans** ; la web app
   vous alerte si tout le serveur y a accès, mais elle ne sait pas qui est dans quelle équipe.
5. Discord → Paramètres → Avancés → « Mode développeur ». Clic droit sur le salon → « Copier l'identifiant ».
6. Relancer le programme, puis « Commandants » → le commandant → « Discord » : coller l'identifiant, « Enregistrer ».

- « Quand on le mentionne » : rien de plus à régler. Il ne voit alors pas une urgence écrite sans le mentionner.
- « Aux questions, en lisant tout le salon » : activer « Message Content Intent » dans la rubrique Bot du portail.
- **Rôle qui donne des directives** : clic droit sur le rôle → « Copier l'identifiant ». Les autres membres ont une réponse, mais ne font donner
  aucun ordre.
- Seuls les textes de l'IA partent vers Discord. Un texte qui cite un joueur, une case de la carte ou un message est refusé.
- Le salon est lié à une partie et à une équipe : à la partie suivante, « Confirmer ce salon ».

## 7. Dépannage

| Problème | Que faire |
|---|---|
| « Ollama ne répond pas » | Ouvrir Ollama depuis le menu Démarrer. Le commandant se tait en attendant, rien ne plante. |
| « Aucun modèle installé » | Étape 1.3, puis recharger la page. |
| Réponses très lentes | Fermer les jeux et logiciels qui prennent la carte graphique, ou choisir un modèle plus petit. Le délai mesuré est dans « Cerveau ». |
| « Le port 4100 est déjà pris » | Il tourne déjà dans une autre fenêtre. Sinon, changer `COMMANDER_PORT` dans `commander/.env`. |
| Invitation refusée | Elle a déjà servi ou a expiré : en créer une autre. « Quitter la partie » en demande aussi une nouvelle. |
| « Ce joueur n'est plus Commandant d'une équipe » | Lui rendre son grade ou son équipe dans la console. |
| Il ne donne aucun lieu | Tracer une zone de jeu ou une emprise dans la console. |
| Il ne répond pas | Lire la ligne sous son mode : Muet, partie en pause ou pas commencée, urgence à l'écran. Le journal dit le reste. |
| Il ne pose pas de marqueur | Validation : cliquer « Valider ». Ou les marqueurs sont retirés aux joueurs dans la console. |
| « Clé météo refusée » | Corriger `WEATHER_API_KEY` dans `commander/.env`, ou la vider : le service gratuit prend le relais. Relancer. |
| « Jeton Discord refusé » | Refaire « Reset Token », corriger `commander/.env`, relancer. |
| « Discord refuse la lecture de tout le salon » | Activer « Message Content Intent », ou choisir « Quand on le mentionne ». |
| « Salon introuvable » | Vérifier l'identifiant, et que le bot est ajouté au salon privé. |
| Repartir de zéro | Arrêter, puis supprimer `commander/data` : réglages, sessions **et choix de bâtiments** sont perdus. |

## 8. Essayer sans joueurs

Avec un serveur MapLink local ([CLAUDE.md](../CLAUDE.md)) et un compte orga d'essai dans `.env` (`DEV_ORGA_EMAIL`, `DEV_ORGA_PASSWORD`) :
`npm run simulate --workspace commander` crée une partie à deux équipes qui marchent, et affiche les deux invitations. Jamais contre le vrai
serveur.

## Limites connues

- Essayé avec des joueurs simulés, un serveur local et un faux Discord. **Pas encore sur un vrai terrain, avec de vrais joueurs, ni avec un vrai
  compte Discord.** Pour une première, restez en Validation.
- L'IA se trompe parfois : mauvais lieu, réponse à côté. Le code refuse ce qui est interdit ou impossible, pas ce qui est maladroit.
- Hors de France, seul le relief est connu : ni bâtiments, ni bois, ni routes.
- La météo est celle d'un modèle, à quelques kilomètres près : un joueur sur place a raison contre elle. La nuit sous les arbres est plus sombre qu'il ne le croit.
- Les vues sont des estimations : arbres à hauteur moyenne, relief à quelques mètres près.
