# CLAUDE.md

Guide pour Claude Code (et tout développeur) dans ce dépôt.

## Langue

Le code (identifiants, types, fichiers) est en **anglais**. Tout le reste —
commentaires, docs, messages de commit, libellés d'interface, noms de tests —
est en **français**. L'API renvoie des erreurs `{ error: { code, message } }` :
`code` stable (traduit par le client), `message` en français affichable tel quel.

Documents de référence :
- [docs/SPEC.md](docs/SPEC.md) **fait autorité** sur le comportement attendu.
  Les `§N` dans les commentaires pointent vers ses sections.
- [docs/DECISIONS.md](docs/DECISIONS.md) : réponses du propriétaire et choix
  techniques (`D1`…). Toute nouvelle décision s'y ajoute.
- [docs/openapi.yaml](docs/openapi.yaml) : API publique, générée (`npm run openapi`).
- [docs/API.md](docs/API.md) : guide du développeur tiers (clés, droits, temps réel, webhooks, exports).
- [docs/COMMANDER.md](docs/COMMANDER.md) : Commandant IA, installation et mode d'emploi pour l'orga.

## Stack

| Partie | Techno |
|---|---|
| `packages/shared` | TypeScript + zod : règles pures et schémas partagés (grades, BLUFOR/REDFOR, statuts) |
| `server/` | Node 22, Fastify 5, Socket.IO 4, Drizzle ORM, PostgreSQL 16 + PostGIS 3.4 |
| `web/` | Vite 8, React 19, react-router 7, MapLibre GL 6, zustand, i18next, PWA (vite-plugin-pwa) |
| `commander/` | Commandant IA : programme du PC de l'orga (Node 22, tsx) et sa web app locale ; jamais déployé |
| Tests | Vitest partout ; le serveur teste contre un vrai PostGIS |

## Commandes

**npm 11 obligatoire pour installer** : le npm 10 livré avec Node 22.13 plante
(`Cannot read properties of null (reading 'edgesOut')`). Utiliser `npx -y npm@11`
pour toute commande `install`/`ci` ; les `npm run …` marchent avec n'importe quel npm.

```bash
npx -y npm@11 install            # tout le monorepo
cp .env.example .env              # une fois
npm run db:up                     # PostGIS en Docker, port 5433
npm run build --workspace packages/shared   # à refaire après toute modif de shared
npm run dev:server                # API :3000 (migrations appliquées au démarrage)
npm run dev:web                   # front :5173
npm test                          # tous les tests (PostGIS requis)
npm run typecheck
npm run openapi                   # régénère docs/openapi.yaml
npm run guide                     # refait le manuel PDF (docs/guide → web/public/guide, D82)
npm run demo:shots                # refait les écrans des démos de l'accueil (D110 ; API et front lancés)
npm run loadtest --workspace server -- --players 200 --duration 120   # test de charge (docs/LOADTEST.md)
npm run commander                 # Commandant IA : web app sur http://127.0.0.1:4100
npm run simulate --workspace commander   # partie d'essai locale à deux équipes, avec les invitations des deux commandants
```

Un seul test : `npx vitest run src/__tests__/auth.test.ts -t "nom"` depuis `server/`.

Base de données, après modification de `server/src/db/schema.ts` :

```bash
npm run db:generate               # écrit server/drizzle/NNNN_*.sql — à relire et commiter
npm run db:migrate
```

Les tests serveur créent et détruisent la base `bse_test` à chaque lancement.

Compte de test local : voir `DEV_ORGA_*` dans `.env.example` (super-admin si
`SUPERADMIN_EMAIL` correspond).

### Déploiement

- **Front** : GitHub Pages, automatique à chaque poussée sur `main` après les
  tests (`.github/workflows/ci.yml`). L'adresse de l'API vient de la variable
  de dépôt `API_URL` ; chaque appareil peut aussi la changer dans Réglages.
- **API** : VM Debian de la Freebox Delta / Ultra + Tailscale Funnel (D53), guide pas à pas dans
  [docs/DEPLOY.md](docs/DEPLOY.md). `deploy/install.sh` installe ou met à jour ;
  `docker-compose.prod.yml` = API + PostGIS (image multi-architecture) + sauvegarde quotidienne,
  profil `funnel` pour l'accès public. Le front étant en HTTPS, une API en HTTP simple est
  bloquée par le navigateur.
- **App Android** (D66, guide [docs/ANDROID.md](docs/ANDROID.md)) : la CI construit l'APK / le bundle
  Play Store (signés si les secrets `BSE_KEY*` existent) et publie sur Pages la version web de l'app
  (`native/version.json` + zip), que les apps installées téléchargent seules. Play Store seulement
  quand le code natif change (`web/native.json`).
- **App iPhone** (D67, guide [docs/IOS.md](docs/IOS.md)) : workflow `ios.yml` sur macOS (GitHub) ;
  archive non signée à chaque changement natif, envoi TestFlight à la main (« Run workflow »,
  secrets `ASC_*` + `APPLE_TEAM_ID`). **Pas de mise à jour depuis le site** (refus Apple 2.5.2, D107) :
  chaque version iPhone passe par un build TestFlight.

## Structure

```
commander/            Commandant IA : client de l'API publique comme un joueur de grade Commandant (jamais une clé API, elle voit tout)
  src/commander.ts    un camp : adhésion, temps réel, état, reconnexion ; aucune donnée commune entre les deux instances
  src/summary.ts      résumé texte du camp, références U/M/Z/F, sans coordonnées ; limits.ts : limites du terrain
  src/officer.ts      ce qui fait agir un camp : écoute, appel à l'IA, contrôle, propositions, envoi, urgence réelle ; journal
  src/events.ts       ce qui le fait agir sans qu'on l'appelle, ménage de ses objets, point de situation ; pur (la boucle est dans officer.ts)
  src/brain.ts        Ollama (127.0.0.1 seulement), partagé : un appel à la fois, à tour de rôle ; prompt.ts : tout ce qu'il reçoit
  src/actions.ts      seules actions possibles, contrôlées une à une (références, limites, zones interdites) ; profile.ts : style, scénario
  src/forces.ts       niveau, type, spécialistes et effectif des unités, et leur emploi (D149)
  src/sharing.ts      partage avec un commandant humain selon l'ORBAT, ordres de l'autre à respecter (D150) ; fatigue.ts : fatigue théorique (D151)
  src/tactics.ts      procédures tirées de manuels militaires publics (D146, D147) : fiches de terrain et de commandement, choisies par le code selon la demande
  src/discord.ts      bot Discord partagé (`discord.js`, chargé seulement avec DISCORD_TOKEN) : porte des textes, un salon par camp ; Camps.hear répartit
  src/terrain/        source.ts (BD TOPO de l'IGN, tuiles de relief), grid.ts (cases de 3 à 5 m), places.ts (lieux L), positions.ts
                      (positions P notées), terrain.ts (neutre, gardé dans data/ avec les bâtiments ouverts), ground.ts (vu d'un camp)
  src/web.ts          serveur local (127.0.0.1 seulement) ; ui/ : web app en français, reprend la carte de web/ (`@web/*`),
                      dont vite.config.ts remplace les modules liés à la session du joueur ou à Capacitor
packages/shared/src   règles pures testées (roles, affiliation, game, orbat, invite-rules, replay, formats) + schémas zod
server/src
  app.ts              assemblage Fastify : CORS, rate-limit, OpenAPI, erreurs, routes /api/v1
  access/games.ts     qui est orga de quelle partie ; partie archivée = lecture seule
  auth/               comptes orga, sessions opaques (hachées), garde preHandler ; mot de passe oublié (D141) : reset.ts (jeton signé), mail.ts (SMTP)
  games/              parties, statuts, équipes, grades, unités, membres ; purge.ts (suppression, purge après conservation, D68)
  invites/            jetons signés (token.ts), émission hiérarchique, adhésion
  players/            profil joueur (/me), déconnexion d'un appareil
  db/                 schema.ts (Drizzle), geometry.ts (PostGIS), migrate.ts
  realtime/socket.ts  Socket.IO : authentification, branchement des événements
  push/               notifications app fermée (D144) : service.ts (qui prévenir : `playerRooms`, absents ou page cachée), senders.ts (Web Push, Firebase, Apple)
  live/               temps réel : rooms.ts (QUI voit quoi), service.ts (positions,
                      statuts, anomalies GPS), snapshot.ts (photo filtrée), presence.ts
  objects/            marqueurs et dessins : service.ts (visibilité, droits, diffusion, historique), routes.ts
  chat/               messages (canaux, privés, accusés de lecture) et ordres (dans une discussion, D122, aux groupes choisis de sa branche, D123, ou à un nœud de l'arbre ; destinataires figés, accusés ;
                      arrêt de jeu, `kind: 'stop'`, D142)
  moderation/         signalements (D108) : service.ts (signaler ce qu'on voit, traiter : retirer le contenu ou le joueur), routes.ts
  orbat/              unités, chefs, placement des joueurs (droits hiérarchiques, reconnexion forcée D34)
  stance/             dispositif du groupe (D121) : service.ts (places calculées par shared/stance.ts, en mémoire, suivent le chef à chaque
                      position ; un homme ne reçoit que sa place), routes.ts
  access/actor.ts     l'appelant vu par les règles de jeu (orga ou membre)
  flags/              mode « capture de drapeaux » (D71) : service.ts (drapeaux, QR réutilisables au compte,
                      capture contrôlée, verrous), score.ts (points, victoire, D76), routes.ts ; perks verrou/alarme dans perks/service.ts
  escort/             mode « escorte » (D77) : service.ts (avancement de l'escorté dans les zones d'étape, alertes,
                      victoire ; état filtré par room), routes.ts
  rush/               mode « Ruée » (D87) : service.ts (barre du secteur actif selon les effectifs, prises définitives,
                      alertes, victoire), routes.ts
  br/                 mode « Battle Royale » (D99) : service.ts (temps de jeu, zone recalculée depuis la graine, temps hors
                      zone, éliminations, victoire ; registre `soloGames` des parties en solo), routes.ts
  overlays/           images superposées (D100) : service.ts (images, réglages, liste filtrée par room), routes.ts
  command/            économie de perks (D88) : service.ts (registre des points de commandement, gains, dépense dans la
                      transaction du lancement de perk, ajustements de l'orga), routes.ts
  missions/           missions (D94, D120) : service.ts (brouillon, attribution à destinataires figés, phases, compte rendu, décompte et départ
                      automatique par `tick` 1 s, verdict + points), routes.ts
  terrains/           terrains enregistrés (D96) : service.ts (photo de la partie → modèle au compte, chargement dans un brouillon
                      avec identifiants réécrits par remapIds), routes.ts (+ export / import JSON)
  referee/routes.ts   Marshall (arbitre, D93) : bons points / avertissements, visibilité sur la carte des joueurs
  medic/              connecteur BSE Médical (D103) : service.ts (lecture Firebase anonyme de la partie BSE Médical,
                      bouton par équipe rattachée, tirages journalisés avec la position), routes.ts
  mortar/             connecteur BravoSierraMortar (D79) : service.ts (lecture REST de la session Firebase de BSM,
                      tirs lus une fois, impacts et alertes « touché »), routes.ts
  zones/              zones et géofences (§3.3) : service.ts (CRUD, diffusion sans déclencheurs aux joueurs,
                      évaluation PostGIS à chaque position, alertes ciblées), routes.ts (+ journal)
  live/journal.ts     logEvent : écrit event_log et pousse journal:new aux orgas
  perks/              moteur de perks (§5) : service.ts (dotations, lancement contrôlé, boucle d'effets :
                      révélation drone vers la seule équipe lanceuse, neutralisation par brouilleur, chat brouillé), routes.ts
  integrations/       connecteurs (§10) : bus.ts (le cœur publie, les connecteurs s'abonnent),
                      webhooks/ (signature HMAC, nouveaux essais, anti-SSRF), exports/ (GeoJSON, GPX, KML, CoT),
                      refs/ (external_refs)
  quick/              sortie rapide sans compte (D59) : création depuis la carte libre, fin par le créateur, purge à échéance (games/purge.ts) ;
                      sandbox (D125) : même création (`kind = 'sandbox'`), autorisations des invités, chargement d'un plan ; règles dans shared/sandbox.ts ;
                      game-sandbox.ts : sandbox d'une partie, invités de l'ORBAT (D126)
  admin/              super-admin : clés API (création, révocation)
  mesh/routes.ts      relais Meshtastic (D73) : clé de chiffrement radio de l'équipe ; le relais lui-même est
                      `mesh:relay` → LiveService.recordRelayed
  drones/             drones (D65) : service.ts (déclaration, code d'appairage, position, autorisation MediaMTX,
                      jetons vidéo), mqtt.ts (serveur MQTT DJI Cloud API intégré, aedes), routes.ts (+ relais HLS)
  replay/             replay (§3.8) : métadonnées (journal, versions d'objets et de zones, perks, chat),
                      positions par tranches, export JSON écrit joueur par joueur, découpe début / fin (D124, `games.settings.replayTrim`) ;
                      player-view.ts : replay d'un joueur, filtré (D128)
server/drizzle        migrations SQL versionnées
web/src
  app/                routage, accueil (photo aérienne embarquée, D112 ; HomeScene : décor animé sur ordinateur et tablette, D129), réglages
  console/            Console orga (§3, D118) : ConsoleLayout (cadre), GameNav (menu), GameHead (avancement), cover (photo de partie),
                      GeneralTab, LiveTab… ; mode-ui (pièces communes des réglages de modes, D119) ; styles dans console.css
  invites/            InvitePanel : générer, afficher plein écran, imprimer, révoquer (console ET téléphone)
  player/             App joueur (§4) ; StatusStrip : bandeau d'état du téléphone couché (D134) ; HudBars : disposition en bandeaux (D163) ; OrgaAlertPanel
  map/                MapLibre : basemaps.ts (registre des fonds), TacticalMap.tsx, liveLayer.ts
  live/               temps réel client : useLiveGame (socket), reducer (pur), features
                      (symboles à dessiner, BLUFOR/REDFOR, repli), symbolImage (milsymbol → canvas)
  objects/            marqueurs et dessins : MapObjectTools (roue, tracé, édition), many + ManyForm (plusieurs à la fois, D168 ; pur, testé), outbox (file hors ligne),
                      useMapObjects (synchro), geometry (cercle, flèche, azimut), render (icône + heure),
                      photos (réduction sur l'appareil, envoi, cache) + PhotoViewer (D64)
  mesh/               relais Meshtastic (D73) : proto (protocole des modules, pur, testé), crypto (AES-GCM d'équipe),
                      meshSession (liaison unique + réglages), useMesh (émission, réception, relais), MeshPanel ;
                      Bluetooth dans platform/meshRadio.ts
  missions/           useMissions (synchro + cache), model (brouillon ↔ mission ; pur, testé), MissionCard (épinglée dans le chat : phases,
                      compte rendu), MissionsTab + MissionSheet (console), missionMarkers (point et icônes sur la carte)
  stance/             roue d'un joueur touché (D121) : PlayerWheel, MemberCard (détails, droits du chef), useStance, ghosts (hystérésis ;
                      pur, testé), StanceBar (chef) + StanceChip (homme placé) ; couche carte map/stanceLayer.ts
  referee/            RefereePanel (fenêtre du Marshall : visibilité, noter un joueur ou une unité) + RefereeAlerts (joueur)
  drones/             useDrones, DronesPanel (fenêtre du menu ☰), DroneVideo (hls.js, écran scindé),
                      DronePilotPage (page /drone ouverte dans DJI Pilot 2) ; couche carte map/dronesLayer.ts
  games/              « Mes parties » (D128) : GamesPage (connectées, terminées, export / lecture d'un fichier), MyReplayPage, sessions (rejoindre,
                      quitter, avertir au-delà de deux, relire les statuts), saved (replays gardés, cache `bse-replays`)
  sandbox/            sandbox (D125) : SandboxPage (ouvrir), SandboxPanel (participants, autorisations, plans), plans (mémoire de l'appareil `bse.plans`,
                      lecture d'un fichier) ; depuis une partie (D126) : GameSandboxPanel (liste, ORBAT à cocher), useWaitingGame (partie reliée
                      derrière), ImportPanel (retour) ; couche carte map/ghostLayer.ts ; l'écran reste PlayerMapPage, cadre `.sandbox-frame`
  print/              carte imprimée depuis le sandbox (D127) : sheet (feuilles, échelle, quadrillage en mm ; pur, testé), pdf (PDF d'images
                      JPEG, sans bibliothèque), render (carte redessinée hors écran, cartouche BSE, déclinaison WMM), PrintPanel
  demo/               démos de l'accueil (D110) : tours.ts (visites, textes fr / en), DemoPage, shots.json + public/demo
                      (écrans et place des boutons, écrits par scripts/demo-shots.mjs ; jamais à la main)
  moderation/         signalements et blocage (D108) : ReportForm (joueur), blocks (joueurs bloqués sur l'appareil), useReports +
                      ReportsPanel (console, Direct → « Signalements ») ; console/DeleteAccount (suppression du compte)
  chat/               chat et ordres : useChat (synchro + file hors ligne + notifications), model (pur, testé),
                      ChatPanel (messages et ordres du joueur dans la même discussion, D122), OrdersPanel (console), OrderAlert, OrderAcks
  orbat/              OrbatEditor (arbre + glisser-déposer au doigt, useDrag), tree (pur, testé),
                      OrbatPanel (téléphone, depuis la photo live) ; la console l'utilise dans l'onglet ORBAT
  tools/              outils (§4.7) : coords (UTM/MGRS, grille ; pur, testé), measure, profile (IGN elevationLine),
                      Compass, MeasureTool + ProfileChart, RouteTool + route (cheminement par points de passage, pur, testé), Bloodhound,
                      LineOfSight (ligne de vue ; calcul pur dans packages/shared, viewshed.ts ; D86)
                      — locaux à l'appareil (D38)
  offline/            hors-ligne (§7) : tiles (calcul des tuiles, pur, testé), useOfflineTiles + OfflineMapPanel
                      (télécharger l'emprise), backlog (trace GPS gardée pendant une coupure), localCache,
                      tileProtocol (tuiles cache d'abord sans service worker : app iPhone, D67)
  sw.ts               service worker (injectManifest) : app en précache (site seulement), tuiles cache d'abord
  app/PrivacyPage     règles de confidentialité (/confidentialite, exigées par le Play Store) ; manuel PDF dans les réglages (D82)
  replay/             lecteur (§3.8) : useReplay (tranches ou fichier), ReportPanel (bilan, D85 ; calcul dans shared/report.ts),
                      AarPanel (bilan PDF imprimé, D97 ; capture de carte dans map/capture.ts),
                      carte de chaleur (map/heatLayer.ts), ReplayView (carte reconstituée avec les
                      couches live, vue d'équipe, couleurs, traînées, filtres), Timeline ; couche map/replayLayer.ts
  perks/              usePerks (synchro, révélations), PerksTab (dotations console), PerkBar (comptes à rebours) ;
                      couche carte dans map/perksLayer.ts (cercles, drone UAV en orbite)
  flags/              useFlags (synchro + cache), model (couleurs, flèches des conditions ; pur, testé),
                      FlagsTab (onglet « Modes de jeu » : cases des modes, carte, réglages en colonnes, D119), FlagsLivePanel (vue live), FlagPanel + CaptureScanner
                      (joueur), FlagCodePage (/f/CODE) ; couche carte map/flagsLayer.ts
  escort/             useEscort (synchro + cache), model (flèches de l'ordre ; pur, testé), EscortEditor + EscortStatus
                      (console), EscortChip (joueur) ; couche carte map/escortLayer.ts
  rush/               useRush (synchro + cache), front (ligne de front ; pur, testé), zoneFront (front collé à une zone et parts remplies, D143 ; pur, testé), RushPanels (éditeur, état console,
                      pastille joueur) ; couche carte map/rushLayer.ts
  br/                 useBr (synchro + cache + avertissement hors zone), BrPanels (réglages, suivi orga, pastille joueur,
                      bandeau hors zone avec bips) ; couche carte map/brLayer.ts ; bips dans platform/sound.ts
  mapimport/          import KMZ / KML (D101) : kml (lecture pure, testée), kmz (dézippage fflate), MapImportPanel (onglet Intégrations)
  overlays/           useOverlays (synchro + cache), images (réduction, cache hors ligne, recadrage), OverlaysPanel (Direct →
                      « Images » : import, poignées, recadrage, opacité) ; couche carte map/overlaysLayer.ts
  command/            useCommand (soldes, prix ; cache), CommandPanel (réglages, soldes, ajustements, registre ; onglet Perks)
  medic/              useMedic (bouton, aller-retour avec BSE Médical, tirages gardés hors ligne), MedicLinkPanel (Intégrations) ;
                      couche replay map/medicLayer.ts
  mortar/             useMortars (synchro + cache), MortarLinkPanel (onglet « Intégrations ») ; couche carte map/mortarLayer.ts
  voice/              annonces vocales (D170) : announce (lieu, distances dites, marqueurs neufs ou proches ; pur, testé), useVoice ; voix dans platform/speech.ts
  zones/              useZones (synchro + cache local), ZoneDrawer + draw (pur, testé), ZoneForm (déclencheurs),
                      ZonesPanel, JournalPanel, ZoneAlerts ; couche carte dans map/zonesLayer.ts
  icons/              catalogue déduit de assets/icons (catalog.ts, testé) + symboles OTAN et missions ajoutés
                      (generated.ts, D89) ; choix par onglets dans objects/IconPicker.tsx
  ui/                 thème (theme.css), Icon.tsx (icônes au trait : jamais d'emoji en couleur dans l'interface, D61)
  platform/           SEUL endroit qui touche GPS / boussole (compass.ts) / réseau (network.ts, module natif MobileNetwork, D136) / côté de l'encoche (notch.ts, D139) / caméra (scan QR) / wake lock / vibration / notifications / fichiers ;
                      bascule native si `isNative` (native.ts) : suivi écran éteint, HTTP natif, appUpdate (mises à jour)
  i18n/               fr.json (référence), en.json — un test vérifie qu'elles ont les mêmes clés
  api/                client HTTP unique
web/android           projet Android Capacitor (D66) ; capacitor.config.ts, native.json (versionCode, minNative), native-assets/ (images Play Store)
patches/              plugins Capacitor modifiés (patch-package au postinstall) : cadence du GPS Android (D106)
web/ios               projet iPhone Capacitor (D67) ; Info.plist (permissions), CapApp-SPM réécrit par `cap sync ios` (Mac seulement)
assets/icons          catalogue PNG du propriétaire — source de vérité des marqueurs
assets/references     captures d'inspiration
```

## Invariants (à ne pas enfreindre)

1. **Le serveur arbitre** (§0.5). Aucune décision de jeu côté client. Un joueur
   ne reçoit jamais, même dans les trames réseau, une donnée qu'il n'a pas le
   droit de voir : on filtre **avant** d'émettre, par room Socket.IO
   (`team:<id>`, `player:<id>`, `game:<id>:orga`).
2. **API-first** (§10). Le front n'a aucun accès privilégié : il passe par
   `/api/v1` comme un client tiers. Toute route a un schéma zod (→ OpenAPI).
3. **Offline-first** (§4.1, §7). Une coupure n'éjecte personne ; les sessions
   n'expirent pas toutes seules, elles se révoquent.
4. **Horodatage serveur** faisant foi.
5. **Extensibilité** : fonds de carte, perks, zones, connecteurs = registres ;
   en ajouter un ne touche pas au cœur.

## Règles d'Apple (App Review)

Tout changement de l'app (web compris : l'iPhone embarque le même code) doit rester conforme aux
[règles d'Apple](https://developer.apple.com/app-store/review/guidelines/). Détail et état de chaque point dans
[docs/IOS.md](docs/IOS.md#règles-dapple-à-respecter). À vérifier avant chaque build TestFlight :

- **2.5.2 — aucun code téléchargé** qui change l'app après la vérification : pas de mise à jour depuis le site
  sur iPhone (D107), pas de script distant, pas de `eval` de contenu reçu, pas de fonction activée à distance
  sans être dans le build vérifié. Les données (positions, connecteurs, webhooks) restent permises.
- **2.5.19 — pas de fonction cachée** ; **2.3 — notes de vérification précises** pour chaque nouveauté visible.
- **2.5.4 / 5.1.5 — position et Bluetooth en arrière-plan** seulement pendant une partie, annoncés à l'avance
  (`LocationNotice`) ; tout nouvel usage d'une permission = phrase claire dans `Info.plist` (`NS…UsageDescription`).
- **2.5.14 — caméra** : seulement à l'initiative du joueur, avec l'image visible.
- **5.1.1 / 5.1.2 — confidentialité** : toute donnée nouvelle collectée ou envoyée à un tiers (connecteur)
  s'ajoute aux règles de confidentialité (`/confidentialite`) et à « Confidentialité de l'app » dans App Store Connect.
- **5.1.1(v) — suppression du compte** : un compte créé dans l'app doit pouvoir être supprimé dans l'app (D108,
  `DELETE /auth/me`) ; une nouvelle table liée à un compte : `onDelete` cascade ou set null.
- **1.2 — contenus des joueurs** (D108) : tout nouveau texte publié par un joueur passe par `cleanText` côté serveur, et
  tout nouveau contenu visible par d'autres doit pouvoir être signalé (`ReportForm`) et masqué pour qui en bloque l'auteur.
- **3.1 — paiement** : une fonction payante débloquée dans l'app passe par l'achat intégré d'Apple ; jamais par un
  QR ou une clé.
- **4.2 — plus qu'un site emballé** : garder les fonctions natives (écran éteint, Bluetooth, notifications, hors ligne).
- **4.7 — app tierce ouverte dans l'app** (BSE Médical) : ne lui donner aucun accès natif ni permission.
- **1.1 / 2.3.8 — images** : pas de violence réaliste ni d'arme pointée sur une personne (captures, icônes) ; l'app
  est un outil de jeu d'airsoft.

## Pièges connus

- **MapLibre 6 + Vite** : le worker doit être fourni via
  `setWorkerUrl(…maplibre-gl-worker.mjs?url)`, sinon carte noire
  (« Worker failed to load »). Et MapLibre force `position: relative` sur son
  conteneur : on le place dans un calque absolu (`.tactical-map-layer`).
- **SCAN 25 IGN** exige une clé : le fond « Relief » est le Plan IGN + ombrage.
  L'ombrage s'arrête au zoom 15 et renvoie des 404 hors couverture (normal).
- **Polices** : embarquées via `@fontsource`. Jamais de police distante
  (hors ligne, les libellés disparaîtraient).
- **Icônes** : ne jamais renommer les fichiers fournis ni inventer un symbole. Les symboles ajoutés (D89) viennent
  d'un code SIDC normalisé dessiné par milsymbol, ou d'une tâche tactique APP-6 (icons/generated.ts) ; un nouvel
  ajout s'y range avec sa catégorie d'onglet, et son libellé français dans `icons.<clé>` (fr.json / en.json).
  Si une icône manque, le signaler au propriétaire.
- **CORS** : `@fastify/cors` 11 n'autorise plus que GET/HEAD/POST par défaut.
  Les méthodes sont listées explicitement dans `app.ts` (un test le vérifie).
- **`isStyleLoaded()` reste faux tant que des tuiles chargent** : ne jamais
  s'en servir pour sauter un dessin (une tuile de fond bloquée cacherait toutes les
  couches). Passer par `whenStyleReady` / `styleParsed` (map/whenReady.ts), qui ne
  demandent que le style.
- **Changement de fond de carte** : `setStyle(…, { diff: false })` puis
  retraçage des couches métier sur `style.load` (voir `drawBounds`). Toute
  nouvelle couche métier doit suivre ce schéma, sinon elle disparaît.
- **Relief 3D** (D69) : le terrain se pose par `setTerrain` sur chaque `style.load` (`applyTerrain`,
  TacticalMap), jamais dans le style : après un `setStyle`, MapLibre le laisserait branché sur l'ancienne
  source (tuiles noires suspendues). Une couche métier en 3D se drape seule sur le relief.
- **Relief en couleur** (D167) : couche du style (`RELIEF_LAYER`, basemaps.ts), palette recalculée à chaque `moveend` (`map/reliefLayer.ts`). Altitudes d'une tuile : `loadHeights` (map/elevation.ts), jamais un `fetch` direct (iPhone hors ligne).
- **Socket.IO côté serveur** : brancher tous les `socket.on(...)` **avant** le
  premier `await` du gestionnaire de connexion, sinon les messages envoyés
  juste après la connexion sont perdus.
- **Marshall** (D93) : il est dans la room orga ; tout ce qu'il ne doit pas lire (chat des équipes, ordres)
  part avec `.except(rooms.marshal(gameId))`. Une nouvelle émission privée vers la room orga doit faire de même.
  Ses lectures passent par `actorFor(…, { read: true })` ; sans cette option il reste un membre sans équipe.
- **Changement d'unité ou de grade** : le serveur coupe les sockets du joueur
  pour qu'il se reconnecte avec ses nouvelles rooms (D34). Ne pas tenter de
  recalculer les rooms à chaud ailleurs.
- **Coupure décidée par le serveur** (`io server disconnect`) : Socket.IO ne
  se reconnecte pas de lui-même. Le client vérifie sa session (`/me`) puis se
  reconnecte ou l'oublie (voir `useLiveGame`).
- **Densité d'interface** (D57) : 56 px tactiles par défaut ; la console se resserre seulement sous
  `.console` + `(min-width: 1000px) and (pointer: fine)` (ui/theme.css), et l'écran joueur sur ordinateur (D83, 44 px) ou, en paysage sur téléphone, ses messages, options de carte et barre de tracé (D122, 44 px). Ne pas réduire `--touch` ailleurs.
  Une nouvelle fenêtre du joueur (`.player-panel`) doit tenir sur ~600 px : replier l'accessoire (`<details className="fold">`).
  Sur ordinateur (D83) et tablette (D111), toute `.player-panel` devient la colonne de droite et la carte se réduit à côté (map/map.css) :
  ne pas lui donner de position propre hors de cette règle.
- **Téléphone couché** (D134) : le haut de l'écran est pris par `.status-strip` ; un élément posé en haut de `.map-pane` se décale de
  `var(--strip-h)` (fin de map/map.css). `.map-hud` y reste dans la page, seulement caché (PerkBar mesure sa hauteur).
- **Deux dispositions de l'écran joueur** (D163) : un bouton ajouté à `.map-controls` s'ajoute aussi à `HudTop` ou `HudBottom` (PlayerMapPage). Avec `.bars`,
  `.map-pane` est réduite entre les bandeaux et sans `transform` ; un voile qui couvre la carte rejoint `.tactical-map-layer` et `.jam-static` dans la règle de map.css.
- **Toucher la carte ferme la fenêtre** (D169) : une nouvelle fenêtre de l'écran joueur ajoute son état à `closeWindows` (PlayerMapPage) ; un élément sans bouton posé en haut de la carte rejoint la règle `pointer-events` de map.css. Texte en cours : `hasTypedText` (ui/typed.ts).
- **Annonces vocales** (D170) : ne dire que ce que l'écran montre (joueur bloqué, carte brouillée, nom de zone caché, outil « suivi » retiré). La voix n'existe pas
  dans la WebView Android : toujours passer par `speak` (platform/speech.ts), qui refuse aussi les voix en ligne de Chrome.
- **Mode nuit du joueur** (D164) : plus de voile rouge sur l'écran joueur. `map/nightLayer.ts` rougit ce qui est dessous ; une image ou un raster de
  fond s'insère avant `NIGHT_LAYER`, une couche métier au-dessus. Dans l'écran joueur, un texte prend `var(--text)`, sinon il reste blanc la nuit.
- **Transparence** (D113) : dans l'écran joueur, les fenêtres redéfinissent `--bg-panel`, `--bg-raised`, `--line`, `--text`, `--gold`
  (fin de map/map.css). Un nouvel élément posé sur la carte du téléphone, sous les fenêtres, doit se cacher avec elles ; une alerte reste pleine.
- **Textes sur la carte** : les fonds sont raster, sans glyphes. Les libellés
  (indicatif, nom et fréquence d'escouade) sont dessinés dans l'image du
  symbole (`symbolImage.ts`) avec les polices embarquées, jamais via
  `text-field` (il faudrait des glyphes distants).
- **Limites de débit** des routes publiques d'invitation : par (IP, jeton),
  jamais par IP seule (tout un terrain partage une IP, D23).
- **Altimétrie IGN** : ressource `ign_rge_alti_wld` (pas `ign_rgealti_world`,
  refusée). Limite ~1 requête/s : ne jamais appeler à chaque mouvement.
- **Onglet ou panneau du navigateur en arrière-plan** : MapLibre ne dessine
  plus (pas d'`idle`), les couches métier n'apparaissent pas. Ce n'est pas un
  bug : mettre l'onglet au premier plan avant de conclure. En dev,
  `window.__bseMap` donne la carte courante pour inspecter les couches.
- **`useSyncExternalStore`** : l'instantané doit rester le même objet tant que rien ne change (jamais un `[]` neuf),
  sinon boucle infinie et plantage de la page (D109). Un plantage d'affichage tombe dans `ui/ErrorBoundary`.
- **Envois en file** (D130) : une file d'envoi n'abandonne une action que sur un vrai refus (`isTransient`, api/client.ts) et réessaie par
  `visibleInterval` tant qu'il en reste. Les positions reçues s'appliquent groupées, une fois par seconde (`useLiveGame`).
- **Page cachée** (D109) : `useLiveGame` met de côté les positions des équipiers et les applique au retour ; un
  traitement qui doit tourner écran éteint ne doit pas compter sur l'état live de React.
- **Schéma de modification** (D118) : jamais `.partial()` sur un schéma qui a des `.default()` : zod 4 remet la valeur par défaut des
  champs non envoyés. Passer par `patchOf` (shared/patch.ts ; un test vérifie que chaque schéma laisse `{}` vide).
- **Effet React** : `useEffect(() => el.scrollIntoView())` plante la page dans les Chrome récents (promesse prise pour un nettoyage) :
  écrire `void el.scrollIntoView()`.
- **Mode strict React** : les fonctions passées à `setState` sont rejouées.
  Jamais d'effet de bord dedans (créer, envoyer…), sinon doublons.
- **Replay** : reconstitué côté client depuis l'historique (`shared/replay.ts`, pur). Toute donnée de jeu qui
  doit se revoir doit être **historisée** (journal, `map_object_history`, `position_history`) ; un état seulement
  « courant » (ORBAT, équipe d'un joueur) apparaît dans sa version finale (D52). Les couches carte prennent
  une horloge (`clock`) et des couleurs imposées (`Viewer.fills`) pour servir aussi au replay.
- **Perks** : les effets viennent de la boucle serveur (`PerkService.tick`, 1 s). Un nouveau perk s'ajoute au
  registre (`PERK_REGISTRY`) ; ses effets éventuels dans `tick`, jamais côté client.
- **Service worker** : seulement dans le build (`npm run build` + `vite preview`, config `web-prod` de
  launch.json), jamais en dev. Après un essai sur localhost:5173, le désinscrire (et vider les caches)
  sinon il continue de servir l'ancien build au serveur de dev. Une nouvelle version s'active au
  rechargement suivant.
- **Terrains** (D96) : une nouvelle donnée de préparation (réglage, table de partie) doit être ajoutée à
  `terrainDataSchema`, à `TerrainService.snapshot` et à `apply` (ou à `SETTING_KEYS` pour un réglage), sinon elle ne
  se garde pas d'une partie à l'autre. Tout identifiant cité est réécrit par `remapIds`.
- **Icônes en couleur** (D61, D112) : aucune ; tout est au trait (`ui/Icon.tsx`), et les logos des réseaux sociaux
  (`ui/SocialLinks.tsx`) sont en jaune sur noir.
- **Effacement d'une partie** (D68) : `deleteGames` supprime la ligne `games`, tout le reste part en
  cascade. Toute nouvelle table de données de partie doit référencer `games.id` avec `onDelete: 'cascade'`,
  sinon la purge échoue ou laisse des données.
- **Caches locaux** (`bse.live.*`, `bse.objects.*`, `bse.zones.*`, `bse.flags.*`, `bse.escort.*`, `bse.rush.*`, `bse.br.*`, `bse.overlays.*` (+ cache d'images `bse-overlays`), `bse.command.*`, `bse.mortar.*`, `bse.medic.*`, `bse.mesh.*`, `bse.chat.*`, `bse.route.*`, `bse.missions.*`, `bse.blocks.*`, `bse.backlog`) :
  effacés par `leave()` de la session joueur. Tout nouveau cache de données de partie doit s'y ajouter.
- **Limites de débit** : par session (empreinte du jeton) par défaut, jamais par IP seule (D47).
- **Clés API** : le droit d'une route vient de son **tag** OpenAPI (`TAG_RESOURCE`, shared/api.ts). Un nouveau
  tag doit y être rangé, sinon ses routes sont refusées aux clés. Une route réservée aux comptes humains
  passe par `requireAccount` / `requireSuperadmin`.
- **Événements pour les connecteurs** : publier sur `app.bus` (ou via `logEvent`), jamais appeler un
  connecteur directement depuis le cœur. Un nouvel événement public s'ajoute à `WEBHOOK_EVENTS`.
- **Réponse non JSON** (XML…) : `reply.serializer(asIs)`, sinon le sérialiseur zod l'entoure de guillemets.
- **Vidéo des drones** : MediaMTX (`docker compose --profile video up -d` en dev) ne sert jamais
  directement les spectateurs ; l'API relaie le HLS sous jeton signé. En production, seuls les ports
  443, 8443 et 10000 passent par Funnel : RTMP sur 10000, MQTT DJI (TLS) sur 8443 (`deploy/tailscale/serve.json`).
  Chrome annonce un HLS natif qui ne lit pas le basse latence : toujours hls.js d'abord.
- **App Android** : la CLI Capacitor 9 exige **Node 24** (`npm run android:sync` passe par `npx -y node@24`).
  Gradle ne marche que dans un vrai terminal (pas dans l'outil Bash/PowerShell de Claude : « loopback
  connection »). Émulateur : `adb reverse tcp:3000 tcp:3000` et API `http://localhost:3000` (HTTP simple
  admis par les builds de test seulement). Origine de l'app : `https://localhost`, toujours admise par le CORS.
  Un appel de plugin qui ouvre un écran (ex. notification « exacte ») reste bloqué app en arrière-plan.
  Deux demandes de permission simultanées : Android refuse la seconde d'office, les enchaîner.
- **App iPhone sans mise à jour à distance** (D107) : `@capgo/capacitor-updater` est exclu par `IOS_PLUGINS`
  (capacitor.config.ts) ; un nouveau plugin natif doit y être ajouté, sinon il manque à l'iPhone (test).
- **App iPhone** : `cap sync ios` / `cap add ios` échouent sous Windows (liens symboliques de Swift
  Package Manager) : seule la CI macOS les fait. Pas de service worker sur `capacitor://localhost` :
  les tuiles passent par le protocole `bsetile://` (offline/tileProtocol.ts) ; une nouvelle source de
  tuiles doit passer par `tileSourceUrl`. Essai sur PC : `localStorage['bse.tileProtocol'] = '1'`.
- **Modes de jeu** (D71) : un nouveau mode s'ajoute à `GAME_MODES` (shared/flags.ts) et à l'onglet « Modes de
  jeu ». Les perks de drapeau (`FLAG_PERKS`) se lancent depuis la fenêtre du drapeau, pas depuis la roue ; un perk
  que le brouilleur doit neutraliser va dans `JAMMABLE_PERKS`. Le code d'un QR de drapeau ne part jamais aux joueurs.
  Délai de capture (D72) : captures en cours en mémoire, suivies par `FlagService.tick` (1 s) ; les règles
  (`flagRules`) vivent dans `games.settings`. Score (D76) : seul `ScoreService` (flags/score.ts) touche aux points ;
  un changement de statut de partie passe par `applyGameStatus` (games/status.ts), qui le prévient (score et escorte).
  Escorte (D77) : l'escorté et l'avancement ne partent jamais aux adversaires (`EscortService.emit`, par room).
  Ruée (D87) : état public, sauf les effectifs dans la zone (orgas seulement) ; la ligne de front se calcule sur l'appareil.
  Battle Royale (D99) : la zone (cercle ou carrés) n'est jamais diffusée, chacun la recalcule (`brZoneAt`, shared/br.ts) depuis
  la graine et le temps de jeu ; changer son calcul change la partie partout, replay compris. En solo, `rooms.memberAudience`
  ne parle plus à l'équipe (`soloGames`) : une nouvelle émission de position ou de statut doit passer par lui.
- **Économie de perks** (D88) : seul `CommandService` écrit au registre `command_ledger`. Une nouvelle source de points
  s'ajoute à `COMMAND_SOURCES` (shared/command.ts) et appelle `app.command.award` là où le serveur constate l'objectif.
- **Meshtastic** (D73) : jamais de bibliothèque `@meshtastic/*` (GPL v3) ; le protocole utile est dans
  `web/src/mesh/proto.ts`. Une donnée de plus à faire passer par radio : nouveau type dans `shared/mesh.ts`
  (format binaire compact, chaque octet compte, `MESH_MAX_PLAIN`) et dans `meshRelaySchema`, vérifié par le serveur.
  Seul ce que toute l'équipe a le droit de voir passe par radio (clé d'équipe) ; même identifiant que l'envoi réseau.
  En dev, `window.__bseMeshFrame(octets)` simule une trame reçue du module.
- **BSE Médical** (D103) : le dépôt `tactical-medic` (BSE Médical) a un mode « ouvert depuis MapLink » (`?maplink=1`) ;
  changer ses paramètres ou `MEDIC_RETURN_PARAM` touche les deux apps. Une nouvelle adresse de MapLink (domaine) doit
  être ajoutée à `ML_ORIGINES` dans BSE Médical, sinon le retour est refusé. En test, jamais la vraie base
  (`app.medic.fetchMedic` remplacé).
- **BravoSierraMortar** (D79) : l'API lit la base Firebase de BSM (`BSM_DB_URL`) ; en test, jamais la vraie base
  (`testApp` pointe ailleurs ; une fausse base HTTP dans mortar.test.ts). Un tir n'est lu qu'une fois (clé BSM) ;
  la trajectoire et le tireur ne partent jamais à l'adversaire (`MortarService`, émission par room).
- **Manuel PDF** (D82) : une fonctionnalité visible qui change ou s'ajoute doit l'être aussi dans
  `docs/guide/guide.html` (libellés exacts de l'interface), puis `npm run guide` (le PDF commité n'est pas refait par la CI). Captures : partie
  de démonstration fictive seulement.
- **Démos de l'accueil** (D110) : un écran ou un bouton expliqué dans `web/src/demo/tours.ts` qui change → adapter le texte,
  puis `npm run demo:shots` (un test vérifie que chaque étape a son écran et son bouton, pas que l'image est à jour).
  Un écran nommé `…-wide` est pris téléphone couché (`hold(true)` dans le script) et s'affiche en large.
- **Missions** (D120) : rien d'une mission ne part à un joueur sans passer par `missionForPlayer` (shared/missions.ts), qui retire les
  phases non atteintes, le départ prévu et le contenu du compte rendu. Un nouveau champ réservé à l'orga s'y retire.
- **Dispositif du groupe** (D121) : une nouvelle formation s'ajoute à `FORMATIONS` et à `stanceLayout` (shared/stance.ts ; le test vérifie
  qu'aucun secteur ne couvre un équipier), avec son dessin dans `FormationIcon`. La rotation se règle dans `followLeader`, jamais sur l'appareil.
- **Notifications app fermée** (D144) : une émission qui mérite une notification appelle aussi `app.push.send` avec les **mêmes rooms** et le même
  `except` ; l'étiquette (`tag`) est celle du `notify` client, sinon doublon. Android sans `google-services.json` : module non embarqué
  (`ANDROID_PLUGINS`). L'iPhone garde son droit aux notifications par la signature à blanc de `ios.yml`, vérifiée avant l'envoi.
- **Arrêt de jeu** (D142) : un ordre peut être sans équipe (`teamId` nul). Tout ce qui affiche ou trie des ordres regarde `kind` ; `applyGameStatus`
  clôt les arrêts (`endStops`), le client fait de même sur `game:status`.
- **Ligne de front** (D91, D143) : un réglage commun aux deux modes va dans `frontFields` (shared/front.ts) ; les parts remplies se posent sous
  `underZones(map)`. Drapeaux : les neutres sont un camp sans couleur (D152), le dernier donné à `zoneFront`. Un nouveau mode à ligne de front réutilise `zoneFront`.
- **Batterie** (D105) : une minuterie de couche carte passe par `visibleInterval` (map/power.ts), un clignotement
  décoratif par `pulse` (fixe en économie). L'écran joueur ne doit pas se recalculer chaque seconde sans raison :
  horloge par `useClock(actif)`, jamais de `setInterval` qui fait un `setState` permanent.
- **Liens partagés depuis les apps** : jamais `window.location.origin` (capacitor://localhost n'existe que sur le
  téléphone) ; un lien ou QR à ouvrir ailleurs passe par `publicSiteBase()` (api/client.ts).
- **GitHub Pages** ne connaît pas les routes SPA : `404.html` est une copie
  de `index.html` (script `web/scripts/spa-fallback.mjs`).

- **Partie et sandbox côte à côte** (D125) : `playerSession` garde l'active et les `others` (deux parties et deux sandbox au plus, D128) ; `open(id)`
  bascule, `close()` n'efface que les caches portant l'identifiant de la session fermée. Rejoindre passe par `enter` (games/sessions.ts). Un cache de partie doit donc avoir l'identifiant de la partie ou du membre dans sa clé.
- **Replay du joueur** (D128) : tout nouvel événement ou champ du replay passe par `replayForPlayer` (server/src/replay/player-view.ts). Ce qui
  vient de l'orga s'y retire (`ORGA_EVENT`, par préfixe du type). `resolveFormer` ne sert qu'à `/me/game` et `/me/replay*`.
- **Sandbox** (D125) : `profile.game.quick` y est vrai aussi. Aucune position n'en part (client) ni n'y est acceptée (`LiveService.statusOf`).
  Une nouvelle option à bloquer s'ajoute à `SANDBOX_RIGHTS` ; si elle touche une donnée partagée, le serveur la refuse aussi.
- **Sandbox d'une partie** (D126) : ce qu'on y voit de la partie vient de la session de partie du joueur (identité `'waiting'`), jamais du
  sandbox. Un hook qui sert aux deux prend `as` ; une file d'envoi vérifie `speaksFor(as, gameId)` avant chaque envoi, sinon elle part avec le
  jeton de l'autre session. Un nouvel effet qui cache la carte aux joueurs doit aussi cacher les fantômes (`useWaitingGame`).
- **Commandant IA** (D145) : l'IA ne reçoit que `buildTurns` (un camp, jamais « Il ignore ») et n'agit que par `planAction`. Une nouvelle action
  s'ajoute au schéma, à `planAction` **et** aux exemples JSON de `prompt.ts` : Ollama impose le schéma sans le montrer au modèle, qui choisit
  alors une action au hasard. Un bâtiment est interdit tant que l'orga ne l'a pas ouvert :
  `Ground.problem` et `sendsIndoors` le contrôlent dans le code, lieu **et** texte. En Autonome, seul le clic de l'orga disparaît : tout contrôle
  va dans `planAction`, jamais dans l'écran de validation. Les deux camps ne partagent que `brain` et `terrain` : un nouvel état va dans
  `Officer` ou `Commander`, et tout nouveau contenu envoyé à l'IA s'ajoute au test « aucun mot ne passe » (`officer.test.ts`). Une urgence réelle (`emergency.ts`) ne passe jamais par l'IA et marche dans tous les modes.
  Vers Discord, seuls des textes de l'IA relus par `discordProblem` (ni nom, ni case, ni message recopié) ; un salon ne vaut que pour la partie
  et l'équipe où l'orga l'a choisi (`bound`), et sans le rôle prévu un message Discord n'obtient qu'une réponse sur Discord (`outsidersOnly`).
  Une consigne qui doit vraiment changer la conduite du modèle se met **à côté de la demande** (`maneuver`, `reminders`), pas seulement en tête.
  Une simple question n'en reçoit pas (`onlyInforms`), sinon il ordonne au lieu de répondre. Changer un style ou une fiche : rejouer la même situation avec les quatre et comparer les ordres.
- **Carte imprimée** (D127) : `print/render.ts` copie le style, les sources et les images de la carte affichée ; une nouvelle couche métier
  s'imprime donc toute seule. Une aide d'écran (sélection, brouillon de tracé) s'ajoute à `SCREEN_ONLY` ; pour être décochable, un élément
  porte un `id` dans une source de `FILTERED`. Le modèle magnétique WMM2025 vaut jusqu'à fin 2029 : mettre `geomagnetism` à jour ensuite.

## Vérification

Un changement n'est fini qu'une fois **vu tourner** : API + front lancés
(`.claude/launch.json` déclare `api` et `web`), parcours testé dans le
navigateur, capture à l'appui. Avant de conclure qu'une chose est cassée,
vérifier `docker ps` et `GET /api/v1/health`.

Le GPS réel, la caméra (scan QR) et le maintien d'écran ne se valident que
sur un vrai téléphone.

## État d'avancement

| Phase | État |
|---|---|
| 1. Socle | ✅ monorepo, CI + Pages, API Fastify/PostGIS, schéma de base, auth orga, squelette console + PWA, carte IGN Plan/Satellite/Relief + OSM, relief 3D (D69), i18n fr/en, mode nuit, wake lock |
| 2. Partie & invitations | ✅ parties (statuts, emprise, fond par défaut, conservation), équipes, grades renommables, unités, QR hiérarchiques signés (expiration, quota, révocation, plein écran, planche imprimable), scan caméra + lien collé, adhésion sans compte, co-orga par QR, session joueur persistante et tolérante au hors-ligne |
| 3. Temps réel | ✅ positions live filtrées par room (équipe / orga), historique replay, cadence GPS + mode économie, anomalies GPS, statuts joueurs, présence, symboles APP-6D milsymbol, BLUFOR/REDFOR, repli en escouades au dézoom (seuil réglable), vue live omnisciente orga, retrait d'un joueur |
| 4. Marqueurs & dessin | ✅ appui long → roue, marqueurs du catalogue (faction selon les fichiers fournis, couleurs libres), lignes, flèches, polygones, rectangles, cercles (couleur, épaisseur, pointillé, remplissage, étiquette), heure de pose/modif, roue d'édition (modifier, déplacer, détails, distance + azimut en ° et mils, supprimer), partage moi/escouade/équipe/personne, droits hiérarchiques, historique, file hors ligne ; l'orga prépare sa carte dès le brouillon (toutes les équipes / une équipe / orgas seulement, D54) |
| 5. Chat & ordres | ✅ canaux équipe / escouade / commandement / orga / privés, écoute orga, annonces, messages rapides réglables, position jointe, accusés de lecture, badges + vibration + notification système, ordres à un nœud de l'arbre avec accusés de réception, file hors ligne |
| 6. ORBAT | ✅ arbre éditable (console et téléphone), glisser-déposer au doigt + menu « placer dans », sections / groupes / équipes de feu, nomination des chefs (grade de la fonction), droits hiérarchiques, symbole APP-6D, fréquence et couleur d'escouade sur la carte, ORBAT diffusé en direct |
| 7. Outils | ✅ boussole degrés + millièmes, mesure multi-segments (distances, azimuts, virages), profil altimétrique IGN réductible (D+/D−), coordonnées DD / DMM / DMS / MGRS / UTM, unités de distance et d'azimut au choix (réglages de la carte, D74), grille MGRS, bloodhound vers allié ou objet, mode nuit |
| 8. Zones & géofences | ✅ polygone / rectangle / cercle / ligne tracés par l'orga, types et couleurs, visibilité par équipe, nom caché aux joueurs (D80), déclencheurs entrée/sortie calculés en PostGIS (anti-rebond, cooldown, qui déclenche), alertes ciblées avec message à variables, journal d'événements en direct, quadrillage lettres/chiffres à la taille de carré choisie (orga, D58) |
| 9. Perks | ✅ registre de perks, dotations par équipe (utilisations, grades, cooldown, réglages), lancement depuis la roue contrôlé par le serveur, drone (arrivée, durée, révélation des ennemis à la seule équipe lanceuse, icône UAV en orbite), brouilleur (neutralise les drones adverses, « signal perdu », coupure du chat et carte adverse brouillée en option), satellite (toute la carte, imbrouillable), arrêt par l'orga, journal |
| 10. Hors-ligne & robustesse | ✅ cartes hors ligne (emprise ou zone affichée, service worker cache d'abord), photo live / marqueurs / zones / chat gardés sur l'appareil, trace GPS gardée pendant une coupure et versée à l'historique, reconnexion immédiate, badge réseau, économie automatique sur batterie faible, limites de débit par session, test de charge 200 joueurs (docs/LOADTEST.md) |
| 11. Replay | ✅ carte reconstituée à tout instant (joueurs interpolés, escouades, marqueurs, dessins, zones, perks avec leur durée réelle, éclairs d'événements), frise (curseur, lecture/pause, ±10 s / ±1 min, ×1 à ×60, repères filtrables, horloge), traînées, filtres équipe / escouade / couches, vue globale ou « comme l'équipe X », tirage BLUFOR/REDFOR ou vraies couleurs, journal et chat synchronisés, chargement par tranches, export JSON rouvrable, partie en cours en différé |
| 12. API ouverte | ✅ clés API par application (droits par ressource déduits des tags, restriction par partie, révocation, console super-admin), webhooks signés HMAC (statut, arrivées, zones, perks, messages, ordres ; nouveaux essais, anti-SSRF), exports GeoJSON / GPX / KML / CoT, import GeoJSON de zones, external_refs, bus de connecteurs, docs/API.md |
| 13. Photos & drones | ✅ photos posées depuis la roue (nom, couleur, vignette, plein écran, téléchargement ; D64), drones d'équipe (D65) : vidéo RTMP → HLS en écran scindé (portrait / paysage) ou plein écran (D138), position DJI Pilot 2 par code d'appairage (licence DJI requise) ; pas encore essayé sur un vrai drone |
| 14. App Android | ✅ Capacitor (D66) : position écran éteint (service de premier plan + notification), notifications natives, écran allumé, partage des photos et exports, mises à jour depuis le site sans Play Store, CI APK / bundle signé, règles de confidentialité, docs/ANDROID.md ; essayée dans l'émulateur, pas encore sur un vrai téléphone ni publiée |
| 15. App iPhone | 🟡 Capacitor (D67) : projet iOS, position écran éteint, cartes hors ligne sans service worker (protocole de tuiles), CI macOS (archive + envoi TestFlight par clé API), docs/IOS.md ; TestFlight interne en service ; test externe refusé (2.5.2) puis mise à jour à distance retirée (D107) ; modération des contenus (filtre, signalements, blocage) et suppression du compte orga dans l'app (D108) |
| 16. Modes de jeu | ✅ capture de drapeaux (D71) : drapeaux posés par l'orga (équipe de départ, verrou, conditions « tous / l'un de »), QR réutilisables d'une partie à l'autre (au compte de l'orga, planche imprimable), capture par scan sur place (délai facultatif : rester dans la zone, pause si ennemi ou verrou, D72 ; grades autorisés), flèches des conditions aux couleurs BLUFOR/REDFOR, conditions propres à chaque équipe (D75), calcul des points (tenue, valeur, bonus, score / temps / tous les drapeaux, corrections de l'orga, D76), perks verrou et alarme (brouillables), contrôle orga en direct, journal, replay, webhook ; escorte (D77) : joueur désigné à amener dans une zone d'arrivée par des zones d'étape (ordre imposé ou libre, flèches), temps à tenir avec pause hors zone, alertes aux adversaires (et fin du temps au choix, D81 ; zone qui clignote, bouton « Voir »), victoire arrivée / hors jeu / temps / fin |
| 19. Ruée, économie, analyse | ✅ perk « Interception radio » (messages rapides adverses captés dans un cercle, brouillable ; D84), bilan de fin de partie (distance, objectifs, perks, MVP) et carte de chaleur dans le replay (D85), ligne de vue selon le relief depuis un point, un objet ou un allié (D86), mode Ruée : secteurs pris dans l'ordre par présence, prises définitives, ligne de front (D87), arbitrage des secteurs par l'orga et flèches de capture au nom de chaque équipe (D90), ligne de front des drapeaux en option (D91), économie de perks : points de commandement gagnés aux objectifs, dépensés en perks, réglés par l'orga (D88) |
| 20. Arbitrage et terrain | 🟡 Marshall (D93) : invitation, vue omnisciente en lecture, canaux orga + staff, visible ou non des joueurs (symbole MP), bons points / avertissements au joueur ou à l'unité ; cheminement par points de passage avec vibration ; filtre d'affichage des unités ; missions (D94) : préparées, attribuées à équipe / commandement / unité / joueur, épinglées dans le chat avec accusés, photos, point sur la carte, verdict avec points, phases révélées une par une ou toutes, icônes, compte rendu, durée limitée, départ automatique (D120) ; profils d'options (D95) : outils des joueurs retirables (Complet / Réaliste / Minimal), marqueurs et photos refusés par le serveur ; terrains enregistrés (D96) : modèle au compte (réglages, équipes, ORBAT, perks, marqueurs, zones, drapeaux), rechargé dans un brouillon, export / import ; bilan PDF (D97) : sections au choix, instantanés de carte, carte de chaleur, stats par joueur et par unité, journal, messages |
| 23. Import / export KMZ | ✅ export de la carte en KMZ (zones, marqueurs, dessins, images ; D102) ; import des fichiers Google Earth / map.army / ATAK (D101) : repères en marqueurs, traits et surfaces en dessins ou en zones, images calées en images superposées, dossiers à cocher, couleurs gardées, visibilité au choix |
| 22. Images superposées | ✅ plans, vues aériennes et croquis importés par l'orga (D100) : déplacer, redimensionner, tourner par poignées sur la carte, recadrage sans déplacement, opacité, visibles par tous / une équipe / orgas, ordre d'empilement, hors ligne, terrains, replay |
| 21. Battle Royale | ✅ mode Battle Royale (D99) : solo (coéquipiers masqués) ou par équipes, cercle qui se referme par paliers (cercle suivant tiré au hasard) ou quadrillage dont les carrés se verrouillent (des bords ou au hasard), tolérance hors zone réglable avec bandeau, bips et vibration au joueur, élimination (hors zone, « hors jeu », orga), remise en jeu, victoire et fin de partie automatiques, journal, webhooks, replay |
| 24. BSE Médical | ✅ connecteur (D103) : partie BSE Médical liée depuis « Intégrations », équipes rattachées, bouton médical qui ouvre BSE Médical sur la bonne partie et revient seul après la carte tirée, journal (joueur, heure, position), webhook, croix au replay (filtre, durée) ; essayé de bout en bout contre une partie d'essai Firebase, pas encore dans les apps natives |
| 18. BravoSierraMortar | ✅ connecteur (D79) : session BSM liée depuis « Intégrations », mortier sur la carte de son équipe, trajectoire et obus en vol pour l'équipe qui tire, zone d'impact pour tous, alerte « touché » (et statut en option), journal, webhook ; vérifié contre une fausse base, jamais contre la vraie session Firebase |
| 17. Meshtastic | 🟡 relais hors réseau (D73) : module LoRa relié en Bluetooth (navigateur Chrome/Edge, apps Android/iPhone), positions, statuts, messages du canal d'équipe et marqueurs partagés à l'équipe chiffrés par équipe, affichés sans réseau et reversés au serveur par qui en a ; vérifié avec des trames simulées, jamais sur de vrais modules |
| 26. Sandbox | ✅ plan à plusieurs hors partie (D125) : ouvert sans compte depuis l'accueil, invités par lien ou QR, options bloquées par l'hôte, sans position ni replay, cadre à gros pointillés jaunes, 10 plans gardés sur l'appareil, fichiers exportés et chargés, partie en cours gardée à côté ; depuis une partie (D126) : invités de l'ORBAT, partie en transparence et en pointillé, import des dessins choisis au retour ; carte imprimée ou en PDF (D127) : feuilles A4 / A3 à cocher, du 1:2 500 au 1:50 000, marqueurs au choix ; pas encore essayé sur de vrais téléphones |
| 28. Arrêt de jeu, compte, front | ✅ arrêt de jeu en plein écran à accuser (D142), mot de passe oublié par e-mail (D141 ; demande `SMTP_URL` sur la VM), front collé à une zone avec terrain rempli (D143) ; pas encore essayé sur de vrais téléphones |
| 29. Notifications app fermée | 🟡 messages, ordres, arrêt de jeu, alertes de zone (D144) ; site essayé pour de vrai (page fermée), Android et iPhone contre de faux serveurs : clés Firebase et Apple à fournir |
| 30. Commandant IA | ✅ les 7 phases (D145, docs/COMMANDER.md) : un commandant par équipe rejoint par invitation, répond avec Ollama, connaît le terrain (IGN, relief), donne ordres et marqueurs (Muet, Validation, Autonome), réagit seul aux événements, quatre styles aux ordres distincts, deux camps étanches, salon Discord privé par camp ; essayé avec le vrai modèle et des joueurs simulés, pas encore avec de vrais joueurs ni un vrai compte Discord |
| 27. Mes parties | ✅ accueil sans quitter la partie, deux parties et deux sandbox à la fois, parties terminées avec compte à rebours, replay du joueur (deux équipes, rien de l'orga), enregistré sur l'appareil, export vers ordinateur (D128) ; pas encore essayé sur de vrais téléphones |
| 25. Groupe | ✅ roue d'un allié ou de soi (ligne de vue, distance, détails, modifications du chef), secteurs et formations (ligne, colonne, V, V inversé, L) placés selon les fonctions, fantômes, alerte aux hommes, rotation sur la route du chef (D121) ; pas encore essayé sur le terrain |
