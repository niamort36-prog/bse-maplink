# Décisions

Journal des choix de cadrage et techniques. Une décision ne se rediscute pas
sans raison nouvelle ; si on en change, on la barre et on ajoute la nouvelle
en dessous, datée.

## Réponses du propriétaire (2026-12-11)

| # | Question | Réponse |
|---|---|---|
| 1 | Source d'autorité | [SPEC.md](SPEC.md). L'ancien `CLAUDE.md` (projet Flutter/NestJS) est archivé dans `docs/archive/`. |
| 2 | Backend | **Option B** : Node + Fastify + Socket.IO + PostGIS. La Freebox n'est pas prête. Le service doit être **autonome** : n'importe quel orga peut créer un compte et lancer sa partie. |
| 3 | GitHub | Nouveau dépôt **public** sur le compte du propriétaire. |
| 4 | Connexion | Orgas : e-mail + mot de passe gérés par l'API. Joueurs : sans compte, jeton de session obtenu au scan du QR. |
| 5 | Icônes | Les PNG fournis (`assets/icons/`) sont le **catalogue de référence** des marqueurs. `milsymbol` pour les symboles joueurs/escouades. |
| 6 | Échelle | 100 joueurs simultanés au départ ; premiers tests à moins. |
| 7 | iOS / écran éteint | Option « maintenir l'écran allumé » au choix du joueur, provisoire. Capacitor gardé en réserve. |
| 8 | Orga | Un compte orga crée **plusieurs parties**. Une partie close reste consultable en archive. Le propriétaire est le seul super-admin. |
| 9 | Charte | S'inspirer de [bravosierraevents.com](https://bravosierraevents.com). |
| 10 | Langue | Français par défaut, anglais disponible dans les réglages. |

## D1 — Monorepo npm workspaces

```
packages/shared   types, schémas zod, grades, règles pures partagées
server/           API Fastify + Socket.IO + PostGIS (arbitre)
web/              Vite + React : Console Orga ET App Joueur
assets/icons/     catalogue PNG fourni (source de vérité des marqueurs)
assets/references captures d'inspiration
```

Une seule app web pour les deux interfaces : elles partagent la carte, les
symboles, l'i18n et le client API. La séparation est faite par les routes
(`/console/*`, `/app/*`, `/join/:token`) et par le code splitting : un joueur
ne télécharge pas le code de la console.

## D2 — MapLibre GL JS plutôt que Leaflet

Rotation de carte (suivre le cap, §4.2), rendu WebGL fluide avec 100+
symboles animés, filtres de style (mode nuit), et Terra Draw a un adaptateur
MapLibre. Leaflet serait plus simple pour le dessin mais ne tourne pas.

## D3 — Le serveur est l'arbitre ; le filtrage se fait avant l'émission

Socket.IO avec des rooms `game:<id>:orga`, `team:<id>`, `unit:<id>`,
`player:<id>`. Une donnée n'est émise que dans la room qui a le droit de la
voir : le cloisonnement ne dépend jamais du client (§0.5, §9). Les requêtes
REST passent par la même fonction de visibilité que la diffusion.

Le « cloisonnement en base » de §9 est assuré par une couche d'accès unique
(`server/src/access/`) que toutes les routes et la diffusion temps réel
utilisent. La RLS PostgreSQL n'apporte rien tant qu'aucun client ne parle
directement à la base (invariant API-first) ; on la reconsidère si un jour
c'est le cas.

## D4 — Authentification : jetons de session opaques

- Orga : `POST /api/v1/auth/register` et `/login` (e-mail + mot de passe,
  haché en argon2id). Inscription ouverte : n'importe quel orga crée son compte.
- Joueur : le scan du QR crée un `player` et une `membership`, puis renvoie
  un jeton de session.
- Dans les deux cas : jeton aléatoire 256 bits, seul son SHA-256 est stocké
  (`sessions`). Révocable immédiatement, pas d'expiration courte : un joueur
  hors réseau ne doit pas être déconnecté par une expiration (§4.1).
- Super-admin : le compte dont l'e-mail vaut `SUPERADMIN_EMAIL` reçoit le
  rôle `superadmin` à l'inscription.
- Le jeton voyage dans l'en-tête `Authorization: Bearer`, jamais dans une URL
  (sauf le jeton d'invitation, conçu pour être public et à usage limité).

## D5 — Validation et OpenAPI : zod partagé

Les schémas zod de `packages/shared` valident les entrées côté serveur et
typent le client web. `fastify-type-provider-zod` génère l'OpenAPI 3, exposé
sur `/api/docs` ; `npm run openapi` l'écrit dans `docs/openapi.yaml` (§10).

## D6 — Drizzle ORM + SQL PostGIS explicite

Drizzle pour le schéma et les migrations versionnées. Les géométries sont des
colonnes `geometry(…, 4326)` ; les calculs spatiaux (géofences, révélation
drone) s'écrivent en SQL PostGIS explicite, pas en JS.

## D7 — Fonds de carte vérifiés (GetCapabilities du 2026-12-11)

| Fond | Couche WMTS | Matrice | Format |
|---|---|---|---|
| Plan | `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2` style `normal` | `PM_0_19` | png |
| Satellite | `ORTHOIMAGERY.ORTHOPHOTOS` style `normal` | `PM_0_19` | jpeg |
| Relief | `ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW` style `estompage_grayscale` (surcouche sur le Plan) | `PM_0_15` | png |
| Secours | OpenStreetMap standard | — | png |

**SCAN 25 n'est pas disponible** sans clé (absent des capacités publiques).
Altimétrie : `https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevationLine.json`
avec `resource=ign_rge_alti_wld` — testé, répond sans clé.

Les fonds de carte sont déclarés dans un registre (`web/src/map/basemaps.ts`) :
en ajouter un ne touche pas au reste (§0.6).

## D8 — Charte graphique (d'après bravosierraevents.com)

Relevé sur le site : fond `#0A0F0F`, texte `#ABABAB`, accent or `#A48323`,
titres en majuscules, polices **Rajdhani** (corps et titres) et
**Sofia Sans Condensed** (navigation). On y ajoute **JetBrains Mono** pour les
données (coordonnées, heures, fréquences, §6).

Pour la lisibilité en plein soleil (§6), le texte principal est éclairci
(`#D8D8D8`) et l'or est relevé en `#C9A23A` pour les éléments actifs. Les
polices sont **embarquées** (paquets `@fontsource`) : aucune police distante,
l'app doit rester lisible hors ligne.

Les couleurs BLUFOR/REDFOR/neutre/inconnu (§4.3) sont indépendantes de la
charte : bleu `#4DA3FF`, rouge `#FF4D4D`, vert `#4DCC66`, jaune `#FFD24D`.

## D9 — Catalogue d'icônes : manifeste généré

`assets/icons/` est lu au build : un script produit `icons.json` en
déduisant l'affiliation du suffixe du fichier (`hostile`, `neutre`,
`inconnu`, sans suffixe = ami). Les fichiers fournis ne sont jamais renommés.
Les icônes sans variantes (points de contrôle : rally point, checkpoint…)
sont des « mesures de coordination » sans affiliation.

## D10 — Hébergement

- **Front** : GitHub Pages via GitHub Actions. Routage SPA par le fichier
  `404.html` (GitHub Pages ne connaît pas `/join/<token>`).
- **Back** : image Docker + `docker-compose.prod.yml` (API + PostGIS),
  déployable tel quel sur la Freebox (Cloudflare Tunnel) ou sur n'importe
  quel VPS. En attendant, il tourne en local.
- Le front publié sur Pages est en HTTPS : l'API devra l'être aussi (le
  tunnel Cloudflare le fournit). L'URL de l'API est une variable de build
  (`VITE_API_URL`) et peut être surchargée dans les réglages de l'app.

## D11 — Internationalisation

`i18next` + `react-i18next`, fichiers `web/src/i18n/fr.json` et `en.json`.
Le français est la langue par défaut et la langue de référence : toute clé
existe d'abord en français. Les messages d'erreur de l'API sont des **codes**
(`INVITE_EXPIRED`…) accompagnés d'un texte français ; le client traduit le code.

## D12 — Tests

Vitest partout. Les tests serveur tournent contre un vrai PostGIS (Docker),
dans une base `bse_test` recréée à chaque lancement : les règles de
visibilité et de droits ne se testent pas avec des mocks.

## D13 — Réservé pour plus tard (architecture prête, pas de code)

- `Transport` (internet / mesh) côté client : interface unique pour positions
  et messages, implémentation Socket.IO seulement (§11).
- Capacitor : aucune API navigateur appelée directement hors de
  `web/src/platform/` (géolocalisation, wake lock, vibration, notifications),
  pour pouvoir la remplacer par les plugins natifs.
- `server/src/integrations/` : dossier des connecteurs tiers (§10).
- `server/src/perks/` : registre de modules de perks (§5).

## D14 — Jeton d'invitation (phase 2)

`<128 bits aléatoires>.<HMAC-SHA256(INVITE_SECRET) tronqué à 128 bits>`, en
base64url. La signature est vérifiée **avant** toute requête SQL : un jeton
forgé ne coûte rien au serveur. En base : le SHA-256 du jeton (recherche) et
le jeton chiffré en AES-256-GCM (clé dérivée d'`INVITE_SECRET`), pour pouvoir
**réafficher** le QR à l'orga ou au gradé qui l'a créé. Changer
`INVITE_SECRET` invalide toutes les invitations existantes.

Le quota d'utilisations est consommé par un `UPDATE … WHERE uses < max_uses`
atomique : deux scans simultanés ne le dépassent jamais (testé).

## D15 — Règles d'invitation : pure fonction partagée

`checkInvite()` (packages/shared) décide à partir de faits lus en base :
- orga : tout grade, y compris « orga » (niveau 1, sans équipe) ;
- commandant : grades inférieurs, dans toute sa faction ;
- capitaine et chef de groupe : grades inférieurs, **dans le sous-arbre de
  leur unité** (une unité est obligatoire) ;
- joueur : personne.
Le client l'utilise pour proposer des choix plausibles ; le serveur l'applique.

## D16 — Deux sessions par appareil

Un même navigateur peut porter une session orga (console) et une session
joueur (app), stockées séparément. Chaque requête dit laquelle elle utilise.
Une erreur réseau ne déconnecte jamais ; seul un 401 du serveur efface la
session concernée.

## D17 — Accès refusé = 404

Un orga qui demande une partie dont il n'est pas orga reçoit 404, pas 403 :
on ne révèle pas l'existence des parties des autres.

## D18 — Reporté

- Export / import JSON d'une partie (§3.1, « option ») : phase 12, avec l'API ouverte.
- Dessin libre de l'emprise : l'emprise est pour l'instant le rectangle de la
  vue ; le polygone libre arrive avec les outils de zone (phase 8).
- Retrait d'un joueur par l'orga (§3.7) : phase 3, avec le pilotage en direct.

## D19 — Symboles APP-6D en SIDC numérique

Les symboles sont des SIDC APP-6D à 20 chiffres dessinés par milsymbol
(`packages/shared/src/symbology.ts`). Les codes d'entité viennent des tables
de milsymbol (infanterie 121100, reconnaissance 121300, tireur d'élite 121500,
médical 161300, radio 110700, génie 140700, systèmes sans pilote 121900).
Aucun code n'est inventé : APP-6D n'a pas d'unité « mitrailleur », le rôle MG
garde donc le symbole infanterie. L'échelon (équipe 11, groupe 12, section 13)
est porté par le symbole d'escouade.

## D20 — Cadence GPS, anomalies, historique

- Envoi (§7) : toutes les 3 s si déplacement ≥ 5 m, battement à 30 s ; mode
  économie 10 s / 15 m / 60 s. Le serveur ignore tout ce qui arrive à moins
  d'1 s d'intervalle.
- Téléportation (§9) : déplacement > 100 m à plus de 55 m/s. La position est
  rejetée et l'orga alerté (`orga:alert`, journal `gps_anomaly`). Si la
  position suivante confirme le saut, il est accepté : un premier relevé faux
  (position par antenne) ne bloque pas un joueur indéfiniment.
- Positions suivies en `open`, `running`, `paused` ; l'historique du replay
  n'est écrit qu'en `running` et `paused`.

## D21 — Présence en mémoire, un seul processus

Connecté / déconnecté se calcule en mémoire (nombre de sockets par membre).
Suffisant pour 100–200 joueurs sur un processus. Plusieurs instances
demanderont l'adaptateur Redis de Socket.IO et une présence partagée.

## D22 — Repli en escouades côté client

Le repli au dézoom (§4.4) est de l'affichage, pas une règle de jeu : le client
le calcule (`aggregateByUnit`, pur et testé) à partir des données que le
serveur lui a déjà filtrées. Seuil par partie (`aggregationZoom`, défaut 15),
réglable par l'orga. Le symbole d'escouade se place sur le chef déclaré, sinon
le plus gradé de l'unité, sinon le chef de l'unité parente.

## D23 — Limite d'adhésion par IP et par invitation

Au briefing, des dizaines de joueurs partagent une même IP (wifi du terrain,
4G derrière le NAT de l'opérateur). Les routes d'aperçu et d'adhésion sont
donc limitées par couple (IP, invitation) et non par IP seule. Le jeton étant
signé, en essayer au hasard échoue sans toucher la base.

## D24 — Retrait d'un joueur

L'orga retire un membre : `removedAt` posé (l'historique reste pour le
replay), sessions révoquées, sockets coupés, équipe et orgas prévenus. Le
téléphone retiré constate la révocation, efface sa session et tout ce qu'elle
affichait, et l'explique au joueur.

## D25 — Dessin maison plutôt que Terra Draw

La spec suggère Terra Draw. Le tracé est fait maison (touches successives,
`MapObjectTools.tsx`) : il est conçu pour le doigt (gros boutons « retirer le
point / terminer »), n'ajoute pas de dépendance, et se limite aux 5 formes
demandées (ligne, flèche, polygone, rectangle, cercle). Un cercle est stocké
en centre + rayon et dessiné en polygone. Terra Draw reste une option si l'on
veut un jour éditer les sommets un à un.

## D26 — Objets de carte : portée, droits, id client

- Portées (§4.5) : moi seul, mon escouade, mon équipe, une personne de mon
  équipe (jamais un ennemi). « Mon escouade » = l'unité du poseur **et ses
  sous-unités** : un marqueur posé par un capitaine au niveau section est vu
  de ses groupes. Pour cela, chaque membre rejoint la room de son unité et
  de toutes ses unités parentes.
- Droits : le poseur ; un supérieur de la même équipe (le commandant partout,
  en dessous dans sa branche), à condition de voir l'objet ; l'orga tout.
  Règles pures `canSeeObject` / `canEditObject`, appliquées par le serveur et
  reprises par le client pour ne proposer que ce qui passera.
- Un objet invisible et un objet inexistant donnent la même 404.
- Restreindre la portée envoie `object:removed` à ceux qui ne le voient plus.
- L'id est fourni par le client : la file hors ligne peut renvoyer une pose
  sans créer de doublon. Suppression douce, chaque version dans
  `map_object_history` (replay).
- L'orga voit, modifie et supprime tout ; il ne pose pas encore d'objets
  (ils viendront avec les zones, phase 8).
- Partie terminée ou archivée : carte en lecture seule.

## D27 — File hors ligne (MVP §13)

Les poses, modifications et suppressions passent par une file persistée sur
l'appareil (`bse.outbox`). Elles s'affichent tout de suite (⟳ et heure
locale), puis partent dans l'ordre à la reconnexion. Si le serveur refuse une
action, elle est abandonnée et la vérité serveur rechargée : le serveur
arbitre. Les messages rejoindront cette file en phase 5.

## D28 — Limites de débit relevées

Génération de QR : 300 par minute (et non 60) — imprimer une planche de QR
individuels pour 100 joueurs dépassait l'ancienne limite.

## D29 — Canaux de chat

- Cinq canaux (§4.8) : équipe, escouade (l'unité de l'émetteur et ses
  sous-unités, comme pour les marqueurs), commandement (commandant et
  capitaines, room `command:<équipe>`), orga, messages privés.
- Canal orga : un fil par équipe, plus les annonces à toutes les équipes.
  L'orga n'écrit que là ; il lit tous les canaux en « écoute ».
- Message privé : seulement à un membre de sa propre équipe.
- Règles pures `canReadMessage` / `canSendMessage` (shared). Le serveur
  n'émet qu'aux rooms autorisées et filtre l'historique par la même règle.
- Accusés de lecture simples : qui a lu, renvoyé à l'émetteur. L'orga n'en
  produit pas (il lit tout, cela fausserait les accusés).
- Position jointe : un simple point (lon/lat) ; la toucher centre la carte.
- Messages rapides : réglés par l'orga dans les réglages de la partie
  (6 par défaut, 12 au plus), un geste pour les envoyer.

## D30 — Ordres

- Un ordre vise un nœud de l'arbre (ou toute l'équipe) et descend à toutes
  les unités en dessous (§4.9). Les destinataires sont **figés à l'émission** :
  l'accusé « 3/5 reçus » reste juste même si quelqu'un change d'escouade.
- Qui ordonne : l'orga partout ; le commandant à toute son équipe ;
  capitaine et chef de groupe à leur unité et en dessous ; un joueur jamais.
- Un ordre non acquitté s'affiche par-dessus la carte jusqu'à « Bien reçu ».
- Messages et ordres passent par une file hors ligne persistée (même
  principe que D27, id fourni par le client).

## D31 — Notifications

Vibration + badge toujours ; notification système seulement quand l'app
n'est pas au premier plan, après accord explicite du joueur (bouton dans le
chat : les navigateurs exigent un geste). Passage par le service worker
quand il existe (seule voie sur Android). Sur iOS, une PWA ne reçoit de
notification que si elle est installée sur l'écran d'accueil ; les
notifications en arrière-plan fiables viendront avec Capacitor (D13).

## D32 — Droits sur l'ORBAT

- L'orga gère tout ; le commandant toute son équipe ; un capitaine ou un chef
  de groupe son unité et ce qu'il y a dessous (règles pures `canManageUnit`,
  `canCreateUnit`, `canRestructureUnit`, `canPlaceMember` dans shared/orbat.ts,
  reprises par le client pour n'afficher que les gestes possibles).
- On ne déplace ni ne supprime sa propre unité, et on ne déplace jamais un
  supérieur ni un égal.
- Prendre un joueur « sans unité » demande d'être capitaine ou plus ; le
  rendre « sans unité », commandant ou orga.
- Supprimer une unité fait remonter ses sous-unités d'un cran ; ses joueurs
  restent dans la partie, sans unité.
- ORBAT figé quand la partie est terminée ou archivée.

## D33 — Nommer un chef change le grade

Nommer le chef d'une unité lui donne le grade de la fonction : capitaine pour
une section, chef de groupe pour un groupe ou une équipe de feu. Il faut donc
être au-dessus de ce grade pour le nommer (le capitaine nomme les chefs de
groupe, le commandant les capitaines). L'ancien chef redevient joueur s'il
n'avait que ce grade et ne commande rien d'autre ; un chef qui change d'unité
quitte sa fonction. Le grade ne se modifie pas autrement pour l'instant.

## D34 — Changement d'unité ou de grade : reconnexion forcée

Les rooms d'un joueur (unité, unités parentes, commandement) et ses droits
sont fixés à la connexion. Quand l'ORBAT change son unité ou son grade, le
serveur coupe ses connexions (`disconnectSockets`) : le client vérifie sa
session et se reconnecte aussitôt, avec les bonnes rooms et une photo
fraîche. Plus simple et plus sûr que de recalculer les rooms à chaud.

## D35 — ORBAT : glisser-déposer maison, symbole et couleur

- Le glisser-déposer HTML5 ne marche pas au doigt : poignée ⠿ en Pointer
  Events, cible trouvée sous le doigt. Un menu « Placer dans… » fait la même
  chose sans glisser (accessibilité, gants).
- Symbole d'unité choisi parmi 7 entités APP-6D déjà vérifiées
  (infanterie, reco, tireurs, médical, transmissions, génie, drones).
- La couleur d'escouade colore le nom d'escouade et les indicatifs ; le
  symbole reste bleu ami (BLUFOR, §4.3) pour ne pas brouiller ami/ennemi.
- En zoom proche, le chef porte le nom et la fréquence de son escouade.

## D36 — Profil altimétrique : appel direct à la Géoplateforme IGN

- Service `elevationLine` de `data.geopf.fr/altimetrie/1.0/calcul`, ressource
  `ign_rge_alti_wld` (vérifié le 11/12/2026 : public, sans clé, CORS ouvert,
  limité à quelques requêtes par seconde).
- Appelé depuis l'appareil comme les tuiles, pas via notre API : aucune donnée
  de jeu n'y transite. Requête seulement quand le panneau Profil est ouvert,
  avec 400 ms d'attente après la dernière modification du tracé.
- 20 à 200 échantillons (≈ 1 tous les 10 m). Valeurs −99999 (hors
  couverture) ignorées. D+ et D− sont la somme brute des écarts entre
  échantillons.

## D37 — Coordonnées et grille MGRS

- Libellés MGRS : librairie `mgrs` (spec), groupés « 31T DN 12345 67890 »
  pour la lecture radio. L'UTM est calculé par une série de Krüger maison :
  au mètre près face à `mgrs` (testé), ce qui permet de tracer la grille.
- Grille : 1 km à partir du zoom 12, 10 km du zoom 9 au zoom 12, rien en
  dessous. Au-delà de 120 lignes, rien n'est tracé. Numéros en images canvas
  (pas de glyphes distants).
- Format au choix dans les Réglages ; toucher les coordonnées du HUD passe au
  format suivant.

## D38 — Boussole, mesure, bloodhound : outils locaux

- Ces outils restent sur l'appareil : rien n'est envoyé au serveur ni partagé.
  Pour partager un tracé, on dessine une ligne (phase 4).
- La boussole tourne avec la carte : son nord reste le nord vrai, l'index
  rouge donne l'azimut du haut de l'écran.
- Mesure : depuis la roue (appui long). Pendant une mesure, les touches
  ajoutent des points ; la roue et la sélection d'objets sont suspendues.
- Bloodhound : toucher un allié, ou « Suivre » sur un objet. Distance et
  azimut sont recalculés à chaque position reçue.

## D39 — Zones : posées par l'orga, déclencheurs invisibles des joueurs

- Formes : polygone, rectangle, cercle (centre + rayon), ligne (visuelle, sans
  intérieur ni déclencheur). Types en registre (`ZONE_TYPES`), chacun avec
  une couleur par défaut qui suit le type tant que l'orga n'en choisit pas
  une autre.
- Visibilité : toutes les équipes (room `game:`), certaines équipes (rooms
  `team:`), ou orga seulement. Un joueur reçoit la zone **sans ses
  déclencheurs** : savoir qui est alerté serait une information de jeu.
- Tracé et édition dans la vue Direct de la console (onglet Zones) : la carte
  live sert aussi à préparer la partie. La création est immédiate (nom par
  défaut), puis l'éditeur s'ouvre.
- Les joueurs gardent les zones en cache local (affichage hors ligne).

## D40 — Géofences évaluées par le serveur, à chaque position

- À chaque position acceptée, **et seulement si la partie est en cours**, une
  requête PostGIS (`ST_Covers`, `ST_DWithin` en géographie pour les cercles,
  index GiST) donne les zones à déclencheurs qui contiennent le point.
- L'anti-rebond (`stepFence`, pur et testé) est tenu en mémoire, par membre
  et par déclencheur : il faut rester `dwellSeconds` dans le nouvel état. Le
  premier relevé apprend l'état sans déclencher : un joueur déjà dans la
  zone au lancement, ou après un redémarrage du serveur, n'« entre » pas.
- Cooldown par membre et par déclencheur. Infos du membre (grade, équipe,
  nom) en cache 30 s, oubliées dès qu'un changement d'ORBAT le touche.
- Alertes : orga, le joueur, son équipe ou son commandement, les équipes ou
  commandements adverses, des personnes précises. Elles ne portent **aucune
  coordonnée**, seulement le message composé par l'orga ({joueur}, {equipe},
  {zone}, {heure} à l'heure de la partie).

## D41 — Journal d'événements

- Une seule table, `event_log` (pas de `zone_events` séparée) : entrées et
  sorties de zone (événements clés), versions de zones (pour le replay),
  statuts, anomalies GPS, retraits.
- `logEvent` enregistre puis pousse `journal:new` aux orgas ; `GET
  /games/:id/journal` relit l'historique (orga seulement).
- Les objectifs (§3.4) ne font pas partie de cette phase : une zone de type
  « Objectif » en tient lieu visuellement en attendant.

## D42 — Moteur de perks : registre, dotations par équipe

- Un perk = une entrée de `PERK_REGISTRY` (shared) : schéma zod de ses
  réglages, valeurs par défaut, icône du catalogue. Ajouter un perk ne
  touche ni aux routes ni au moteur de lancement.
- Dotation par équipe (`perk_grants`, une ligne par équipe et par perk) :
  utilisations (vide = illimité), grades autorisés (par défaut commandant,
  capitaine, chef de groupe), cooldown d'équipe, réglages.
- Le serveur seul décide d'un lancement : partie en cours, perk accordé,
  grade, quota (lancements comptés en base), cooldown depuis le dernier
  lancement de l'équipe. Verrou en mémoire par équipe et perk contre le
  double appui. Codes d'erreur `PERK_LEVEL`, `PERK_QUOTA`, `PERK_COOLDOWN`,
  `GAME_NOT_RUNNING`.
- Lancement depuis la roue (appui long → Perks), sur le point touché.

## D43 — Drone et brouilleur : effets calculés par une boucle serveur

- Une boucle d'une seconde (`PerkService.tick`) lit les perks en cours.
  Drone actif : toutes les `refreshSec`, requête PostGIS des ennemis à
  position fraîche dans le cercle, envoyée en `perk:reveal` **à la seule
  room de l'équipe lanceuse**. Les révélés sont dessinés en REDFOR, sans nom
  ni unité (seulement rôle et position).
- L'icône du drone (UAV.png du catalogue) n'est envoyée qu'aux équipes
  prévues par l'orga (personne, l'équipe lanceuse, toutes, certaines). Le
  nom du lanceur n'est donné qu'à son équipe et aux orgas.
- Un brouilleur ennemi qui chevauche le cercle d'un drone le **neutralise
  définitivement** (« signal perdu » au lanceur si l'option est cochée).
  Arrêter le brouilleur ne ranime pas le drone.
- Le brouilleur n'est visible que de son équipe (et des orgas).
- Option « perturber le chat » : un joueur dont la dernière position est
  dans un brouilleur adverse ne peut plus émettre (`JAMMED`).
- Option « masquer les positions de l'équipe qui l'a posé » (§5.2) **non
  faite** : la seule façon de voir l'ennemi étant le drone, et le drone
  étant neutralisé par le brouilleur, elle n'ajouterait rien aujourd'hui.
  À reprendre si un autre perk de détection arrive.
- Pas d'icône « brouilleur » dans le catalogue : la zone est un cercle
  teinté, sans symbole, en attendant une icône du propriétaire.
- L'orga peut arrêter un perk en cours depuis la vue Direct.

## D44 — Cartes hors ligne : téléchargement de l'emprise

- Service worker écrit à la main (`web/src/sw.ts`, mode `injectManifest`) :
  l'application en précache, et les tuiles servies **cache d'abord**.
- Deux caches : `bse-tiles-offline` (tuiles téléchargées exprès, jamais
  purgées automatiquement) et `bse-tiles` (tuiles vues en naviguant,
  3 000 au plus, 30 jours).
- Le joueur télécharge l'emprise de la partie (à défaut, la zone affichée),
  zoom 10 jusqu'au détail choisi (15 à 18), pour un ou plusieurs fonds IGN.
  Estimation affichée avant, plafond de 6 000 tuiles.
- **OpenStreetMap n'est pas téléchargeable** : ses règles d'usage
  interdisent le téléchargement en masse. Ses tuiles vues restent en cache.

## D45 — Trace GPS gardée pendant une coupure

- Hors ligne, en jeu, l'app garde la trace à la même cadence que l'envoi en
  direct (1 200 points au plus, conservée si la page est rechargée) et la
  verse au retour du réseau (`position:backlog`, ou
  `POST /me/position/backlog`).
- Le serveur ne garde que les points datés entre la dernière position
  enregistrée avant la coupure et maintenant (6 h au plus), espacés d'une
  seconde, sans saut invraisemblable. Ils vont **à l'historique seulement**
  (replay, colonne `offline`) : jamais diffusés, jamais position courante.
- Exception assumée à « l'horodatage serveur fait foi » : le serveur ne
  peut pas dater ce qu'il n'a pas reçu. Les points sont datés par
  l'appareil, corrigés de l'écart d'horloge mesuré à la connexion, et
  marqués `offline`.

## D46 — Caches locaux, reconnexion, économie automatique

- La photo live, les marqueurs, les zones et l'historique du chat (300
  messages, 100 ordres) sont gardés sur l'appareil, par identité : la carte
  rouverte sans réseau montre ce qu'on savait. Tout est effacé quand la
  session prend fin (départ, retrait par l'orga).
- Retour du réseau ou écran rallumé : reconnexion immédiate, sans attendre
  le prochain essai de Socket.IO (jusqu'à 10 s).
- Économie automatique sous 20 % de batterie hors charge, si le navigateur
  donne le niveau (Chrome Android oui, iPhone non). L'économie espace les
  envois (10 s) et accepte un relevé GPS plus ancien, mais garde la haute
  précision : un relevé par antenne ne sert à rien sur un terrain.

## D47 — Limites de débit par session, test de charge

- Le test de charge a montré que les limites des routes authentifiées
  (chat, objets…) comptaient **par IP** : sur un terrain où tout le monde
  partage une adresse, le chat entier aurait été plafonné à 60 messages par
  minute. Elles comptent désormais par session (empreinte du jeton). Les
  routes de connexion restent par IP (un faux jeton n'ouvre pas de nouveau
  compteur) ; les invitations restent par IP et par jeton (D23).
- `npm run loadtest --workspace server` simule N joueurs ; résultats dans
  `docs/LOADTEST.md`.

## D48 — Phase 11 repoussée

- À la demande du propriétaire, la phase 12 (API ouverte) passe avant la
  phase 11 (replay). Le replay reste à faire ; l'historique qu'il lira
  (positions, trace hors ligne, journal) est déjà enregistré.

## D49 — Clés API et droits déduits des routes

- Une clé = une application tierce, créée et révoquée par le **super-admin
  seul**, au nom d'un compte orga dont elle prend les parties (éventuellement
  restreintes à certaines). Elle n'a jamais les pouvoirs du super-admin.
- Format `bse_<jeton>` ; seule l'empreinte est stockée, la clé n'est montrée
  qu'une fois. Pas d'expiration : révocation (invariant offline-first, les
  sessions ne meurent pas seules).
- Droits `<ressource>:<read|write>` sur six ressources. Le droit d'une route
  est **déduit de son tag OpenAPI et de sa méthode** (`routeScope`) au
  montage : une route ajoutée plus tard est couverte sans y penser, et une
  route d'un tag inconnu est refusée aux clés (refus par défaut). Restent
  fermés : `/auth`, `/me`, `/admin`.
- Temps réel : droit `live:read`, vue orga via `orga:watch`.

## D50 — Bus d'événements et webhooks

- Le cœur publie sur un bus en mémoire (`app.bus`) ; les connecteurs
  (`server/src/integrations/`) s'y abonnent. Les événements du journal
  (zones, perks, retraits) sont publiés par `logEvent` ; les autres (statut,
  arrivée, message, ordre) là où ils naissent.
- Webhooks : POST JSON signé HMAC-SHA256 sur « timestamp.corps » (modèle
  Stripe), retentés à 2 s / 15 s / 60 s sur erreur réseau, 5xx ou 429,
  désactivés après 50 échecs consécutifs. Pas de file persistante : un
  redémarrage du serveur perd les nouveaux essais en attente (acceptable à
  cette échelle ; l'`id` de livraison permet au destinataire de dédoublonner).
- Anti-SSRF : HTTPS obligatoire, adresses internes refusées après
  résolution DNS, revérifiées à chaque envoi, pas de redirection suivie.
  `WEBHOOK_ALLOW_PRIVATE=true` lève ces gardes, en dev et en test seulement.
- `message.created` inclut les messages privés : le webhook appartient aux
  orgas, qui ont déjà l'écoute de tous les canaux (phase 5).

## D51 — Formats d'échange

- GeoJSON est le format pivot (tout : zones, dessins, positions, traces) ;
  GPX pour les traces ; KML pour zones et traces ; CoT pour ATAK (positions
  et marqueurs, amis/hostiles selon l'équipe choisie). Les cercles sont
  exportés en polygones de 48 côtés (GeoJSON n'a pas de cercle).
- Import : GeoJSON → zones (polygones et lignes), 200 au plus. Pas d'import
  CoT pour l'instant : un flux CoT entrant demande un connecteur ATAK
  permanent (TAK Server), à ajouter sur le bus le jour venu.
- `external_refs` exposés en lecture/écriture par entité (partie, équipe,
  unité, joueur) : une application y range ses propres identifiants.

## D52 — Replay

- Le replay est **reconstitué dans le navigateur** à partir de l'historique
  brut (positions, journal, versions des objets, perks) : le serveur ne
  « rejoue » rien. Les règles de reconstitution sont pures et testées
  (`packages/shared/src/replay.ts`), et la carte réutilise les couches de la
  vue live : une évolution de l'affichage profite aux deux.
- Chargement : les métadonnées d'un coup, les positions par créneaux de
  20 min autour du curseur (le courant et le suivant), chacun précédé du
  dernier point d'avant pour interpoler dès le début.
- Interpolation linéaire entre deux points espacés de moins de 2 min ; au-delà
  le joueur reste sur place, puis disparaît après 10 min sans point.
- Ce qui **n'est pas historisé** et prend donc son état final : l'ORBAT
  (unités, chefs) et l'équipe ou le grade d'un joueur. Un joueur déplacé en
  cours de partie apparaît dans sa dernière équipe pendant tout le replay.
- Vue « comme l'équipe X la voyait » : ses joueurs, les ennemis sous un de
  ses drones arrivés et non brouillés, ses objets, les zones et perks qui lui
  étaient visibles, les événements qui lui étaient adressés. Approximation
  assumée pour les objets : on montre tous ceux de l'équipe, même ceux qu'un
  seul de ses membres voyait.
- Couleurs : BLUFOR tiré au sort à l'ouverture, REDFOR en nuances de rouge
  distinctes ; l'orga peut retirer, choisir, ou revenir aux vraies couleurs.
  En vue d'équipe, l'équipe X est BLUFOR.
- Le statut de la partie (ouverte, en cours, en pause, terminée) entre
  désormais au journal (`game_status`, événement clé) : repères « début /
  fin de phase » de la frise. Les parties plus anciennes n'en ont pas.
- Export : un fichier `.replay.json` (métadonnées + toutes les positions),
  24 h de partie au plus. Il se rouvre dans la console (Console → Ouvrir un
  fichier) sans rien envoyer au serveur : c'est l'archive d'une partie
  purgée.
- Disponible dès qu'une partie a commencé, y compris en cours (différé) :
  « Actualiser » recharge l'historique jusqu'à maintenant.

## D53 — Hébergement de test : Freebox + Tailscale Funnel

- L'API tourne dans la VM Debian (ARM64) d'une Freebox Delta / Ultra :
  allumée en permanence, gratuite. Docker Compose, comme sur un futur
  serveur : changer de machine = relancer `deploy/install.sh` et restaurer
  une sauvegarde.
- Accès public par Tailscale Funnel : HTTPS et adresse fixe sans nom de
  domaine ni port ouvert sur la box. Écarté : le tunnel Cloudflare rapide
  (adresse qui change à chaque redémarrage) ; Cloudflare Tunnel nommé
  demande un domaine, à reprendre au passage sur un vrai serveur.
- PostGIS : image `imresamu/postgis` (multi-architecture, même mainteneur),
  l'officielle n'existant qu'en amd64.
- Sauvegarde `pg_dump` quotidienne gardée 14 jours dans `backups/`, à copier
  hors de la box. L'API n'écoute que sur 127.0.0.1 : le public passe
  uniquement par le tunnel.

## D54 — Marqueurs et dessins posés par l'orga

- L'orga pose marqueurs et dessins depuis l'onglet Direct de la console, dès le
  brouillon : la carte se prépare avant la partie, comme les zones.
- Partage propre à l'orga : toutes les équipes (`shareScope: all`, diffusé à
  `game:<id>`), une équipe choisie (`team` + `teamId`), ou les orgas seulement
  (`self`). `all` est refusé aux joueurs.
- Un objet de l'orga n'a pas de propriétaire (`ownerMembershipId` nul, affiché
  « Orga ») : aucun joueur ne peut le modifier ni le supprimer. L'orga ne
  change pas la portée des objets des joueurs.

## D55 — Motifs de trait et de remplissage, ordre du catalogue

- Les dessins « dessin barbelés » et « dessin fortifié » fournis ne sont plus
  des marqueurs : ce sont des motifs de trait (`style.pattern` : `barbed`,
  `fortified`), appliqués aux traits, aux bords des dessins et des zones, dans
  la couleur choisie (map/patterns.ts). Les fichiers restent intacts.
- Remplissage des surfaces (`style.fillPattern`) : plein, grillagé ou hachuré,
  pour les dessins comme pour les zones de l'orga.
- Un style enregistré avant ces champs est complété à la lecture
  (`objectStyleWithDefaults`, `zoneStyleWithDefaults`), replay compris.
- Sélecteur d'icônes : unités (infanterie en tête), puis mesures de
  coordination, puis structures (`structure …`).
- Le liseré de couleur des mesures de coordination épouse la forme de l'icône
  (silhouette teintée) au lieu d'un rectangle plein.

## D56 — Flèche « axe d'effort » et symbole de commandement

- Une flèche a une forme (`style.arrowStyle`) : `line` (trait et pointe
  pleine) ou `axis` (axe d'effort : deux traits parallèles qui suivent le
  tracé, pointe en contour, arrière ouvert), d'après le modèle map.army fourni
  par le propriétaire. Largeur proportionnée à la longueur ; le tracé
  enregistré reste l'axe central (objects/geometry.ts `axisArrow`).
- ORBAT : symbole `command`, entité APP-6D non spécifiée (000000) que
  milsymbol dessine en cadre vide.

## D57 — Mise en page : console dense sur PC, en-têtes courts sur téléphone

- Les cibles tactiles de 56 px (gants, §4.2) restent la règle sur téléphone.
  Sur grand écran à souris (`min-width: 1000px` et `pointer: fine`), la console
  passe à 40 px et resserre marges et champs : chaque onglet tient sur un écran
  1440×900.
- Console sur PC : largeur portée à 1680 px ; titre, statut et retour sur une
  ligne ; barre d'onglets collée en haut ; carte Direct à la hauteur de
  l'écran ; frise du replay visible sans défiler ; ORBAT et perks en une
  colonne par équipe.
- L'onglet ouvert est gardé dans l'adresse (`#live`…) : un rechargement y
  revient.
- Invitations : les actives d'abord, les expirées, épuisées ou révoquées
  repliées.
- Téléphone :
  - En-tête de console compact, onglets sur une ligne qu'on fait glisser et
    collés en haut : l'en-tête passe de ~650 px à ~190 px.
  - Champs de la console à 48 px.
  - Cases à cocher à leur taille.
  - Ligne de saisie du chat et des ordres sans débordement.
  - Menu joueur : « Inviter » ouvre une vue séparée avec retour, les limites
    facultatives sont repliées.
  - Les fenêtres du joueur montent jusque sous le bandeau.

## D58 — Quadrillage lettres / chiffres posé par l'orga

- Nouveau type de zone `grid`, créé seulement depuis la console d'une partie
  (bouton « Quadrillage » de l'onglet Zones du Direct). Les joueurs le voient
  selon la visibilité de la zone ; ils ne peuvent ni le créer ni le modifier,
  comme toute zone.
- Le quadrillage se trace avec un rectangle. `style.gridSize` donne le côté
  d'un carré en mètres (10 à 5000), au plus 60 carrés par côté.
- Une taille ronde est proposée à la création, pour environ 10 carrés au plus
  par côté.
- Colonnes repérées par des lettres d'ouest en est (A… Z, AA…), lignes par des
  chiffres du nord au sud : un carré se nomme « C4 ». Les lettres figurent en
  haut et en bas, les chiffres à gauche et à droite.
- La grille part du coin nord-ouest en carrés entiers : la dernière colonne et
  la dernière ligne peuvent dépasser un peu le tracé.
- Pas de remplissage, pas de déclencheur : c'est un repère, pas une géofence.
  La règle est vérifiée par le serveur (`gridZoneProblem`) à la création et à
  la modification.
- Le calcul est pur et partagé (`shared/grid.ts`). Les repères sont dessinés en
  images, sans glyphes distants.

## D59 — Sortie rapide : inviter des amis sans créer de partie

- Depuis la carte libre (accueil → « Ouvrir la carte »), le bouton 👥 crée une
  sortie rapide sans compte : `POST /quick-games` (pseudo, indicatif, rôle,
  nom du groupe facultatif).
- Le serveur crée une partie `kind = 'quick'`, en cours, sans créateur
  (`created_by` nul). Elle a une seule équipe et les grades par défaut. Le
  créateur y est **commandant** et reçoit sa session de joueur.
- Le créateur invite par QR avec les règles habituelles des gradés : grade
  strictement inférieur, sa seule équipe. Le menu s'ouvre directement sur
  l'invitation.
- Personne n'est orga, d'où les limites voulues par le propriétaire : ni
  faction adverse, ni perks, ni zones, ni console.
- Côté interface, l'entrée Perks de la roue et le canal de chat « Orga » sont
  masqués.
- Effacement : la partie entière (positions, chat, objets, sessions) et les
  joueurs devenus orphelins disparaissent :
  - 72 h après la création (`expires_at`) ;
  - ou 10 min après « Terminer la sortie », réservé au créateur
    (`POST /me/quick-game/end`). Le délai laisse au groupe le temps de voir
    « Partie terminée ».
- Purge toutes les 10 min (`purgeQuickGames`). Les appareils sont coupés et
  oublient leur session au `/me` suivant (401).
- Création limitée à 20 par heure et par adresse : c'est rare, même pour un
  terrain entier derrière une seule IP.

## D60 — Icônes vertes rattachées, pose rapide d'un ennemi, suivi tracé sur la carte

- « motorized neutre » et « transport neutre » sont les variantes neutres
  d'« infantry motorized » et de « transportation », fournies sous un autre
  nom. Le catalogue les rattache par alias (`KEY_ALIASES`) au lieu d'en faire
  deux unités vertes en double. Les fichiers ne sont pas renommés. Un test
  vérifie que chaque unité du vrai catalogue a son icône « ami ».
- Roue : bouton rouge plein « Ennemi » (icône « infantry hostile »), placé à
  gauche de la roue.
  - Un appui pose aussitôt un marqueur d'infanterie hostile à l'endroit
    touché, avec le partage par défaut.
  - On le modifie ensuite comme tout marqueur (roue d'édition).
- Suivi (bloodhound) :
  - Sur la carte, en charte BSE (et non dans le style d'une autre
    application) : trait pointillé or sur liseré sombre de soi à la cible,
    anneau d'or autour de la cible (map/trackLayer.ts).
  - Au milieu, une plaque sombre à barre d'or : distance en or condensé,
    azimut au dixième de degré en chiffres mono (image dessinée, sans
    glyphes).
  - Bandeau du bas : nom de la cible, millièmes et arrêt, avec la même barre
    d'or à gauche.

## D61 — Carte brouillée, satellite, icônes au trait

- Brouilleur, option `jamMap` (désactivée par défaut) : les adversaires
  présents dans la zone perdent leur carte.
  - Marqueurs, dessins, positions alliées et suivi sont masqués ; on ne voit
    plus que soi. Des parasites couvrent l'écran avec le temps restant.
  - Le serveur décide qui est brouillé à chaque tour de la boucle (dernière
    position connue), l'annonce au joueur (`perk:mapJammed`, et
    `mapJammedUntil` dans `GET /perks`) ; le client applique l'effet.
  - Les données restent sur le téléphone (caches, file hors ligne) : c'est
    un effet de jeu, pas une barrière de sécurité. Les zones de l'orga
    restent affichées.
- Satellite (`satellite`) : révèle tous les ennemis de la carte à l'équipe
  lanceuse pendant son passage.
  - Pas de cercle (rayon 0). Arrivée annoncée (30 s par défaut), passage
    court (60 s).
  - Aucun brouilleur ne l'arrête. Le replay le rejoue (`memberVisibleTo`).
- Emoji en couleur remplacés par des icônes au trait de la couleur du texte
  (`ui/Icon.tsx`, tracés maison) : messagerie (enveloppe), groupe, position,
  radio, batterie, corbeille, réglages, déclencheurs, plein écran, perks.
  Les symboles typographiques monochromes (☰, ⚑, ✕…) restent.

## D62 — Accueil : logo BSE et grand titre

- Le titre de l'accueil devient le logo Bravo Sierra Events à côté de
  « MAPLINK » en grand, avec la devise dessous (empilés sur téléphone).
- Le logo est repris de l'en-tête de bravosierraevents.com, recadré sur son
  contenu (web/src/app/assets/bse-logo.png). Il est embarqué dans l'app,
  jamais chargé depuis le site, pour rester affiché hors ligne.
- Toucher le logo ouvre le site BSE dans un nouvel onglet.

## D63 — « Quitter » sort le joueur de la partie

- Avant, « Quitter » ne révoquait que la session de l'appareil : le joueur
  restait membre. En revenant par un nouveau QR, un second membre était créé
  et l'ancien restait dans l'ORBAT et sur la carte (un double fantôme).
- Désormais `POST /me/logout` retire aussi le membre, comme un retrait par
  l'orga (`live/removal.ts`, partagé) : sessions révoquées, symbole effacé
  (`member:removed`), entrée `player_left` au journal (« X a quitté la
  partie »), webhook `member.removed`. L'historique reste pour le replay.
- Le journal garde le pseudo du joueur sorti (`nickname` dans l'entrée), car
  il n'est plus dans la photo live.
- Les doubles déjà présents dans une partie se retirent depuis l'onglet
  Joueurs de la console.

## D64 — Photos sur la carte

- La roue propose « Photo » : on choisit une image (appareil photo ou
  galerie), puis un nom et une couleur, comme pour un marqueur. Elle apparaît
  en vignette cadrée de la couleur ; la toucher l'ouvre en grand, avec
  « Télécharger » et les actions habituelles (modifier, déplacer, supprimer…).
- C'est un objet de carte comme les autres (`kind: 'photo'`, un point,
  `style.photoId`) : même partage (moi / escouade / équipe / personne), mêmes
  droits, même historique, même replay.
- L'appareil réduit l'image (JPEG, 1600 px au plus) et fabrique la vignette
  (160 px) lui-même : le serveur ne décode rien, il vérifie seulement le type
  (signatures JPEG / PNG / WebP) et la taille (3 Mo, 150 Ko).
- Stockage en base (`photos`, bytea) : pas de volume de fichiers à gérer ni à
  sauvegarder à part. L'envoi est idempotent (identifiant choisi par
  l'appareil) ; la photo part avant l'objet qui la porte.
- `GET /games/:g/photos/:id` ne sert une photo qu'à qui voit un objet qui la
  porte (l'orga et l'auteur toujours) : une photo partagée « moi » ne fuit pas.

## D65 — Drones : position et vidéo en direct

- Fenêtre « Drones » dans le menu ☰ du joueur : chaque membre d'une équipe
  peut déclarer un drone (DJI, Parrot, autre). L'équipe et les orgas le voient
  sur la carte (icône UAV du catalogue, pointe de cap, nom et hauteur ; grisé
  au-delà de 30 s sans position) et peuvent ouvrir sa vidéo : l'écran se
  partage en deux, vidéo en bas en portrait, à droite en paysage.
- **Vidéo** : l'application du drone diffuse en RTMP (DJI Fly, DJI Pilot 2,
  FreeFlight 8, ou toute appli/caméra RTMP) vers MediaMTX. Chaque diffusion
  est autorisée par l'API (`/media/auth`) : clé du drone valide, partie ni
  terminée ni archivée. Les spectateurs lisent du HLS basse latence relayé par
  l'API sous un jeton signé de 6 h (`/video/<jeton>/…`) : MediaMTX n'est
  jamais exposé en lecture, et seuls l'équipe du drone et les orgas obtiennent
  un jeton. Latence attendue : 2 à 4 s.
- **Position** : seulement DJI Pilot 2 (gamme Enterprise), par la DJI Cloud
  API : la radiocommande ouvre la page `/drone` dans « Open Platform », y
  tape un code à 6 chiffres (10 min) obtenu dans l'app, et se branche ensuite
  sur le serveur MQTT intégré à l'API (aedes). Chaque radiocommande n'a accès
  qu'à ses propres sujets ; les abonnements génériques sont refusés.
  Nécessite une licence développeur DJI (variables `DJI_*`).
- **Pas de position** pour DJI Fly (drones grand public), FreeFlight 8
  (Parrot) ni les autres appareils : ces applications ne la partagent pas.
  Le Remote ID (diffusion radio légale) demanderait un récepteur dédié : écarté.
- Pas d'historique des drones ni de la vidéo : ils ne se revoient pas au
  replay. Aucun enregistrement vidéo n'est fait.
- Testé : chaîne vidéo complète avec un faux drone (ffmpeg → RTMP → MediaMTX →
  API → lecteur), appairage et position via un client MQTT de test. **Pas
  encore testé sur un vrai drone DJI ou Parrot.**
- Production : ports Funnel 10000 (RTMP) et 8443 (MQTT en TLS), voir
  docs/DEPLOY.md.
- Au passage : `whenStyleReady` n'attend plus que toutes les tuiles soient
  chargées (seulement le style). Une tuile de fond bloquée (ombrage IGN,
  réseau faible) empêchait jusqu'ici l'affichage de toutes les couches
  métier.

## D66 — App Android (Play Store)

Demande du propriétaire : une app à télécharger sur le Play Store, mise à jour
aussi souvent que l'app web.

- **Capacitor 9** emballe la même app web (`web/android/`, identifiant
  `fr.bravosierraevents.maplink`). Pas de second code : seuls les fichiers de
  `web/src/platform/` changent de comportement quand `isNative` est vrai.
- **Position écran éteint** : service Android de premier plan de type
  « location » (plugin background-geolocation), signalé par une notification
  permanente « Partie en cours ». Démarré app visible, il ne demande pas la
  permission de position « toujours » (ACCESS_BACKGROUND_LOCATION), plus dure
  à faire accepter par Google. App en arrière-plan, les positions partent par
  le HTTP natif (`CapacitorHttp`) vers `/me/position`, car Android ralentit le
  réseau de la WebView au bout de quelques minutes.
- Un écran d'information précède les demandes de permission (exigence Google
  pour la position) ; notifications puis position, l'une après l'autre (Android
  refuse d'office deux demandes simultanées). Position refusée : lien vers les
  réglages, nouvel essai au retour dans l'app.
- Écran allumé (KeepAwake), vibrations (Haptics), notifications locales sans
  « alarme exacte », exports et photos enregistrés par le menu Partager.
- **Mises à jour** : l'app embarque le code web de sa version et lit à chaque
  ouverture `native/version.json` sur le site (écrit par la CI). Elle
  télécharge la nouvelle version en fond et l'installe au démarrage suivant ou
  au retour dans l'app hors partie, jamais pendant une partie. Une version qui
  ne démarre pas est annulée d'elle-même. Module @capgo/capacitor-updater en
  mode manuel, sans son service en ligne (toutes ses adresses vidées).
  **Le Play Store n'est nécessaire que si le code natif change** (nouveau
  plugin, permission) : `web/native.json` (versionCode) monte alors, et
  `minNative` empêche une version web d'arriver sur une app trop ancienne.
- Dans l'app, le service worker ne garde que les tuiles : les fichiers de
  l'app sont déjà sur le téléphone, et une précache ferait servir une ancienne
  page après une mise à jour.
- Origine de l'app : `https://localhost`, toujours admise par le CORS de l'API
  (sans risque : l'API n'utilise pas de cookies, seulement des jetons).
- **Signature** : clé d'envoi gardée par le propriétaire, fournie à la CI par
  des secrets GitHub (docs/ANDROID.md). Sans eux, la CI ne construit qu'un APK
  de test.
- **iPhone** : voir D67.

## D67 — App iPhone (TestFlight, puis App Store)

Demande du propriétaire : une version iPhone distribuée par TestFlight.

- **Même base Capacitor que D66** (`web/ios/`, même identifiant
  `fr.bravosierraevents.maplink`, même code web, mêmes mises à jour depuis le
  site). `isIos` (platform/native.ts) ne sert qu'aux rares différences.
- **Pas de Mac chez le propriétaire** : l'app est construite par la CI sur une
  machine macOS de GitHub (gratuite, dépôt public), workflow `ios.yml`. À
  chaque changement natif elle compile une archive non signée (vérifie que
  l'app se construit) ; l'envoi sur TestFlight se lance à la main (« Run
  workflow »), car chaque envoi crée un build chez Apple.
- **Signature sans certificat à gérer** : une clé API App Store Connect (rôle
  Admin) en secrets GitHub. Xcode crée lui-même le certificat de distribution
  géré par Apple et le profil, signe à l'export et envoie (docs/IOS.md). Rien
  à renouveler à la main.
- **Numéro de build** : `versionCode.numéro d'exécution` (ex. `1.57`), toujours
  croissant pour Apple ; `Number()` le compare à `minNative` comme le
  versionCode Android.
- **Position écran éteint** : mode d'arrière-plan « location » (Info.plist) et
  permission « pendant l'utilisation » ; iOS l'affiche par l'indicateur bleu,
  sans notification permanente (texte de l'écran d'information adapté).
- **Hors ligne sans service worker** : WKWebView n'en a pas sur l'origine
  `capacitor://localhost`. La carte y demande ses tuiles par un protocole
  MapLibre (`bsetile://`, offline/tileProtocol.ts) qui lit les mêmes caches que
  sw.ts (zone téléchargée, puis tuiles vues, puis réseau).
- Origine `capacitor://localhost` ajoutée au CORS de l'API (même raisonnement
  que D66).
- Mises à jour du code web sans App Store : admises par Apple pour du code
  JavaScript qui ne change pas la nature de l'app (règle 3.3.2).

## D68 — Durée de conservation et effacement des parties (§9)

Demande du propriétaire : la purge automatique prévue par la spec.

- **Point de départ** : la fin de la partie (`ended_at`), posée au passage à
  « terminée », ou à l'archivage d'une partie jamais jouée. La durée
  (`retentionDays`, 90 jours par défaut) est choisie par l'orga.
- **Effacement complet** : passé fin + durée, la partie entière disparaît (replay,
  positions, journal, chat, objets, photos, zones, perks, drones, invitations,
  sessions), ainsi que les joueurs qui n'ont plus aucune partie. Pas de
  « coquille vide » gardée : rien ne la rendrait utile sans son historique.
- **Purge** au démarrage puis toutes les 10 min, la même que pour les sorties
  rapides (D59) : `games/purge.ts`.
- **Réglable même archivée** : la durée de conservation est le seul champ
  modifiable d'une partie archivée. La console affiche la date d'effacement.
- **Suppression immédiate** par un orga de la partie (`DELETE /games/{id}`,
  confirmation dans la console), refusée en cours de jeu ou en pause
  (`GAME_RUNNING`) pour éviter l'accident.
- **Parties déjà finies au moment de la mise à jour** : leur conservation part
  de la mise à jour, jamais d'un effacement immédiat.

## D69 — Relief 3D

Demande du propriétaire : une carte en 3D pour voir le relief.

- **Option, pas un fond de plus** : « Relief 3D » drape le fond choisi (Plan,
  Satellite, Relief, OSM) sur un modèle de terrain. Réglage de l'appareil
  (`terrain3d`), dans le menu de carte du joueur et par un bouton sur les cartes
  de la console (direct, replay). Désactivé par défaut : plus gourmand pour le
  téléphone.
- **Altitude** : « Terrain Tiles » (format terrarium, données publiques SRTM et
  autres, servies librement par AWS, CORS ouvert), zoom 15 au plus. L'IGN ne
  publie son altitude qu'en BIL 32 bits, que MapLibre ne sait pas lire.
- Relief accentué ×1,5 (terrains de jeu peu marqués), carte inclinée à 60°
  à l'activation, 75° au plus ; à deux doigts ou au clic droit glissé.
- **Toujours `setTerrain` après le chargement du style**, jamais `terrain`
  dans le style, et en retirant d'abord l'ancien : sinon, après un changement
  de fond, le relief reste branché sur la source du style précédent et des
  tuiles noires restent suspendues.
- **Hors ligne** : les tuiles d'altitude passent par les mêmes caches (service
  worker, protocole iPhone) et se téléchargent avec la carte (case « Relief 3D »).

## D70 — Heure des objets de l'orga masquée par défaut

Demande du propriétaire : quand l'orga prépare sa carte, ses marqueurs ne
doivent pas porter d'heure, sauf s'il le demande.

- Champ de style `showTime` (vrai par défaut, donc inchangé pour les joueurs et
  pour les objets déjà posés).
- Objet créé depuis la console (formulaire ou marqueur « ennemi » rapide) :
  `showTime` faux. Case « Afficher l'heure sur la carte » dans le formulaire de
  l'orga, à la pose comme à la modification.
- Seule l'écriture sur la carte disparaît : l'heure de pose reste dans les
  détails de l'objet, l'historique, le replay et les exports. Un objet en file
  d'attente garde son « ⟳ ».

## D71 — Modes de jeu : capture de drapeaux

Demande du propriétaire : l'orga crée des modes de jeu, le premier étant la
capture de drapeaux par QR, avec conditions, perks de verrou et d'alarme.

- **Registre de modes** (`GAME_MODES`, shared/flags.ts) gardé dans les réglages
  de la partie (`settings.modes`) ; l'onglet « Modes de jeu » de la console les
  active. Un joueur ne reçoit les drapeaux que si le mode est actif ; l'orga
  peut les préparer avant.
- **Drapeaux** (table `flags`) : position, équipe (null = neutre, gris),
  verrou de l'orga, conditions, QR. L'orga change tout à tout moment, y compris
  l'équipe de départ dès le brouillon. Chaque version est notée au journal
  (`flag_created`, `flag_updated`, `flag_captured`, `flag_deleted`), d'où le
  replay les tire.
- **QR réutilisables** (table `flag_tags`) : rattachés au **compte** de l'orga,
  pas à la partie. Le QR encode un lien `…/f/CODE` (10 caractères sans 0/O/1/I/L) ;
  ouvert par l'appareil photo hors de l'app, la page explique quoi faire. Les
  orgas d'une partie voient les QR de tous ses orgas. Un QR ne sert qu'à un
  drapeau par partie. Le code n'est jamais envoyé aux joueurs.
- **Capture** : toucher le drapeau → « Capturer » → scan (ou code tapé si la
  caméra manque). Le serveur vérifie le QR, puis refuse si le drapeau est déjà à
  l'équipe, verrouillé (orga ou perk), ou si l'équipe ne tient pas les drapeaux
  requis (tous, ou l'un d'eux selon le réglage). Pas de vérification GPS : le QR
  prouve la présence. Le drapeau passe directement à l'équipe qui scanne.
- **Conditions** : pas de boucle (refusée). Sur la carte, une flèche va de
  chaque drapeau requis vers celui qu'il ouvre, de la couleur de l'équipe qui
  tient le drapeau requis ; elle est pleine quand elle part d'un drapeau de
  l'équipe vers un drapeau qu'elle peut prendre, et ce dernier porte un anneau doré.
- **Couleurs** : joueurs en BLUFOR (bleu à soi) / REDFOR (rouge adverse), gris
  neutre ; console aux vraies couleurs d'équipe. Pas de drapeau dans le
  catalogue d'icônes : le fanion est dessiné (mât et fanion uni), à remplacer
  si le propriétaire fournit une icône.
- **Perks** `flagLock` (verrou : personne ne prend le drapeau pendant la durée,
  cadenas visible de tous) et `flagAlarm` (alarme : l'équipe est prévenue à
  l'entrée d'un ennemi dans le rayon, secrète). Lancés depuis la fenêtre d'un
  drapeau de l'équipe, pas depuis la roue. Un brouilleur adverse qui les
  recouvre les neutralise (comme le drone). Si le drapeau change de camp, les
  perks de l'ancienne équipe dessus s'arrêtent.
- Webhook `flag.captured`.

## D72 — Délai de capture des drapeaux et grades autorisés

Demande du propriétaire : une option de délai de capture (rester dans la zone
du drapeau un temps donné), et le choix des grades qui capturent et qui
bloquent une capture.

- **Règles du mode** dans les réglages de la partie (`settings.flagRules`,
  onglet « Modes de jeu ») : grades qui peuvent capturer, délai activé ou non,
  durée (5 s à 30 min), diamètre de la zone (5 à 500 m), grades dont la présence
  bloque une capture adverse. Le joueur les lit par `GET /games/{id}/flag-state`.
- **Délai** : le scan lance la capture ; le joueur doit être dans la zone (si sa
  position est connue, sinon la capture attend sa position). Le drapeau garde sa
  couleur pendant la capture et passe directement à l'équipe qui capture à la
  fin, sans étape grise ; un drapeau neutre demande le même temps.
- **Boucle serveur** (1 s, `FlagService.tick`), à partir des positions fraîches :
  - le joueur sort de la zone, est retiré ou change d'équipe : capture annulée,
    le drapeau reste à l'adversaire ;
  - un verrou (perk ou orga) : pause ; elle reprend à la fin du verrou si le
    joueur est resté dans la zone ;
  - un ennemi vivant d'un grade qui bloque dans la zone : pause jusqu'à ce qu'il
    sorte (ou soit touché) ;
  - position perdue : pause, annulée au bout de 60 s ; partie en pause : pause ;
  - au dernier moment, les conditions doivent toujours tenir (un drapeau requis
    repris par l'adversaire annule la capture).
- Une seule capture par drapeau. Changer l'équipe du drapeau (orga) l'annule.
  Les captures en cours vivent en mémoire : un redémarrage du serveur les annule.
- **Visibilité** : tout le monde voit le drapeau « charger » (barre sous le nom,
  zone colorée) ; seuls l'équipe qui capture et les orgas savent qui scanne.
  L'équipe qui tient le drapeau reçoit une alerte au début de la capture ; le
  joueur est prévenu fortement d'une annulation.
- **Verrou posé avant le scan** : refus avec le temps restant
  (« impossible de le capturer avant 1:27 »).
- Journal : `flag_capture_started`, `flag_capture_cancelled` (avec la raison).

## D73 — Relais Meshtastic hors réseau

Demande du propriétaire : relier des modules Meshtastic (radio LoRa) pour
garder la carte à jour entre joueurs équipés quand le réseau tombe.

- **Où** : menu ☰ du joueur, à côté des drones (fenêtre « Meshtastic »). La
  liaison Bluetooth reste ouverte quand la fenêtre se ferme.
- **Liaison** : Bluetooth basse consommation par `@capacitor-community/bluetooth-le`,
  qui passe par Web Bluetooth dans le navigateur (Chrome, Edge ; pas Safari sur
  iPhone) et par le plugin natif dans les apps Android et iPhone. Ajouter ce
  plugin est un changement natif : nouvelle version Play Store (`versionCode` 2)
  et TestFlight.
- **Protocole** : seul le nécessaire de l'interface « client » des modules
  (demande de configuration, lecture des paquets, diffusion sur le port des
  applications privées 256) est réécrit dans `web/src/mesh/proto.ts` d'après
  les numéros de champs publics. Les bibliothèques officielles sont sous GPL v3 :
  les embarquer imposerait cette licence à l'app.
- **Ce qui passe** : positions (31 octets : membre, lon/lat au mètre, précision,
  heure à la seconde) et statuts (vivant, touché…) ; puis (même jour) les
  messages du **canal d'équipe** et les marqueurs / dessins **partagés à toute
  l'équipe** : les seuls que la clé d'équipe peut porter sans les montrer à qui ne
  doit pas les voir (escouade, commandement, privés, ordres restent réseau seul).
  Un paquet LoRa porte ~200 octets utiles : un message passe jusqu'à ~150
  caractères, un tracé jusqu'à une vingtaine de points ; photo, commentaire ou
  trop long : il attend le réseau. Même identifiant que l'envoi normal : quand
  l'auteur retrouve le réseau, sa file retombe sur l'objet déjà relayé (pas de
  doublon). Le serveur crée le message ou l'objet au nom de l'auteur, avec ses
  droits (brouilleur compris). Position émise à l'intervalle choisi (2 min par défaut, réglable
  de 30 s à 10 min), plus tôt après 50 m de déplacement : le canal LoRa est lent et
  partagé par toute l'équipe.
- **Chiffrement** : AES-GCM avec une clé par équipe (16 octets, `teams.mesh_key`,
  créée à la première demande, `GET /games/{id}/mesh-key`, joueurs seulement),
  liée à l'équipe. Un adversaire sur le même maillage ne lit ni ne fabrique de
  trame. La clé est gardée sur l'appareil pour servir hors réseau (cache
  `bse.mesh.*`, effacé en quittant la partie).
- **Relais** : ce qu'un joueur entend s'affiche sur sa carte (si plus récent que
  ce qu'il sait), et part au serveur (`mesh:relay`) s'il a du réseau, sinon dès
  qu'il le retrouve. Le serveur reste l'arbitre : même équipe seulement, 15 min au
  plus, doublons écartés (plusieurs joueurs entendent la même trame), heure du
  relevé bornée par la sienne. Plus récente que la dernière connue, la position
  devient courante (équipe et orgas) ; sinon elle ne va qu'au replay.
- Pas essayé sur de vrais modules : vérifié avec des trames simulées.


## D74 — Réglages de la carte (unités et coordonnées)

- Demande du propriétaire : le dernier bouton de la colonne de la carte joueur
  (plein écran) ne servait à rien (l'iPhone et les apps n'ont pas d'API plein
  écran). Il devient une roue dentée qui ouvre « Réglages de la carte ».
- Contenu : format des coordonnées (degrés décimaux, degrés minutes DMM, degrés
  minutes secondes DMS, MGRS, UTM), unité des distances (m / km, pieds / miles,
  yards / miles) et des azimuts (degrés + millièmes, degrés seuls, millièmes
  seuls), chacun avec un exemple. Le plein écran y reste proposé là où le
  navigateur le permet.
- Réglages locaux à l'appareil (`useSettings`, aussi dans la page Réglages),
  appliqués partout : bandeau GPS (précision comprise), mesure, profil, suivi
  bloodhound, boussole, distance de la roue, échelle de la carte (MapLibre ne
  connaît que ft / mi en impérial). Les altitudes restent en mètres (source IGN).
- Formatage pur et testé : `formatDistance` / `formatBearing` (objects/geometry.ts),
  `formatCoords` (tools/coords.ts).

## D75 — Conditions de capture propres à chaque équipe

- Demande du propriétaire : deux camps face à face n'arrivent pas au même
  drapeau par le même chemin (Bleu doit tenir 1 et 2 avant 3, Rouge 4 et 5).
- `prerequisites` garde ses conditions communes (`flagIds`, `mode`) et gagne
  `byTeam` : `{ [teamId]: { flagIds, mode } }`. Une équipe présente dans `byTeam`
  suit ses propres conditions, les autres suivent les communes
  (`conditionsFor`, shared/flags.ts). Même colonne JSONB : pas de migration,
  les anciens drapeaux lisent `byTeam: {}`.
- Boucles cherchées équipe par équipe (`prerequisitesLoop`) : Bleu « 2 après 1 »
  et Rouge « 1 après 2 » ne forment pas une boucle. Une équipe supprimée perd
  ses conditions propres à la prochaine modification ; un drapeau supprimé
  sort aussi des conditions d'équipe.
- Console : dans « Conditions de capture », choix « Toutes les équipes » ou une
  équipe, case « Conditions propres à … » (part d'une copie des communes).
  Carte de la console et replay global : les flèches propres à une équipe sont
  à sa couleur. Joueur : il ne voit que le chemin de son équipe (flèches et
  fenêtre du drapeau).
- Les conditions ne sont pas secrètes (règles du terrain, comme le camp d'un
  drapeau) : elles partent entières à tous les joueurs, l'app n'affiche que
  celles de leur équipe. Le serveur vérifie toujours celles de l'équipe qui capture.

## D76 — Calcul des points en capture de drapeaux

- Réponses du propriétaire : points de tenue par défaut, avec en option une
  valeur par drapeau et un bonus de prise ; les trois fins de partie
  (score à atteindre, fin au temps, tous les drapeaux) ; score visible de tous ;
  l'orga peut corriger le score (+ / −) avec un motif.
- Règles dans `flagRules.scoring` (games.settings) : `enabled` (désactivé par
  défaut), `holdPointsPerMin` (1), `captureBonus` (0 = aucun), `useFlagValues`
  (valeur `flags.value`, 1 à 100, multiplie tenue et bonus), `target`,
  `timeLimitMin` (temps de jeu, pauses exclues), `allFlagsWin`, et `onVictory`
  (`notify` par défaut : tout le monde est prévenu, la partie continue ; `end` :
  la partie se termine). Fins combinables ; sans victoire avant, l'équipe en tête
  gagne quand l'orga termine la partie (égalité possible).
- Le serveur compte (`ScoreService`, flags/score.ts, boucle d'1 s) : points de
  tenue des parties en cours seulement, au plus 5 s d'un coup (redémarrage),
  bonus à la prise, corrections. Tables `flag_scores` (points par équipe) et
  `flag_score_state` (temps de jeu compté, première victoire). Règles pures et
  testées dans shared/flags.ts (`holdRate`, `captureBonusOf`, `victoryCheck`).
- Diffusion `score:update` à toute la partie (quand un point entier change, au
  moins toutes les 5 s) ; aussi dans `GET …/flag-state`. Journal et webhooks :
  `score_adjusted` (`flag.score_adjusted`), `flag_victory` (`flag.victory`),
  `score_reset`. Les noms des équipes adverses n'étant pas donnés aux joueurs,
  leur app affiche « Nous » et « Adversaire ».
- Remise à zéro par l'orga (points, temps, victoire). Le replay ne montre pas
  encore l'évolution du score : seuls les corrections et la victoire y sont.
- La barre des perks (et du score) passe à 124 px du haut, sous le bandeau GPS.

## D77 — Mode « escorte »

- Demande du propriétaire : un joueur désigné par l'orga (l'escorté) doit se
  rendre dans une zone pour gagner, éventuellement en passant par d'autres zones,
  dans un ordre imposé ou non ; une alerte peut prévenir les adversaires de son
  entrée dans une zone ; une zone peut demander d'y rester un temps donné, la
  sortie met l'avancement en pause et il reprend au retour ; les zones se tracent
  avec l'outil de zones ; l'ordre imposé se voit par des flèches, comme les drapeaux.
- Mode `escort` (`GAME_MODES`), règles `escortRules` dans `games.settings` :
  escorté (`vipMembershipId`, son équipe escorte, les autres défendent), étapes
  (`zoneId`, `holdSec`, `alertEnemies`), la dernière étant l'arrivée (validée
  après toutes les autres), `ordered`, et nos choix par défaut, réglables :
  avancement arrêté quand l'escorté est touché ou hors jeu (`pauseWhenHit`, oui),
  défense gagnante si l'escorté est hors jeu (`vipOutLoses`, non), temps de jeu
  pour la défense (`timeLimitMin`, aucun), à la victoire prévenir ou terminer.
  Sans arrivée, la défense gagne quand l'orga termine la partie.
- Le serveur compte (`EscortService`, escort/service.ts, boucle d'1 s) : dernière
  position de l'escorté (moins d'une minute, sinon « position perdue »), zones
  testées en PostGIS comme les géofences, une seule zone avance à la fois, temps
  gardé par zone. Règles pures et testées : `eligibleSteps`, `advanceEscort`
  (shared/escort.ts). Table `escort_state` (avancement, temps de jeu, victoire).
- Cloisonnement : l'équipe qui escorte et les orgas reçoivent tout (escorté,
  avancement, zone en cours, cause d'attente) ; les adversaires ni l'escorté ni
  l'avancement, seulement les étapes annoncées. `escort:update` est émis par room.
  Entrée dans une zone : `zone:alert` à l'équipe qui escorte, aux orgas, et aux
  adversaires si l'étape le dit. Journal et webhooks : `escort_enter`,
  `escort_step` (`escort.zone`), `escort_victory` (`escort.victory`), `escort_reset`.
- Console : section « Escorte » de l'onglet « Modes de jeu » (escorté, zones
  ajoutées ou tracées sur la carte de l'onglet avec l'outil de zones, ordre,
  temps, alertes, règles, avancement, remise à zéro) ; onglet « Escorte » de la
  vue live. Joueur : puce sur la carte (zone et temps pour l'équipe qui escorte,
  « Vous êtes escorté », temps restant pour la défense), alerte de victoire.
- Les flèches de l'ordre vont d'une zone à la suivante (grises une fois faites)
  et ne se dessinent qu'entre zones visibles de l'appelant.

## D78 — Icônes surélevées en relief 3D

- Demande du propriétaire (exemple : map.army) : en 3D, les icônes montent
  au-dessus du sol, reliées à leur point par un trait ; les traits, flèches et
  autres dessins restent au sol.
- Relief 3D activé et carte inclinée d'au moins 8° : joueurs et escouades,
  marqueurs et photos, drapeaux, drones montent d'une hauteur qui suit
  l'inclinaison (jusqu'à 70 px, par paliers de 8 px), avec un mât et un pied au
  sol. Vue de dessus ou sans relief : rien ne change. Dessins, zones, flèches,
  étiquettes de dessin, quadrillage et plaque du suivi restent posés au sol.
- MapLibre ne sait pas élever un symbole : décalage en pixels d'écran
  (`icon-offset`, ajouté à celui du calque), mât = symbole ancré en bas sur le
  point (map/raisedIcons.ts, branché dans TacticalMap, donc aussi console et
  replay). `icon-translate` est écarté : la perspective le raccourcit et l'icône
  ne tombe plus en haut du mât. Le mât a la même hauteur à l'écran près ou loin
  (pas de vraie perspective comme map.army).
- Les marqueurs et photos ont leur propre calque (`map-objects-markers`) pour
  monter sans emporter les étiquettes des dessins. Un nouveau calque d'icônes à
  surélever s'ajoute à la liste `RAISED` ; retirer un calque retire son mât.

## D79 — Connecteur BravoSierraMortar

- Demande du propriétaire : relier son app BravoSierraMortar (BSM, simulation de
  tirs de mortier longue distance) depuis le menu orga ; un mortier associé à une
  équipe apparaît sur la carte de cette équipe ; un tir montre sa trajectoire et
  sa zone d'impact ; chaque joueur dans la zone d'impact est prévenu qu'il est touché.
- BSM est une page statique dont les sessions vivent dans une base Firebase
  Realtime (`<session>/positions`, `<session>/shots`, mortiers `blue` / `red`).
  Plutôt que de mettre une clé de MapLink dans BSM (elle serait lisible par tous
  ses utilisateurs), c'est l'API qui lit la session en REST (`BSM_DB_URL`) toutes
  les 1,5 s : rien à changer dans BSM. Liaison dans `games.settings.mortarLink`
  (code de session, équipe de chaque mortier, option « passer en touché »),
  réglée dans l'onglet « Intégrations » de la console.
- Chaque tir n'est lu qu'une fois (clé BSM, table `mortar_shots`) ; les tirs
  d'avant la liaison ou déjà tombés ne sont que de l'historique (pas d'alerte).
  Heure d'impact = temps de vol restant compté depuis la réception (l'horloge du
  tireur peut différer). Rayon = celui que dessine BSM (20 m par unité de charge).
- Visibilité : le mortier et la trajectoire (obus qui avance) pour l'équipe qui
  tire et les orgas ; la zone d'impact pour tous une fois l'impact passé, sans
  départ ni tireur pour l'adversaire ; elle s'efface en dix minutes. À l'impact,
  joueurs (position de moins d'une minute, pas hors jeu) dans la zone : alerte
  « Touché par un tir de mortier ! », et statut « touché » si l'orga l'a choisi.
  Journal (`mortar_shot`, `mortar_impact` avec les noms) et webhook `mortar.impact`.
- Icône : « mortar » du catalogue du propriétaire ; surélevée en 3D (D78).

## D80 — Nom de zone caché aux joueurs

Demande du propriétaire : l'orga peut créer une zone dont le nom ne s'affiche
pas chez les joueurs.

- Case « Nom caché aux joueurs » dans la fiche de la zone (`style.hideName`,
  rangé dans le style comme les autres réglages d'affichage : pas de migration).
- Le serveur retire le nom **avant d'émettre** (§0.5) : liste, temps réel et
  alertes de géofence arrivent aux joueurs avec un nom vide ; la zone reste
  dessinée, sans étiquette. L'orga voit tout (console, journal, replay,
  exports).
- Mode escorte (D77) : l'alerte d'entrée dans une zone d'étape cachée arrive
  aux équipes sans nom (« Escorte : étape atteinte »).
- Le texte d'une alerte reste celui que l'orga a écrit : s'il y met `{zone}`,
  le nom apparaît. C'est son choix.

## D81 — Escorte : zone qui clignote, « Voir », alerte de fin du temps

Demande du propriétaire : quand un joueur reçoit une alerte d'escorte, le contour
de la zone doit clignoter un moment et il doit pouvoir aller la voir ; l'orga
choisit d'alerter quand l'escorté a fini de tenir le temps d'une étape.

- **Clignotement** (app joueur) : toute alerte de zone (escorte ou géofence) fait
  clignoter le contour de la zone, épaissi à sa propre couleur, pendant 12 s.
  Purement local à l'appareil : seulement pour une zone que le joueur voit déjà.
- **« Voir »** sur l'alerte : centre la carte sur la zone (zoom 17 au plus) et
  relance le clignotement. Le bouton n'apparaît pas si la zone n'est pas visible
  du joueur (une alerte de perk ou de drapeau n'en a pas).
- **Alerte de fin du temps** : case par étape (`alertDone`, défaut non), proposée
  seulement pour une étape avec un temps à tenir et qui n'est pas l'arrivée (la
  victoire est déjà annoncée). Même public que l'alerte d'entrée : l'équipe qui
  escorte, l'orga, et les adversaires si « Prévenir » est coché. Nom caché (D80)
  respecté.

## D82 — Manuel d'utilisation en PDF

Demande du propriétaire : un PDF au style visuel de BSE qui explique toutes les
possibilités de l'app, accessible depuis les options de l'accueil ; puis qu'il
devienne un vrai manuel d'utilisation de toutes les options.

- Source : `docs/guide/guide.html` (charte de l'app : fond nuit, or BSE, polices
  embarquées Rajdhani / Sofia Sans Condensed / JetBrains Mono) et ses images dans
  `docs/guide/img/` (captures d'une partie de démonstration fictive, jamais de vraies
  parties ni de vrais joueurs).
- Forme d'un manuel : trois parties (prise en main, joueur, organisateur) et des
  annexes (grades et droits, rôles, dépannage) ; chaque écran a son chapitre, avec
  des marches à suivre numérotées et des tableaux « option → effet » qui citent les
  libellés exacts de l'interface (fr.json). Les chapitres s'enchaînent (pas une page
  fixe par chapitre : trop de pages à moitié vides) ; sommaire cliquable, signets.
- `npm run guide` (`docs/guide/build.mjs`) pilote Edge ou Chrome sans fenêtre par le
  protocole DevTools (`Page.printToPDF`) : en-tête et pied de page sombres dans les
  marges, numéro de page, signets du PDF. Les modèles d'en-tête et de pied sont posés
  par Chrome en retrait du bord : leurs bandeaux sont décalés pour couvrir la marge
  (mesures dans build.mjs). Le `body` a `box-decoration-break: clone` : sa marge haute
  se répète sur chaque page, la première ligne ne touche pas l'en-tête.
- PDF rangé dans `web/public/guide/BSE-MapLink-guide.pdf` (commité : la CI ne le refait
  pas). **À refaire quand une fonctionnalité change** ce que le manuel décrit.
- Réglages (roue dentée de l'accueil) : panneau « Manuel d'utilisation ».
  Navigateur : le PDF s'ouvre dans un nouvel onglet. App Android / iPhone : menu
  de partage, pour l'ouvrir avec un lecteur PDF.
- Pas dans le précache du service worker (≈ 1 Mo) : il faut du réseau pour
  l'ouvrir la première fois.
- Manuel en français seulement pour l'instant.


## D83 — Écran joueur sur ordinateur : fenêtres en colonne à droite

Demande du propriétaire : sur PC, un écran joueur plus fonctionnel, qui fasse moins
« appli de téléphone », avec les fenêtres sur le côté droit.

- Même seuil que la console (D57) : `(min-width: 1000px) and (pointer: fine)`, écran
  large **et** souris. Un téléphone, une tablette ou un PC tactile gardent l'écran au doigt.
- Toutes les fenêtres du joueur (`.player-panel` : menu ☰, messages, ordres, ORBAT,
  drapeau, roue → marqueurs et formulaire d'objet, mesure, cartes hors ligne, drones,
  Meshtastic, réglages) s'ancrent en colonne pleine hauteur à droite
  (`min(440px, 36vw)`). La carte se réduit à côté au lieu d'être recouverte : la
  colonne de boutons, les bandeaux, alertes et la roue, posés dans la carte, se
  recentrent seuls. CSS seulement (`map/map.css`, `:has(.player-panel)`), aucune
  logique en plus : une nouvelle fenêtre du joueur suit d'elle-même.
- Avec la vidéo d'un drone (écran scindé), la colonne reste dans la moitié carte.
- Cibles de 44 px au lieu de 56 ; le bouton de la fenêtre ouverte reste marqué en or ;
  Échap ferme la fenêtre ouverte (sauf pendant une saisie).


## D84 — Perk « Interception radio »

Demande du propriétaire : afficher les messages rapides adverses envoyés dans une
zone ; taille et durée réglées par l'orga ; le brouilleur peut l'en empêcher.

- Nouveau perk du registre (`radioIntercept` : rayon 10 à 2 000 m, durée), lancé
  depuis la roue sur un point, comme le drone. Pas de délai d'arrivée.
- Seuls les **messages rapides** de la partie (`quickMessages`, texte identique)
  sont captés : un message tapé à la main ne l'est jamais. Ce sont les phrases
  qu'on « entend » à la radio ; le texte libre resterait trop puissant.
- L'émetteur doit avoir une position fraîche dans le cercle ; on n'envoie que le
  texte et l'heure (ni l'auteur, ni sa position, ni le canal), à la seule équipe
  lanceuse (`perk:intercept`), et au journal (`perk_intercept`, visible de cette
  équipe en replay).
- Brouillable (`JAMMABLE_PERKS`) : un brouilleur adverse qui recoupe le cercle le
  neutralise, comme le drone.

## D85 — Bilan de fin de partie et carte de chaleur

Demande : bilan automatique (distance parcourue, objectifs, perks utilisés, MVP)
et carte de chaleur des déplacements dans le replay.

- Calculé **côté client** depuis le replay (`shared/report.ts`, pur et testé) :
  identique pour une partie en cours, terminée ou rouverte depuis un fichier
  exporté, et rien de plus à stocker. Onglet « Bilan » du replay ; il charge
  toutes les tranches de positions.
- Distance : somme des pas de la trace, sans les trous de plus de 2 min ni les
  sauts de plus de 12 m/s (GPS).
- MVP : barème fixe et affiché sous le tableau (50 par drapeau pris, 30 par secteur
  de Ruée pris en étant dedans, 10 par perk lancé, 1 par 100 m). Pas de MVP si
  personne n'a de point.
- Carte de chaleur : calque « Carte de chaleur » des filtres du replay (heatmap
  MapLibre), passages jusqu'au curseur, un point toutes les 15 s par joueur ; elle
  suit la vue d'équipe et les filtres équipe / escouade.
- Le replay restant réservé aux orgas, le bilan l'est aussi pour l'instant.

## D86 — Ligne de vue

Demande : depuis un point, montrer ce qui est visible ou caché selon le relief
(placer un tireur, un poste d'observation).

- Ouverte depuis la roue (point touché), la roue d'un objet, ou le bandeau de
  suivi d'un allié (icône œil). Fenêtre « Ligne de vue » : rayon (300 à 1 500 m),
  hauteur de l'œil (1,7 à 12 m), « Depuis ma position ».
- Calcul **local à l'appareil** (comme les autres outils, D38) : lancer de rayons
  (`tools/viewshed.ts`, pur et testé) sur les tuiles de relief déjà utilisées pour
  la 3D (terrarium, zoom 15, ≈ 3 m), courbure de la Terre et réfraction comprises.
  Résultat posé en image sur la carte : vert visible, rouge caché.
- Terrain nu : ni arbres ni bâtiments (le dire dans la fenêtre). Sans réseau, il
  faut les tuiles de relief en cache (carte hors ligne) ; sinon message d'erreur.

## D87 — Mode « Ruée » : capture de zones par présence

Demande : une barre de progression avance selon le nombre de joueurs de chaque camp
dans la zone ; l'orga prépare les zones et l'ordre ; un point perdu ne se reprend
pas, les défenseurs se replacent ; une ligne de front avance avec les captures.

- Nouveau mode (`GAME_MODES`), réglé dans « Modes de jeu » : équipe qui attaque
  (les autres défendent), zone de départ facultative, secteurs dans l'ordre (zones
  existantes ou tracées), temps de capture, accélération plafonnée, recul de la
  barre si la défense est plus nombreuse, limite de temps, fin de partie ou non.
- Barre (`advanceRush`, pur) : avance de `écart / temps de capture` par seconde
  (écart plafonné), recule de même si la défense est plus nombreuse (option), ne
  bouge pas à égalité (« contesté ») ni zone vide. Comptés : positions fraîches,
  joueurs ni touchés ni hors jeu. Un secteur pris l'est pour de bon ; le suivant
  devient actif.
- État **public** (même pour tous) : ce qui est pris se voit sur le terrain. Seuls
  les orgas reçoivent les effectifs dans la zone. Alertes : « attaqué » aux
  défenseurs à la première avancée, « tombé » à tous à la prise.
- Ligne de front calculée sur l'appareil (`rush/front.ts`, pur) : chaque point
  revient au camp du secteur le plus proche (pris + départ = attaque, restants =
  défense), frontière tracée en courbe de niveau, ondulation déterministe pour un
  rendu organique, et le secteur actif l'attire à mesure que sa barre monte. Rien
  à envoyer ni stocker de plus.
- Journal `rush_captured` (avec les joueurs présents, pour le bilan D85),
  `rush_victory`, `rush_reset` ; webhooks `rush.captured`, `rush.victory`. Chaque
  secteur pris rapporte des points de commandement (D88).
- **Lignes de secteurs** (demande suivante : « parfois il faudrait prendre 2 secteurs ou
  plus sur une ligne pour faire avancer le front ») : un secteur peut être « sur la même
  ligne que le précédent » (`withPrevious`). Les secteurs d'une ligne sont actifs ensemble,
  chacun avec sa barre (`rush_state.bars`) ; un secteur pris l'est pour de bon, mais il
  reste derrière le front tant que sa ligne n'est pas prise en entier. La ligne active
  attire le front (jusqu'à 60 % du chemin, jamais au-delà) ; quand elle tombe, le front
  **glisse** en 2,5 s jusqu'à sa nouvelle place au lieu de sauter.
- **Replay** : couche « Ruée (secteurs et front) », reconstituée depuis le journal
  (`rush_captured`, `rush_reset`) avec les règles finales de la partie (`meta.rush`) ;
  les barres ne sont pas historisées (0 au replay).

## D88 — Économie de perks : points de commandement

Demande : les objectifs rapportent des points que le commandant dépense en perks ;
d'autres sources viendront ; le système est réglé par l'orga.

- Réglages dans l'onglet « Perks » (`commandRules`) : activée ou non, points de
  départ, gain par source (`COMMAND_SOURCES` : drapeau pris, secteur de Ruée,
  étape d'escorte, escorte arrivée), prix de chaque perk, grades qui dépensent
  (le commandant par défaut). Une nouvelle source s'ajoute à `COMMAND_SOURCES` et
  appelle `app.command.award` là où le serveur constate l'objectif.
- Les dotations restent (quels perks, utilisations, recharge) ; économie active,
  les grades qui lancent sont ceux qui dépensent, et le prix est débité dans la
  même transaction que le lancement, sous verrou de l'équipe (jamais sous zéro).
  Refus `PERK_POINTS`.
- Registre `command_ledger` (solde = départ + somme), recopié au journal
  (`command_points`) pour le replay. L'orga ajoute ou retire des points à la main
  avec une raison. Les joueurs voient le solde de leur équipe (pastille « PC ») et
  le prix dans la roue.

## D89 — Choix des symboles par onglets, symboles OTAN ajoutés

Demande du propriétaire : ranger les symboles en onglets qu'on fait défiler de côté,
grille qui défile de haut en bas, et ajouter des symboles manquants.

- Onglets : Récents (horloge, 12 derniers posés, sur l'appareil), Unités, Véhicules,
  Équipements, Bases (structures), Points (mesures de coordination), Missions. On change
  d'onglet par la barre (qui défile) ou en glissant sur la grille. La recherche couvre
  tous les onglets. Dernier onglet retenu sur l'appareil (`bse.iconTab`,
  `bse.recentIcons` : préférences, pas des données de partie, donc pas purgées par `leave()`).
- Exception à « ne pas inventer de symbole », par décision du propriétaire : les
  symboles absents de `assets/icons` sont ajoutés **sans dessin maison** : chaque
  symbole OTAN vient de son code SIDC (APP-6 / 2525) rendu par milsymbol, déjà utilisé
  pour les joueurs, aux 4 affiliations ; les missions sont les tâches tactiques APP-6
  (lettre + trait), tracées au canvas. Les fichiers fournis restent prioritaires (même
  clé) et ne sont jamais renommés.
- Rendu à la demande en PNG (`data:`), pas en SVG : un SVG dessiné dans un canvas peut
  le « salir » sur Safari. Les clés (`nato-…`, `task-…`) passent telles quelles dans
  `iconKey` (≤ 80 caractères, radio comprise) : rien ne change côté serveur.
- Missions : sans affiliation, couleur libre et liseré comme une mesure de coordination.
- Libellés traduits (`icons.<clé>`), y compris pour les icônes fournies ; à défaut, le
  nom tiré du fichier.
- Observateur d'artillerie = SIDC APP-6D 130400 ; pas de moto (aucun code valide).

## D90 — Flèches de capture par équipe, arbitrage des secteurs de Ruée

Demande du propriétaire : on ne savait pas à qui s'appliquaient les flèches des
conditions de drapeau ; l'orga doit pouvoir passer un secteur de Ruée à un camp.

- Flèches : couleur et nom de l'**équipe dont c'est le chemin**, plus celles du drapeau
  requis (souvent neutre, donc gris). Joueur : il ne voit que son chemin (D75), en bleu,
  à son nom. Console et replay global : condition commune en blanc « Toutes les
  équipes », chemin propre à une équipe à sa couleur ; deux équipes sur le même trajet,
  deux flèches côte à côte (voies décalées de 9 m, étiquettes décalées le long du
  trait). Étiquettes dessinées en image (pas de glyphes). Le replay global montre
  désormais tous les chemins, plus seulement celui de l'équipe tirée en BLUFOR.
- Arbitrage Ruée : `POST /rush/sectors/{zoneId}` `{ side }` (orga). Donné aux
  attaquants : pris tout de suite, journal `rush_captured` `forced: true`, **sans points
  de commandement** (rien n'a été atteint sur le terrain), alerte à tous, victoire si
  c'était le dernier. Rendu à la défense : `rush_returned` (journal, replay, webhook
  `rush.returned`), barre à zéro, le front recule si un secteur plus ancien redevient à
  prendre (la règle « prise définitive » ne lie que les joueurs). Refusé après la
  victoire : remettre à zéro d'abord.
- La boucle de la Ruée, l'arbitrage et la remise à zéro lisent puis réécrivent la même
  ligne `rush_state` : ils passent en file (`RushService.exclusive`), sinon un pas de
  boucle remettait l'ancien état.

## D91 — Ligne de front des drapeaux, appui long sur un drapeau, coordonnées d'un symbole

- Option `flagRules.frontLine` (« Afficher la ligne de front », Modes de jeu) : frontière
  entre les drapeaux tenus par chaque équipe, même calcul que la Ruée
  (`frontBetween`, rush/front.ts), sur l'appareil depuis l'état public des drapeaux ;
  les neutres ne comptent pas. Deux équipes : une ligne, trait de l'une et tirets de
  l'autre (l'équipe du joueur en trait plein) ; plus : le contour de chaque équipe.
  Montrée à tous (la tenue des drapeaux est publique) et au replay (`meta.flagFront`).
- Bug : sur téléphone, un toucher un peu long sur un drapeau (≥ 550 ms) ouvrait la roue
  « ajouter un élément » au lieu du drapeau. `MapObjectTools.onPressFeature` : un appui
  long ou clic droit sur un drapeau ouvre le drapeau.
- Détails d'un symbole : coordonnées au format des réglages (centre pour un dessin),
  copiées d'une touche.

## D92 — Logique de capture : la même pour tous ou une par camp

- Les conditions par équipe (D75) se cachaient derrière des boutons radio « Conditions pour » et
  une case « Conditions propres à … » : quand les camps partent face à face (un QG chacun),
  l'orga ne voyait pas qui suivait quoi. Chaque drapeau a maintenant un choix explicite :
  « Même logique pour tous » (`byTeam` vide) ou « Une logique par camp » (toutes les équipes
  dans `byTeam`, conditions communes vidées), avec un cadre par équipe affiché ensemble.
- Aucun changement de données ni d'API : le passage par camp copie les conditions communes à
  chaque équipe ; le retour garde celles de la première équipe (confirmation si elles diffèrent).
  D'anciennes données mixtes s'affichent par camp, une équipe absente montrant les conditions
  communes qu'elle suit.

## D93 — Marshall (arbitre)

- Invitation propre (`marshal: true` sur `POST /games/{gameId}/invites`, orga seulement,
  sans équipe ni unité). Le Marshall est un membre (`memberships.marshal`) sans équipe,
  avec une session joueur : il garde l'app du téléphone, n'a jamais la console.
- Vue omnisciente **en lecture seule** : il rejoint la room `game:<id>:orga` et lit les
  routes GET comme l'orga (`actorFor(…, { read: true })`) ; toute écriture le traite en
  membre sans équipe (rien de ce qui est réservé à l'orga). Ses positions ne déclenchent
  aucune zone.
- Chat : il partage le canal orga (tous les fils équipe ↔ orga, annonces) et un nouveau
  canal `staff`, entre orgas et Marshalls seulement. Le chat des équipes et les ordres
  partent à la room orga avec `.except(game:<id>:marshal)` : rien dans ses trames.
- Visible ou non des joueurs (`memberships.marshal_visible`, `PUT …/marshal/visibility`,
  par lui-même) : visible, sa position part à `game:<id>` et la photo live de chaque
  joueur l'inclut ; la bascule coupe ses sockets pour qu'il se reconnecte avec la bonne
  audience (comme D34). Symbole : police militaire APP-6D (141200), identité neutre — un
  carré vert « MP » pour les deux camps, hors de l'agrégation et des filtres d'unités.
- Bons points et avertissements (`referee_notes`, tag `arbitrage`) : à un joueur ou à une
  unité, avec un motif ; journal (`referee_note`, avertissement en événement clé), alerte
  `referee:note` au joueur ou à toute l'unité. Pas d'effet sur le score : l'orga décide.

## D94 — Missions

- Préparées par l'orga (onglet « Missions ») : titre, description, objectifs (10 au plus),
  2 photos (même stockage que les photos de la carte, D64), point sur la carte. Brouillon
  invisible des joueurs, même dans les trames (émis à la seule room orga).
- Attribuées à une équipe, à son commandement (niveau ≤ capitaine), à une unité (avec ses
  sous-unités, comme un ordre) ou à un joueur. Destinataires **figés** à l'attribution
  (`mission_recipients`), avec accusé de réception ; une réattribution retire la mission
  aux anciens (`mission:removed`). Les photos d'une mission ne sont servies qu'à qui la voit.
- Chez le joueur : épinglée en haut du fil correspondant (équipe — aussi pour une mission
  personnelle —, escouade ou commandement), comptée dans la pastille du chat tant qu'elle
  n'est pas lue, point en losange doré sur la carte. Pas dans le canal orga.
- Verdict de l'orga (réussie / échouée) : la mission se décroche ; points de score
  (`ScoreService.adjust`, D76) et/ou de commandement (`CommandService.adjust`, D88) à
  l'équipe, positifs ou négatifs. Journal `mission_assigned` / `mission_resolved`
  (webhooks `mission.assigned` / `mission.resolved`). Une mission jugée ne se rouvre pas.

## D95 — Profils d'options (outils des joueurs)

- Liste fermée d'outils retirables (`PLAYER_FEATURES`, shared/features.ts) : marqueurs et dessins,
  photos, mesure, cheminement, ligne de vue, suivi, grille MGRS, coordonnées de sa position.
  Rangée dans `games.settings.disabledFeatures` (on stocke ce qui est **retiré** : une nouvelle
  option est donc active par défaut dans les anciennes parties).
- Trois profils prêts (`FEATURE_PROFILES`) : Complet, Réaliste, Minimal ; tout autre choix est
  « Personnalisé ». Pas de profil enregistré par l'orga pour l'instant (viendra avec les terrains).
- Marqueurs et photos sont arbitrés : le serveur refuse la création à un joueur (403). Les outils
  locaux (D38) disparaissent seulement de l'interface. Changement diffusé en direct (`game:features`)
  et repris dans la photo live. Jamais appliqué au Marshall ni à l'orga.

## D96 — Terrains enregistrés

- Un terrain est rangé au **compte** de l'orga (table `terrains`, comme les QR de drapeaux), pas à
  une partie : il survit à l'effacement des parties et ne part jamais aux joueurs.
- Contenu (`terrainDataSchema`, version 1) : emprise, fond par défaut, réglages (repli, messages
  rapides, modes, règles drapeaux / escorte / Ruée / économie, outils des joueurs), équipes, grades,
  unités, dotations de perks, marqueurs et dessins **de l'orga** (sans photos), zones, drapeaux.
  Exclus : joueurs, messages, missions, liaison BravoSierraMortar (une session de jeu), historique.
- Les identifiants d'origine restent dans le terrain ; au chargement, chaque nouvel identifiant
  remplace l'ancien partout (`remapIds`, pur, clés d'objet comprises). L'escorté (un joueur) est vidé.
- Chargement seulement dans une partie en brouillon. Équipes reprises par nom (sans casse), unités
  par (équipe, nom) ; le reste est ajouté. Zones, drapeaux, objets et perks passent par leurs
  services (contrôles, historique pour le replay, diffusion) ; une donnée refusée est sautée et
  comptée (`skipped`) sans annuler le reste. Un QR de drapeau n'est repris que s'il est au compte
  qui charge et libre dans la partie.
- Export / import en fichier JSON (`.bse-terrain.json`) pour passer un terrain à un autre orga.

## D97 — Bilan PDF de fin de partie (AAR)

- Composé dans le replay (onglet « Bilan PDF »), entièrement sur l'appareil : rien de nouveau côté
  serveur, les données sont celles du replay (journal, chat, positions, ORBAT final).
- PDF par l'impression du navigateur (feuille `.aar-sheet`, A4, une section par page), comme la planche
  d'invitations : pas de bibliothèque PDF embarquée, et les polices de l'app sont reprises.
- Instantanés : la carte du replay capturée telle qu'affichée (fond, cadrage, couches, filtres),
  lue pendant un rendu (`map/capture.ts`, sans `preserveDrawingBuffer`). Carte de chaleur : toute la
  partie (la frise va à la fin le temps de la capture, puis revient).
- Statistiques par unité (`unitReports`, shared/report.ts) : chaque unité additionne ses joueurs et
  ceux de ses sous-unités, ORBAT de fin de partie (D52).
- Logo : l'icône de l'app (`app-icon.svg`) en attendant le logo définitif.

## D98 — Réseaux de Bravo Sierra Events

- Repris tels quels de l'app BSE Medical (même organisateur) : Discord, Instagram, YouTube, Facebook,
  sous les tuiles de l'accueil (`ui/SocialLinks.tsx`). Liens dans `SOCIAL_LINKS`.
- Marques déposées : elles gardent leurs couleurs officielles. C'est la seule exception à D61
  (pas d'icône en couleur) ; elles sont dessinées en SVG dans le code (hors ligne, nettes).
- Le bilan PDF (D97) porte désormais le logo Bravo Sierra Events en couverture.

## D99 — Mode « Battle Royale »

- Nouveau mode (`GAME_MODES` : `br`), réglé par `brRules` ; état `br_state` (graine, temps de jeu, éliminés,
  vainqueur), service `BrService` (boucle d'une seconde, comme la Ruée).
- **Solo ou équipes** : en solo, chaque participant est un camp ; sinon une équipe reste en jeu tant
  qu'un de ses joueurs l'est. Les joueurs doivent tout de même rejoindre une équipe (invitations
  inchangées) : en solo une seule équipe suffit.
- **Solo = cloisonnement** : `rooms.memberAudience` n'envoie plus la position, le statut ni la présence
  d'un joueur à son équipe (registre `soloGames`, tenu par `BrService`), et la photo live d'un joueur
  ne contient que lui. Passer en solo ou en revenir coupe les sockets des joueurs (reconnexion, D34).
  Le chat d'équipe et les marqueurs partagés restent : à l'orga de les retirer (profil « Minimal », D95)
  s'il le veut.
- **Zone calculée partout de la même façon** : fonctions pures (`shared/br.ts`) à partir des règles, d'une
  graine tirée au premier pas de jeu et du temps de jeu (qui s'arrête en pause). Le serveur ne diffuse
  ni cercle ni carrés : l'appareil les recalcule chaque seconde, hors ligne compris, et le replay aussi
  (graine dans `br_started`, temps de jeu d'après les `game_status` du journal).
- **Cercle** : rayons en paliers égaux, chaque resserrement continu puis une pause ; le cercle suivant
  est tiré au hasard dans le précédent (option). **Quadrillage** : une zone « quadrillage » (D58) ; ordre de
  verrouillage tiré avec la graine, des bords vers un dernier carré (ou au hasard), un lot à chaque
  échéance, `keepCells` jamais verrouillés.
- **Hors zone** : seulement sur position fraîche (sans GPS, le compte s'arrête, il ne monte pas). Compte
  remis à zéro au retour et à chaque pause. Avertissement `br:warning` au seul joueur (redit toutes les
  5 s) : bandeau, bip WebAudio (`platform/sound.ts`) et vibration chaque seconde, notification système
  la première fois. Au-delà de la tolérance : élimination, statut « hors jeu » imposé.
- **Élimination** aussi quand le joueur se met « hors jeu » ; un éliminé reste hors jeu (le serveur
  rétablit le statut) jusqu'à ce que l'orga le remette en jeu. « Touché » n'élimine pas.
- **Victoire** dès qu'il reste au plus un camp sur au moins deux au départ ; fin de partie automatique
  (ou simple alerte). Journal : `br_started`, `br_eliminated`, `br_revived`, `br_victory`, `br_reset` ;
  webhooks `br.eliminated`, `br.victory`.
- **Ce que voient les joueurs**, au choix de l'orga : le nombre de joueurs / d'équipes encore en jeu
  (`showAlive` ; caché, les effectifs partent à `null` aux joueurs, route et direct) et l'annonce de chaque
  élimination à tous, avec le nom de l'éliminé (`announceEliminations`). L'orga voit toujours tout.

## D100 — Images superposées à la carte

- L'orga importe une image (plan, vue aérienne, croquis) : JPEG, PNG ou WebP, réduite par l'appareil à
  4096 px et 4 Mo au plus (un PNG reste PNG pour sa transparence) ; 20 par partie. Table `map_overlays`.
- **L'image n'est jamais retouchée par le serveur** : le placement (centre, largeur au sol, rotation horaire
  de la partie visible), le recadrage (fractions de l'image) et l'opacité sont des réglages. Chaque appareil
  calcule les coins (`overlayCorners`, shared/overlay.ts, pur et testé) et dessine le recadrage sur un canvas ;
  recadrer garde la partie gardée en place (`recrop` : même échelle, nouveau centre).
- Sur la carte : source « image » MapLibre au-dessus du fond et sous toutes les couches métier.
- Édition dans Direct → « Images » : poignées (marqueurs déplaçables) pour déplacer, redimensionner
  (proportions gardées) et tourner ; réglage affiché pendant le geste, envoyé au lâcher.
- **Visibilité** comme les marqueurs de l'orga (D54) : tous, une équipe, orgas. Chaque room reçoit sa
  liste (`overlays:update`) ; l'image passe par une route qui contrôle la même visibilité. Hors ligne :
  liste sous `bse.overlays.*`, images dans le cache `bse-overlays`, effacés par `leave()`.
- Gardées par les terrains (image en base64 dans le terrain) et montrées par le replay dans leur
  dernier état (D52).

## D101 — Import de KMZ / KML

- Onglet Intégrations → « Importer un KMZ / KML » (sur le modèle de map.army). Le fichier est lu **sur
  l'appareil** (`web/src/mapimport` : dézippage fflate, lecture pure du KML testée avec xmldom) ; la partie
  reçoit ensuite des données par l'API ordinaire, comme le ferait un client tiers (§10).
- Repère → marqueur « point de coordination » (icône du catalogue à liseré coloré ; aucune icône n'est
  inventée) ; trait → dessin ou zone-ligne ; surface → dessin ou zone, au choix ; GroundOverlay (LatLonBox ou
  gx:LatLonQuad) → image superposée (D100) en place. Styles partagés, StyleMap (style « normal ») et styles en
  ligne ; couleurs KML aabbggrr ; dossiers à cocher ; descriptions HTML ramenées au texte.
- Visibilité choisie à l'import : tous, une équipe, orgas (objets : `shareScope`, zones : `visibility`).
- Nouvelle route `POST /games/{id}/objects/import` (orga, 2000 objets, id fournis donc sans doublon au renvoi) ;
  `POST /zones/import` prend `visibility` / `teamIds`. Non repris : images distantes, liens réseau, modèles 3D,
  trous des surfaces ; tracés allégés à 500 points.

## D102 — Export KMZ de la carte

- Onglet Intégrations → Exports → « KMZ (carte) », route `GET /games/{id}/export/kmz` (orga, couches
  `zones,objects,overlays`). Le KML est écrit par une fonction pure (`toKmlMap`, shared/formats.ts) ; le serveur
  l'emballe avec fflate, les images rangées sans recompression.
- Dossiers Images, Zones, Dessins, Marqueurs ; cercles en polygones ; photos non reprises. Les images superposées
  partent **entières** (le recadrage est un réglage de l'app) et calées par leurs quatre coins (`gx:LatLonQuad`, ce
  qui garde la rotation).
- Icône et affiliation des marqueurs dans `ExtendedData` (`bse:icon`, `bse:affiliation`) : l'import (D101) les
  relit, donc exporter puis importer reprend une carte d'une partie à l'autre sans passer par les terrains (D96).

## D103 — Connecteur BSE Médical

- Onglet Intégrations → « BSE Médical » (replié, discret) : code de la partie multijoueur BSE Médical
  (liaison en ligne, Firebase), lue par le serveur (`GET /medic-link/game`, identité anonyme Firebase renouvelée,
  jamais un nouveau compte par heure) ; chaque équipe MapLink est rattachée à une équipe BSE Médical ou à aucune.
  Réglage `medicLink` de la partie (comme `mortarLink`, non gardé dans les terrains).
- Bouton à la croix dorée (forme de l'icône de BSE Médical, au trait : D61) pour les joueurs des équipes rattachées.
  Il ouvre BSE Médical avec `?maplink=1&join=&fb=1&team=&name=&ret=` : BSE Médical rejoint la partie et l'équipe
  sans menu, montre l'écran de tirage et, la fiche fermée, revient sur `ret` avec `?bseMedic={drawn, card,
  severity, source}`. `ret` n'est accepté que vers les adresses de MapLink (Pages, `https://localhost`,
  `capacitor://localhost`, localhost de dev). Les apps Android / iPhone ouvrent BSE Médical dans leur vue
  (`server.allowNavigation`, changement natif : versionCode 3).
- Le tirage est rapporté par le téléphone (gardé sur l'appareil s'il n'a pas de réseau, `bse.medic.*`) ; le serveur
  y met son heure, le nom, l'équipe et la dernière position connue, et le journalise (`medic_draw`, visible de
  l'équipe, webhook `medic.draw`). Un même identifiant n'est noté qu'une fois, même envoyé deux fois en même temps.
- Replay : croix à la couleur de l'équipe (couleurs de la vue), décalée du symbole du joueur, qui pâlit sur sa durée
  (« Visibles » 1 / 5 / 15 / 60 min ou jusqu'à la fin), couche « Cartes médicales » et repère « Médical » de la frise.
- Décision du propriétaire : la croix médicale n'apparaît que sur le replay, au lieu du soin. Seule exception, au choix
  de l'orga (« Croix sur le joueur pendant un soin », `showWhileTreating`, coupée par défaut) : en direct, une croix
  sur le symbole du joueur de son départ vers BSE Médical à son retour (ou à sa carte notée, dix minutes au plus),
  diffusée comme sa position (`memberAudience` : équipe et orgas, lui seul en Battle Royale solo). Soins en cours
  gardés en mémoire du serveur seulement.

## D104 — Console : chacun ses parties

- Décision du propriétaire : dans la console, chaque orga ne voit que ses parties et leurs replays (déjà le cas :
  `game_orgas`). Le super-admin, qui voyait toutes les parties du serveur, ne voit plus que les siennes par défaut ;
  la case « Voir aussi les parties des autres orgas (super-admin) » (gardée sur l'appareil, `bse.console.showOthers`)
  les remontre. `GET /games?scope=mine|all` (défaut `all` : inchangé pour les clients de l'API) ; ses droits
  d'accès à une partie ouverte par son adresse ne changent pas.

## D105 — Économie de batterie de l'app

- Demande du propriétaire : que l'app consomme le moins de batterie possible. Sans toucher à ce que voient les
  joueurs ni à la cadence d'envoi des positions (§7), on supprime le travail inutile :
  - **Carte** : une source GeoJSON qui reçoit des données identiques ne repart pas dans MapLibre (découpage,
    nouveau dessin) — `installSetDataGuard`, map/power.ts. Avant, mortiers et perks redessinaient toute la carte
    chaque seconde même vides.
  - **Minuteries de la carte** (`visibleInterval`) suspendues page cachée (écran éteint, autre app), relancées
    une fois au retour ; clignotements décoratifs (`pulse` : prochains carrés du Battle Royale, secteur de Ruée)
    fixes en mode économie. Les alertes (zone qui clignote) clignotent toujours, page visible.
  - **Écran joueur** : plus recalculé chaque seconde sans raison. L'horloge (`useClock`) ne tourne que si un temps
    s'y écoule (perk, brouillage, recharge, escorte, score au temps, capture, fenêtre de drapeau) ; un relevé GPS
    sans changement visible (moins d'un mètre, même précision et même cap) n'est pas transmis, un toutes les 5 s
    au moins (`isSignificantFix`). L'envoi au serveur garde sa propre minuterie.
  - Carte dessinée au plus en ×2 sur les écrans ×3 (`pixelRatio`) ; photo live gardée sur l'appareil seulement si
    elle a changé ; sonde du serveur (`/health`) arrêtée page cachée.
- Avec : « Plein écran » proposé sur ordinateur seulement (souris, hors apps) — il faisait planter l'app iPhone ;
  colonne de boutons de la carte en grille qui passe sur une seconde colonne quand l'écran est trop bas
  (téléphone en paysage), au lieu de sortir de l'écran.
- Suite native (cadence du GPS Android, batterie dans les apps) : D106.

## D106 — Économie native : cadence du GPS Android, batterie dans les apps

- Demande du propriétaire, suite de D105. Version native 4 (1.3), **`minNative` laissé à 3** : le web reste
  compatible avec les apps déjà installées (nouvelle option ignorée, plugin absent détecté).
- **GPS Android** : le plugin fixait un relevé par seconde. Patch (`patches/`, patch-package au `postinstall`)
  qui ajoute l'option `interval` ; l'app demande 2 s, 5 s en économie (`NATIVE_GPS_INTERVAL_MS`). L'envoi
  restant à 3 s / 10 s (§7), rien ne change pour les autres joueurs. Haute précision gardée (terrain).
- **Batterie dans les apps** : plugin officiel `@capacitor/device` (`getBatteryInfo`), relu chaque minute et au
  retour dans l'app. L'iPhone, dont le navigateur ne donne pas le niveau, passe enfin seul en économie sous 20 %.
- iPhone : cadence GPS inchangée (iOS la gère, le plugin n'a pas de réglage d'intervalle).

## D107 — App iPhone sans mise à jour depuis le site

- Refus d'Apple (TestFlight externe, 20/12/2026), règle **2.5.2** : l'app contenait du code capable de changer
  son comportement après la vérification. C'est le module `@capgo/capacitor-updater`, qui télécharge et installe
  la dernière version web du site (D66, D67).
- Sur iPhone, ce module **n'est plus embarqué** : `ios.includePlugins` (`IOS_PLUGINS`, `web/capacitor.config.ts`)
  liste tous les plugins sauf lui ; `startAppUpdates` ne fait rien sur iPhone. Un test vérifie que la liste suit les
  plugins du projet ; la CI iOS échoue si le module revient dans `Package.swift`.
- Conséquence : chaque version iPhone passe par un build TestFlight / App Store. L'app Android garde ses mises à
  jour depuis le site (le Play Store les admet pour du code web exécuté dans la WebView).

## D108 — Modération des contenus et suppression du compte (règles Apple 1.2 et 5.1.1(v))

- Demande du propriétaire après le refus de D107 : rendre l'app conforme avant l'App Store.
- **Filtre** (`cleanText`, shared/moderation.ts) : le serveur masque les insultes et termes haineux (liste courte,
  français et anglais, mot entier sans accents, pluriels) dans les messages, ordres, libellés et commentaires
  d'objets, pseudos et indicatifs. Première lettre gardée (« c****** »). L'argot du jeu reste permis.
- **Signalements** (`content_reports`, ModerationService) : un joueur signale un message, un élément de la carte ou
  un joueur qu'il voit (jamais ce qu'il ne voit pas, jamais lui-même), avec un motif et une précision. L'extrait est
  figé. L'orga le reçoit en direct (`report:new`, room orga **sans le Marshall** : l'extrait peut venir du chat d'une
  équipe), dans l'onglet « Signalements » du Direct, et le traite : retirer le contenu (message remplacé par
  `REMOVED_MESSAGE_BODY` et renvoyé à ceux qui l'ont reçu ; objet supprimé), retirer le joueur (`removeMember`) ou
  classer. Les signalements du même contenu sont réglés ensemble. Tag `signalements` (droit `messages`).
- **Blocage** : sur l'appareil, par partie (`bse.blocks.<partie>`, effacé par `leave()`). Les messages et éléments du
  joueur bloqué ne s'affichent plus ; le blocage accompagne un signalement, l'orga peut retirer le joueur du service.
  Débloquer dans « Privés ».
- **Contact publié** : « Contact et signalements » dans les réglages (site de l'éditeur, `CONTACT_URL`).
- **Suppression du compte** : `DELETE /auth/me` `{ password }`, depuis la console (« Supprimer mon compte »). Les
  parties dont le compte est le seul orga sont effacées (`deleteGames`) ; les autres restent à leurs co-orgas. Les
  références au compte (créateur d'une partie, d'une invitation, d'une clé API) passent à `null` (migration 0025).

## D109 — Fiabilité, batterie et chasse aux bugs

- Demande du propriétaire : fiabilité, performances, batterie (écran allumé et éteint), recherche de bugs.
- **Envoi selon la précision** (`shouldSendPosition`) : le déplacement doit dépasser `minMoveMeters` et la moitié de la
  précision du relevé (plafonnée à 20 m). Un joueur immobile au GPS flou n'émet plus toutes les 3 s (radio, données,
  serveur) ; le battement (30 s / 60 s) prouve toujours qu'il est là. La trace hors ligne suit la même règle.
- **Page cachée** (écran éteint, app en arrière-plan) : les positions reçues des équipiers sont mises de côté (la
  dernière par membre) et appliquées au retour ; une photo complète les remplace. React ne recalcule plus l'écran
  à chaque position que personne ne regarde. Les alertes, messages et ordres arrivent toujours tout de suite.
- **Filet de sécurité** (`ui/ErrorBoundary`) : un plantage d'affichage montre « Un problème est survenu » avec
  « Recharger » / « Accueil » au lieu d'un écran blanc ; un morceau de l'app introuvable après une mise à jour
  recharge la page une fois (au plus toutes les 30 s).
- **Nouvel essai après coupure** (`useAsync`, 18 chargements de la console) : serveur injoignable (redémarrage de la
  VM, réseau du terrain) → nouvel essai seul à 2 s, 4 s, 8 s… jusqu'à 30 s, et tout de suite au retour du réseau ou de
  l'écran. Avant, la page restait sur « Serveur injoignable » jusqu'à un rechargement à la main.
- **Bugs trouvés** : la carte du joueur bouclait sans fin avant le chargement du profil (`useBlocked` rendait un
  nouveau tableau vide à chaque lecture : un instantané de `useSyncExternalStore` doit être stable) ; en paysage, la
  zone de saisie du chat sortait de l'écran (la liste rétrécit désormais sous 500 px de haut) ; le manuel comptait
  dix onglets de partie au lieu de onze.
- Parcours vérifié sans erreur ni débordement : pages publiques, app joueur (portrait, paysage, ordinateur), onze
  onglets de la console (téléphone et ordinateur), replay.

## D110 — Accueil : démos guidées

- Demande du propriétaire : réseaux sociaux en bas à droite de l'accueil, bouton « Démo » en bas à gauche, qui explique
  l'app et ses boutons par catégories (présentation, orga, rejoindre une partie, carte ouverte) et sous-menus par rôle.
- **Visites pas à pas** (`/demo`, `/demo/:tourId`) : un écran de l'app, le bouton expliqué en surbrillance, son texte,
  « Retour » / « Suivant » / « Terminer » ; la fin ramène au choix des démos, catégorie encore ouverte.
- **De vrais écrans photographiés**, pas l'app rejouée avec un faux serveur : rien à simuler, rien d'actif, et aucune
  différence avec ce que voit le joueur. `npm run demo:shots` refait tout (compte provisoire et partie fictive créés
  puis effacés) et note lui-même la place de chaque bouton (`shots.json`) : rien à recaler à la main.
- Écrans au format téléphone partout (console comprise), pour rester lisibles sur un téléphone. Ils sont en français ;
  les explications existent en français et en anglais.
- Les images (.webp, environ 2 Mo) ne sont pas mises en cache d'avance par le site : les démos y demandent du réseau.
  Elles sont embarquées dans les apps.

## D111 — Tablette : fenêtres sur le côté, comme sur ordinateur

- Demande du propriétaire : sur tablette, une mise en page proche du PC, avec la fenêtre sur le côté.
- La colonne de droite de D83 vaut maintenant aussi pour les tablettes, debout et couchées : la carte se réduit à côté
  et reste visible et utilisable. Largeur : 36 % de l'écran, au moins 360 px, au plus 440 px. Cibles de 56 px gardées
  (doigt, gants) ; les 44 px restent réservés à la souris.
- Une tablette se reconnaît au plus petit côté de l'**écran** (600 px ou plus, `min-device-width` / `min-device-height`),
  pas à la page : sinon le clavier affiché, qui réduit la page, ferait changer la disposition pendant la saisie.
- Console : la vue live garde le panneau à côté de la carte dès 760 px sur tablette (900 px avant) ; sur grand écran, le
  choix d'un symbole et les formulaires d'objet s'ouvrent sur le bord droit de la carte au lieu d'en couvrir le bas.
- Téléphone inchangé, debout comme couché : fenêtre en bas.

## D112 — Accueil « vue du terrain »

- Choix du propriétaire parmi quatre maquettes : une vue aérienne en haut (téléphone, tablette debout) ou à droite
  (écran large, téléphone couché), et le menu en liste.
- Ordre demandé : « Ouvrir la carte », « Rejoindre une partie », « Sandbox », « Console orga ». Avec une partie en
  cours, « Reprendre la partie » prend la place de « Ouvrir la carte ».
- « Sandbox » (l'ancien « Planif » des maquettes) est annoncé « Bientôt disponible » et n'ouvre rien : contenu à définir.
  Caché dans l'app iPhone d'ici là, Apple refusant les fonctions annoncées mais absentes (règle 2.1).
- Pas de bloc doré permanent : il apparaît derrière l'entrée survolée à la souris (ou visée au clavier).
- Logos des réseaux sociaux en jaune sur noir, au lieu de leurs couleurs officielles (remplace ce point de D98) ;
  sans fond quand ils sont posés sur la photo. Cadre « Connecté » et roue dentée sur un fond à 50 %.
- Photo : BD ORTHO de l'IGN (massif du Caroux), Licence Ouverte, d'où la mention « © IGN ». Elle est embarquée
  (300 Ko, déjà assombrie) et mise en cache d'avance : l'accueil s'affiche aussi hors ligne.

## D113 — Fenêtres du joueur transparentes

- Demande du propriétaire, choisie sur photos : fond à 50 % (92 % avant) pour les fenêtres, le cadre d'infos, les
  boutons de la carte, la roue et la barre de tracé. Textes blancs cernés de noir, or un peu plus clair.
- Les alertes (ordre reçu, zone, perk) gardent leur fond plein. Rien ne change dans la console.
- Téléphone : les boutons de la carte et « Vivant » se cachent tant qu'une fenêtre est ouverte, sinon ils se mêlent à
  son texte ; les outils de mesure gardent la colonne de boutons. Tablette et ordinateur : la fenêtre est à côté de la
  carte (D83, D111), rien ne se cache et seuls le cadre et les boutons posés sur la carte laissent voir à travers.

## D114 — Roue en hexagones, version sur l'accueil

- Demandes du propriétaire. Les boutons de la roue (centre compris) sont des hexagones au lieu de ronds, dans l'app
  joueur comme dans la console. La roue s'élargit avec le nombre de choix pour que deux voisins ne se chevauchent pas.
- Accueil, en bas à droite, en petit : `versionName` de `web/native.json` puis les 7 premiers caractères du commit
  (« dev » en local), pour savoir si un appareil a la dernière mise en ligne.
- À côté des réseaux : le site de Bravo Sierra Events, avec le logo BSE en jaune (`bse-logo-gold.png`, tiré du logo fourni
  sans son ombre). Sur téléphone debout, les icônes se resserrent pour tenir à droite de « Démo ».

## D115 — Source du fond de carte repliée

- Demande du propriétaire : la mention « © IGN Géoplateforme » (ou OpenStreetMap) ne s'affiche plus d'office en bas à
  droite de la carte ; il reste le « i », qui la montre quand on le touche. Elle ne doit pas être retirée : la citation de
  la source est exigée par les licences IGN et OpenStreetMap.

## D116 — Tracé à main levée

- Demande du propriétaire, pour les traits, flèches et zones (polygone) de la roue, côté joueur et console : bouton
  « Main levée » dans la barre de tracé. Un doigt ou la souris dessine, deux doigts déplacent la carte (l'inclinaison 3D
  à deux doigts est coupée pendant ce temps). Le choix reste actif d'un tracé à l'autre.
- Le tracé est allégé au lever du doigt (2 pixels d'écart au plus, 500 points au maximum comme le serveur l'exige).
- La pointe d'une flèche s'oriente sur le bout du tracé, plus sur un dernier segment minuscule.

## D117 — Sous-choix déployés dans la roue

- Demande du propriétaire : « Traits », « Zones » et « Perks » ne remplacent plus la roue par une autre. Le bouton passe en
  jaune, texte noir, et ses choix apparaissent derrière lui, sur un second cercle. Un trait discret relie le bouton au choix le plus proche, puis les choix entre eux. Un seul
  bouton ouvert à la fois ; le retoucher le replie.
- Place calculée par `objects/wheel.ts` (pur, testé) : la roue se décale du strict nécessaire, et se réduit sur les plus
  petits écrans, pour que tout reste visible. Une nouvelle entrée à sous-choix n'a qu'à donner `children`.

## D118 — Console orga : menu à gauche, terrain en fond, cases transparentes

- Demande du propriétaire, sur maquettes : son fond de carte sombre derrière des cases à 65 % d'opacité, menu à gauche partout,
  nom de la partie et avancement en haut. Direct du modèle 1, Général et Perks du modèle 3, Mes parties du modèle 1.
- Sous 1000 px, le menu redevient une ligne qui défile sous le nom de la partie. Styles dans `console/console.css`.
- L'avancement remplace les boutons de statut ; chaque passage est confirmé. « Équipes » et « Grades » ne font plus qu'une fenêtre.
- Général : liste de préparation déduite des données (rien à cocher à la main), outils des joueurs en tuiles.
- Perks : une seule barre d'enregistrement pour tous les changements de la fenêtre.
- Photo de partie (`game_covers`, 1 Mo au plus, réduite sur l'appareil) : vue des seuls orgas, sinon le terrain du fond.
- Correction : depuis zod 4, `.partial()` remettait les valeurs par défaut des champs non envoyés (renommer une équipe lui rendait
  sa couleur d'origine ; déplacer un marqueur effaçait son étiquette et son partage). Tout schéma de modification passe par `patchOf`.

## D119 — Modes de jeu : cartes à activer, réglages en colonnes

- Choix du propriétaire, sur maquettes : les quatre modes en cases à interrupteur (modèle 1), les réglages en colonnes sous la carte
  (modèle 3). La case dit « Prêt » ou ce qui manque. La carte reste collée en haut pendant qu'on descend dans les réglages.
- Drapeaux : la fiche s'ouvre sur place ; l'ordre de capture par camp (D92) y est toujours visible, et résumé sous chaque drapeau de la
  liste (« Bleus : après Nord et Sud », « Rouges : libre »).
- Escorte et Ruée : étapes numérotées, réordonnées en tirant le numéro à la souris ; ▲ ▼ restent pour le doigt et le clavier.
- Pièces communes aux quatre éditeurs dans `console/mode-ui.tsx`. Aucun changement côté serveur.

## D120 — Missions : phases, icônes, compte rendu

- Choix du propriétaire, sur maquettes : modèle 1 (liste par avancement, carte, fiche en volets Briefing / Attribuer / Suivi).
- Une mission = ce qui est visible dès le départ (8 photos, 12 icônes, point, zone) + 10 phases au plus, chacune avec son texte, ses
  photos et ses icônes (onglets « Missions » et « Points » du catalogue). `progressive` : une phase non atteinte n'est **pas envoyée**
  aux joueurs, photos et icônes comprises (`missionForPlayer`) ; sinon tout est visible dès le départ, au choix de l'orga.
- Le plus gradé des destinataires valide la phase en cours et envoie le compte rendu (texte, photos, position), lu des seuls orgas.
  L'orga peut cocher ou rouvrir n'importe quelle phase. Le compte rendu met la mission « à juger » : le verdict reste à l'orga.
- Durée limitée : le décompte ne court que partie en cours. Temps écoulé : échec sans points, ou à juger, au choix.
- Départ automatique (heure, autre mission, drapeau, zone) vérifié par le serveur chaque seconde, partie en cours.
- `objectives` reste dans l'API (textes des phases visibles) pour les apps déjà installées. Les anciennes missions gardent toutes
  leurs phases visibles.
- Non fait : icônes de mission au replay, missions dans les terrains enregistrés.

## D121 — Roue d'un joueur, secteurs et formations

- Demande du propriétaire : toucher un allié ouvre une roue (ligne de vue, distance, détails) au lieu de le suivre aussitôt ; se
  toucher ouvre la sienne, avec « Secteur » et « Formation » pour un chef qui a au moins un équipier en jeu. La fiche « Détails » permet au
  chef de changer fonction, unité et chef, avec les droits de l'ORBAT (`PATCH …/members/{id}` pour la fonction).
- Le **serveur** place les hommes (`shared/stance.ts`, pur, testé) : le chef reçoit tout, un homme sa seule place. Il est prévenu
  (vibration, notification, bandeau) quand le chef choisit, pas quand il tourne le dispositif.
- Groupe = unité du chef et ses équipes de feu ; section : son noyau seulement. Un homme n'a qu'une place, la dernière demandée.
- Places : éclaireur en pointe, mitrailleur sur l'avant ou aux ailes, radio et médic près du chef, un homme vers l'arrière dès que
  l'effectif suffit ; aucun secteur ne couvre un équipier (test sur toutes les formes, 1 à 12 hommes). Secteurs : 360° partagés ; à deux ou trois, le
  chef garde le front.
- Écarts 5, 10, 15, 20, 30 m : en dessous, le GPS d'un téléphone n'est pas assez précis.
- La formation suit la **route** du chef, jamais le cap de son téléphone : il faut deux tronçons de 12 m dans la même nouvelle direction pour
  engager un virage, puis 5° par seconde. Les secteurs restent où ils ont été demandés. Deux boutons tournent le tout de 45°.
- Un fantôme s'efface à 4 à 8 m de la place (selon l'écart) et ne revient qu'à 1,8 fois cette distance.
- Gardé en mémoire du serveur : un redémarrage de l'API lève les dispositifs. Non fait : replay, vue de l'orga, relais radio. Refusé en
  Battle Royale solo (pas de coéquipiers).

## D122 — Ordres dans la messagerie, téléphone en paysage

- Demande du propriétaire : plus de bouton « Ordres » sur la carte du joueur ; à côté d'« Envoyer », un bouton « Ordre » envoie le texte
  comme ordre à ceux de la discussion. L'ordre et ses accusés s'affichent dans cette discussion ; la pastille du ✉ les compte.
- Destinataires (`channelOrderRecipients`, partagé) : ceux qui lisent le fil **et** sont d'un grade inférieur, figés à l'envoi. Dans
  « Équipe », un chef vise donc aussi des hommes hors de sa branche : c'est la discussion qui décide, plus l'arbre. Un supérieur
  présent dans le fil voit l'ordre sans avoir à l'accuser. Pas de subordonné dans le fil : pas de bouton.
- Un joueur ne peut plus viser une seule sous-unité depuis son téléphone (un ordre privé à son chef la remplace) ; la console garde
  son onglet « Ordres » et la route par nœud de l'arbre.
- Route à part (`POST …/channel-orders`) : un serveur pas encore à jour répond 404, dit dans le chat, au lieu d'ignorer le canal et
  d'envoyer un ordre privé à toute l'équipe. Un envoi refusé par le serveur s'affiche désormais dans le chat.
- Téléphone en paysage : barre de tracé sur une ligne en bas, consigne effacée dès le premier trait ; canaux du chat sur la ligne du titre,
  boutons de 44 px, mission épinglée à gauche des messages ; options de carte sur deux colonnes, et défilantes si l'écran est trop bas.

## D123 — Ordres : sa branche seulement, et choix des groupes à l'envoi

- Demande du propriétaire, qui corrige D122 : dans « Équipe », un ordre n'arrive qu'au groupe de celui qui le donne (son unité et celles
  en dessous) ; le commandant garde toute l'équipe. Un capitaine sans unité n'a donc personne à commander dans « Équipe ».
- Si les destinataires possibles sont dans plusieurs groupes, « Ordre » demande lesquels (`orderGroups`, chat/model.ts) avant de partir.
  Rien n'est coché d'avance ; toucher une section coche ses groupes ; une équipe de feu compte dans son groupe. Un seul groupe, ou un
  message privé : pas de question.
- `unitIds` de `POST …/channel-orders` : unités exactes, sans leurs sous-unités ; le serveur les recoupe toujours avec la branche.
- Un ordre n'est plus visible que de l'émetteur, des destinataires et de l'orga : ni les autres groupes, ni les supérieurs présents dans
  la discussion (D122 le leur montrait).

## D124 — Replay : export des longues parties et découpe

- Demande du propriétaire : pouvoir exporter le replay d'une partie de 72 h. L'enregistrement n'avait pas de limite ; l'export s'arrêtait à
  24 h (D52), comptées depuis la première préparation au journal. Plus de limite : le fichier est écrit joueur par joueur, sans tenir toute
  la partie en mémoire.
- Autour : 20 000 messages au replay (2 000 avant), bilan et carte de chaleur chargés par 2 h l'une après l'autre (plus de 200 demandes
  d'un coup sinon), trace hors réseau acceptée jusqu'à 72 h (6 h avant ; toujours 1 200 points au plus par téléphone, ≈ 1 h de marche).
- Découpe : l'orga d'une partie terminée ou archivée pose un début et une fin (`games.settings.replayTrim`), proposés sur le premier
  « en cours » et le dernier « terminée ». Replay, bilans et export les suivent. **Réversible** : rien n'est effacé, la purge (D68) s'en charge.
- Le journal d'avant le début reste envoyé (et dans le fichier exporté) : il donne l'état de la carte au départ (zones, drapeaux,
  statuts). Il n'est ni affiché ni compté. Les messages hors découpe ne sont pas envoyés.
- Pas concernés : les exports GPX / KML / GeoJSON, qui ont leurs propres bornes.

## D125 — Sandbox : préparer un plan à plusieurs, hors partie

- Demande du propriétaire : une carte pour tracer, placer des icônes et inviter par lien ou QR ; plans gardés, exportés et chargés ; options
  bloquées aux invités ; gros pointillés jaunes autour de l'écran ; rien dans les replays.
- Repose sur la sortie rapide (D59) : partie `kind = 'sandbox'`, une équipe, sans orga ni compte, `POST /sandboxes` (route à part : un
  serveur pas à jour répond 404 au lieu d'ouvrir une sortie avec positions). Effacée après 7 jours, ou 10 min après sa fermeture.
- **Aucune position** : on prépare souvent de chez soi. L'app n'en envoie pas et le serveur les refuse, anciennes versions comprises. Sans
  orga, le replay n'est ouvert à personne.
- Tout le monde modifie tout, sauf ce que l'hôte bloque (`SANDBOX_RIGHTS`, pour tous les invités à la fois). Un type bloqué ne se modifie
  plus, même par son auteur : l'hôte peut figer le plan. Pose, modification et chargement sont refusés par le serveur.
- Plans : 10 sur l'appareil (`bse.plans`, hors des caches effacés en quittant), fichier JSON `bse-maplink-plan`, 1000 éléments au plus. Sans
  auteurs, sans photos (trop lourdes), sans éléments privés. « Remplacer » (hôte) ne vide la carte que si le plan a donné quelque chose.
- Une partie et un sandbox cohabitent sur l'appareil, sinon préparer un plan ferait perdre la partie rejointe. Pendant le sandbox, la
  partie ne reçoit plus la position du joueur ; c'est dit à l'ouverture.
- L'entrée de l'accueil est désormais montrée aussi sur iPhone (D112 la cachait tant qu'elle n'ouvrait rien).

## D126 — Sandbox ouvert depuis une partie

- Demande du propriétaire : ouvrir un sandbox depuis le menu ☰ d'une partie ouverte, en cours ou en pause, y inviter des gens de l'ORBAT,
  voir la partie en transparence et en pointillé, et choisir au retour les dessins à importer.
- `games.parent_game_id` relie le sandbox à sa partie. Inviter = créer une appartenance au même joueur dans le sandbox : pas de QR ni de
  lien (refusés), seulement des membres de **son équipe**, donc rien à révéler. En Battle Royale solo, personne à inviter.
- La transparence vient de la **propre session de partie** du joueur, qui reste reliée (`useWaitingGame`, identité `'waiting'`) : le serveur
  du sandbox ne connaît rien de la partie. Un brouillage de carte cache aussi les fantômes, et les outils retirés par l'orga (D95) le
  restent, sinon le sandbox les contournerait. Marqueurs et photos retirés n'empêchent pas de dessiner le plan.
- Contrairement au sandbox seul (D125), **la position continue de partir vers la partie** : on s'en sert pendant le jeu. Les ordres reçus,
  alertes de zone et missions s'affichent en bandeau ; on répond dans la partie.
- Import : passe par la file d'envoi de la partie (marche hors réseau), partage au choix, éléments déjà présents décochés, sans photos.
  Refusé si l'orga a retiré les marqueurs.
- À la fin de la partie, le sandbox passe en lecture seule et reste 7 jours, le temps de garder le plan. Supprimé avec la partie ; un joueur
  retiré de la partie l'est aussi de ses sandbox.

## D127 — Imprimer la carte depuis le sandbox

- Demande du propriétaire, d'après une carte topographique en exemple : imprimer (ordinateur) ou télécharger en PDF (partout) ce qui est à
  l'écran ; A4 ou A3, portrait ou paysage ; coordonnées dans le format choisi ; feuilles à cocher selon l'échelle ; marqueurs au choix ;
  style BSE, sans QR code.
- Échelles du 1:10 000 au 1:50 000 comme demandé, plus 1:2 500 et 1:5 000 : un terrain d'airsoft fait souvent moins d'un kilomètre. Au
  départ, la plus précise qui met l'écran sur une feuille. 6 feuilles × 6 au plus.
- Les feuilles d'un tirage partagent une projection (échelle exacte au milieu de l'écran) : elles se raccordent bord à bord.
- Nord géographique en haut, comme à l'écran ; les lignes MGRS / UTM sont donc un peu inclinées, et leur écart est écrit avec la
  déclinaison (modèle WMM2025, bibliothèque `geomagnetism`, Apache 2.0).
- Page = une image à 300 points par pouce en A4 (212 en A3, limite de mémoire des iPhone). Le PDF est écrit à la main : une image par
  page ne justifie pas une bibliothèque.
- Cartouche sur fond blanc (demande du propriétaire : pas de bloc noir) : le logo BSE y a ses lettres blanches à l'encre, l'or est gardé.
- Pas d'heure de pose à côté des icônes et des dessins sur le papier (demande du propriétaire) ; l'écran la garde.
- Pas de courbes de niveau annoncées : l'IGN ne publie pas leur pas pour ce fond. Commune la plus proche demandée à l'IGN, facultative.
- Quadrillage retiré par l'orga (D95) : retiré aussi du papier, avec les coordonnées des bords et des coins.

## D128 — Mes parties : accueil, deux parties, replay du joueur

- Demande du propriétaire : « Quitter la partie » propose d'aller à l'accueil en y restant connecté ; deux parties et deux sandbox à la fois,
  avec un avertissement avant de perdre la plus ancienne ; les parties terminées restent listées, à revoir, enregistrer ou supprimer.
- « La plus ancienne » = la moins récemment ouverte. Elle est quittée côté serveur, après que la nouvelle a été rejointe.
- Seule la partie à l'écran est reliée : à l'accueil ou dans l'autre partie, la position ne part plus (l'écran le dit).
- **Replay du joueur** (choix du propriétaire) : une fois la partie finie, **toutes les équipes**, avec les marqueurs et dessins posés par
  les joueurs. Rien de l'orga : ni ses messages et annonces, ni missions, notes du Marshall, alertes de zone, points, marqueurs, images ou
  zones cachées. Messages : ceux de son équipe que le joueur pouvait lire. Les éléments privés des autres et leurs interceptions radio
  restent privés. C'est la seule exception à « ne jamais recevoir les données adverses », et elle attend la fin de la partie (409 avant).
  Le filtre est dans `replay/player-view.ts`. La découpe de l'orga (D124) s'applique.
- Qui a quitté de lui-même garde sa session, qui n'ouvre plus que `/me/game` et `/me/replay*` (`resolveFormer`) ; qui a été retiré par
  l'orga n'a rien.
- La partie disparaît du serveur à la date de l'orga ; un compte à rebours l'annonce. Le replay enregistré reste sur l'appareil
  (cache `bse-replays`), même après. Sinon il ne reste que le nom de la partie et la fiche du joueur (pseudo, indicatif, équipe, unité,
  grade, rôle).
- « Exporter mes parties » : un fichier avec les fiches et les replays enregistrés, relu sur ordinateur dans la même page, sans compte. Il ne
  contient aucun jeton. « Supprimer » n'agit que sur l'appareil.
- Photos et images superposées ne s'affichent pas dans ce replay : elles demandent une session dans la partie.

## D129 — Accueil animé sur ordinateur et tablette

- Demande du propriétaire : sur ordinateur et tablette (debout comprise), retirer « © IGN », faire glisser lentement la photo, avec des
  symboles alliés et hostiles et un drone en orbite, transparents, en fondu. Le téléphone garde la photo fixe et sa mention.
- La Licence Ouverte demande de citer la source : sur grand écran, la mention passe dans les réglages (« Photo de l'accueil »).
- Trois symboles au plus, qui arrivent un par un toutes les 5 à 16 s, à une place et dans une direction tirées au hasard (le propriétaire
  trouvait la première version trop chargée).
- Décor seulement (aucune position réelle), animé en CSS : rien ne tourne quand l'onglet est caché, et tout s'arrête si l'appareil
  demande moins d'animations. Chargé à part, pour ne pas retarder l'accueil.

## D130 — Revue générale : pannes, écrans, batterie

- Demande du propriétaire : recherche de bugs partout, mise en page de chaque fenêtre sur chaque support, vitesse et batterie.
- **Base en panne un instant** : une connexion temps réel arrivée à ce moment arrêtait l'API pour tout le monde. Le serveur coupe maintenant
  la liaison et l'appareil revient seul ; un refus, lui, ne serait jamais réessayé par Socket.IO. Une erreur oubliée est notée, sans arrêt.
- **Envois en attente** : une réponse 502 à 504 (API qui redémarre derrière Funnel) ou 429 comptait comme un refus, et le message, l'ordre ou
  le marqueur était perdu. Il reste en file (`isTransient`) et repart toutes les 10 s, sans attendre une reconnexion. Un 500 reste un
  refus : sinon un seul envoi fautif bloquerait toute la file.
- **Relais Meshtastic** : un relais qui échoue ne bloque plus la même trame reversée par un autre équipier.
- **Positions** : l'écran les applique ensemble, une fois par seconde, au lieu d'une par une. Mesuré avec trois équipiers : deux fois moins de
  calcul, et la charge ne grandit plus avec la taille de l'équipe. Une position peut s'afficher jusqu'à 1 s plus tard. Le serveur les
  envoie toujours une par une : les grouper aussi là-bas est lié à l'étude d'hébergement.
- **Chat** : les accusés de lecture ne sont lus que pour les messages renvoyés au joueur, plus pour toute la partie.
- **Mise en page** : contrôlée à huit tailles (téléphone debout et couché, tablette, ordinateur). Corrigés : saisie des messages coupée
  sur petit téléphone, tracé et mesure par-dessus les boutons, bouton d'impression sur les réglages, onglets du Direct cachés sous le menu,
  « Intégrations » plus large que l'écran, poignée de l'ORBAT seule sur sa ligne, liste d'arbitrage à l'étroit sur ordinateur.
- Espaces insécables posées au chargement de `fr.json` (`unbreakable`) : les textes s'écrivent avec des espaces simples.

## D131 — Démos par rôle

- Demande du propriétaire : ajouter l'ORBAT aux démos (D110), et des visites selon le rôle (ORBAT et ordres du commandant, formations du chef de
  groupe, et ce qui manquait).
- Une rubrique par rôle (soldat, chef de groupe, commandant et capitaine, Marshall), chacune avec plusieurs visites courtes sur un seul sujet, plutôt
  qu'une longue visite par rôle.
- Ajoutés : ORBAT (lire, construire côté orga, son groupe, son équipe), formations et secteurs, mission menée par le chef, mission préparée par
  l'orga, ordres de l'orga, outils de la carte, capture d'un drapeau, « Mes parties » et replay du joueur, sandbox et impression.
- Pas de visite pour ce qui demande un matériel ou une autre app : Meshtastic, drones, mortier, BSE Médical. Le manuel les décrit.

## D132 — Marqueurs par catégories, grille au choix, deux symboles redessinés

- Demande du propriétaire. « Trou de combat » et « Barrage routier » étaient en traits de 1 px dans une image de 800 px, donc invisibles à la
  taille d'un marqueur. Mêmes formes et mêmes noms de fichier, en trait épais cerné de noir, aux couleurs de FOB et du poste avancé. Les
  marqueurs déjà posés prennent le nouveau dessin. Les originaux restent dans l'historique git.
- « Marqueurs » déploie les six catégories dans la roue (comme Traits et Zones, D117) ; en toucher une ouvre la liste sur cet onglet. Réglage
  « Choix d'un marqueur » : « Liste directe » rend l'ancien menu.
- Réglage « Grille » : MGRS ou degrés décimaux. En degrés, le pas (1, 2 ou 5) suit le zoom ; en MGRS il reste à 1 km puis 10 km.
- Réglages de l'appareil, comme les unités (D74). La carte imprimée garde son propre choix de coordonnées (D127).

## D133 — Changer l'icône d'un marqueur

- Demande du propriétaire : « Modifier » (et la fenêtre de pose) propose « Changer l'icône », pour tout marqueur, y compris l'ennemi posé d'un
  geste. Le reste (faction, étiquette, commentaire, partage) est gardé. Mêmes droits que les autres modifications.

## D134 — Téléphone couché : bandeau d'état en haut

- Demande du propriétaire : à la place de l'encadré (nom, coordonnées, connexion), une ligne de 28 px sur toute la largeur. Batterie, azimut
  avec point cardinal, coordonnées au format choisi, réseau (Wi-Fi / Mobile), module Meshtastic s'il est relié, GPS, serveur, heure. Portrait,
  tablette et ordinateur gardent l'encadré.
- Voyants : vert, ambre (en cours), rouge. Les toucher écrit l'état en toutes lettres (précision du GPS, envois en attente).
- Azimut = boussole du téléphone (`platform/compass.ts`), écoutée seulement téléphone couché, quatre fois par seconde au plus (une en
  économie), jamais envoyée. Nord magnétique. Sans boussole : direction de marche du GPS, sinon « — ». Safari demande l'accord : toucher l'azimut.
- L'iPhone ne donne pas le type de réseau, ni Safari et Firefox la batterie : la case manque plutôt que d'afficher une valeur fausse.

## D135 — Bandeau d'état : icônes reprises, contenu au choix

- Demande du propriétaire. Satellite et prise viennent de Material Icons (Google, licence Apache 2.0), pleines : les tracés fins se brouillaient
  à 18 px. L'icône satellite change aussi pour le perk.
- Meshtastic : logo « M-PWRD », que le projet Meshtastic destine aux apps compatibles, sans accord à demander
  (https://meshtastic.org/docs/legal/licensing-and-trademark/). Le logo officiel exigerait un accord. Affiché entier, avec ses couleurs (seule
  exception à D61, comme logo d'un tiers) ; mention de la marque dans la fenêtre Meshtastic. Le menu ☰ garde l'icône au trait.
- Réglages, carte et accueil : cases à cocher du bandeau, propres à l'appareil. On garde la liste des cases retirées, pour qu'une case ajoutée
  plus tard s'affiche. Azimut décoché : la boussole n'est plus écoutée. Tout décoché : plus de bandeau.

## D136 — Bandeau d'état : transparence et vrai type de réseau

- Demande du propriétaire : bandeau à 50 % comme les autres fenêtres (D113), et le réseau tel que le téléphone l'affiche (EDGE, 4G, 5G…)
  à la place de « Mobile ».
- Aucun navigateur ne le donne : Chrome dit « 4g » au mieux, même en 5G. Module propre aux apps, `MobileNetwork` (Java et Swift, dans le projet
  de l'app), relu toutes les 5 s bandeau affiché. Aucune permission nouvelle ; rien n'est envoyé.
- Android : `NetworkInfo` (déprécié), car l'appel récent exige la permission « Téléphone ». La 5G posée sur une antenne 4G est lue à partir
  d'Android 12 ; avant, elle s'affiche « 4G ».
- Version native 5 (1.4). `minNative` reste à 3 : une app plus ancienne, comme le site, garde « Mobile » (rien sur iPhone).

## D137 — Réglages en menus déroulants

- Demande du propriétaire, pour la place et la lisibilité : une ligne par thème (unités, carte et marqueurs, bandeau, écran et batterie, langue et
  serveur), un seul ouvert à la fois. Mêmes menus dans la fenêtre de la carte et la page Réglages (`SettingsGroups`) ; la langue et les règles
  de confidentialité restent visibles sur la page.

- Démos de l'accueil mises à jour : visite « Téléphone couché et réglages » (bandeau, pastilles, menus), toutes les captures refaites.

## D138 — Vidéo du drone en plein écran

- Demande du propriétaire : dans la moitié de l'écran, la vidéo est petite. Un bouton à côté du son la passe en plein écran, un second appui rend la carte.
- Plein écran de l'app (CSS), pas du navigateur : l'iPhone ne l'admet que dans son propre lecteur, qui cacherait les alertes. Ordres, alertes de
  zone, notes du Marshall et « hors zone » restent affichés par-dessus.
- Les boutons de la vidéo se décalent de l'encoche.

## D139 — iPhone couché : boutons contre le bord libre

- Demande du propriétaire : la colonne de droite laissait une soixantaine de pixels vides. L'iPhone annonce la même marge des deux côtés, encoche
  ou non. Côté sans encoche, les boutons vont à 12 px du bord ; côté encoche, ils s'en rapprochent de 10 px sans passer dessous.
- Le bandeau du haut garde ses marges : ses extrémités seraient coupées par les coins arrondis de l'écran.

## D140 — Fenêtres plus larges sur ordinateur

- Demande du propriétaire : à la souris, la colonne de droite (messages, ORBAT, réglages…) s'étend davantage vers la gauche, 42 % de l'écran et
  680 px au plus au lieu de 440. La carte et ses boutons se décalent d'autant. Tablettes et vue live de la console inchangées.

## D141 — Mot de passe oublié

- Demande du propriétaire. Console → « Mot de passe oublié ? » : un lien par e-mail, valable une heure et une seule fois, fait choisir un nouveau
  mot de passe ; tous les appareils du compte sont alors déconnectés.
- Le lien est un jeton signé qui contient l'empreinte du mot de passe actuel : le changer l'annule. Pas de table à purger. Il est placé après
  un `#`, donc absent des journaux du serveur et du site.
- La réponse est la même que l'adresse existe ou non ; un e-mail par compte toutes les deux minutes au plus.
- Envoi par SMTP (`nodemailer`), au compte d'envoi choisi par le propriétaire (`SMTP_URL`, docs/DEPLOY.md). Sans lui, la page dit que l'envoi
  n'est pas réglé sur ce serveur.

## D142 — Arrêt de jeu

- Demande du propriétaire. Console → Direct → « Arrêt de jeu » : la partie passe en pause et le message de l'orga couvre l'écran de tous les
  joueurs des deux équipes, sans équipe et Marshalls compris, avec bips et vibration répétés jusqu'à « Bien reçu ». L'orga voit qui a reçu.
- C'est un ordre d'un genre à part (`orders.kind = 'stop'`, sans équipe) : accusés, file hors ligne et notification sont ceux des ordres. Une
  app pas encore à jour l'affiche comme un ordre ordinaire.
- « Reprendre le jeu », ou tout changement de statut hors pause, retire l'alerte de qui n'a pas accusé : elle ne vaut plus.
- L'alerte passe par la liaison temps réel : un téléphone sans réseau ne la reçoit qu'à son retour (app fermée : D144). Le signal
  sonore du terrain reste indispensable.

## D143 — Ligne de front collée à une zone, terrain rempli

- Demande du propriétaire, pour la Ruée et les drapeaux. « Limites de la ligne de front » : « Libre » (comme avant) ou une zone de la partie. Dans
  une zone, la ligne s'arrête aux bords et chaque équipe remplit sa part de sa couleur, d'opacité réglable de 0 à 80 % (0 = ligne seule).
- Zones proposées : celles que toutes les équipes voient, hors ligne et quadrillage ; sinon le tracé trahirait une zone cachée. Zone effacée : la
  ligne redevient libre.
- Une seule équipe tient des drapeaux : toute la zone est à elle. Calculé sur l'appareil, replay compris ; rien de plus n'est envoyé.
- Le remplissage passe sous les zones, les noms et les dessins. Mode drapeaux coupé : sa ligne de front ne s'affiche plus.

## D144 — Notifications app fermée

- Demande du propriétaire. Messages, ordres, arrêt de jeu (et reprise), alertes de zone : prévenus même si l'app ou la page est fermée. Il faut
  avoir accepté les notifications, et du réseau. Joueurs seulement ; l'orga garde sa console ouverte.
- Trois chemins : Web Push pour le site (rien à régler, clés tirées de `INVITE_SECRET`), Firebase pour Android (seul moyen), et directement Apple
  pour l'iPhone, sans module Firebase dans l'app. Clés dans le `.env` du serveur ; absentes, ce chemin est coupé et le reste marche.
- Même cloisonnement que le temps réel : `playerRooms` donne les rooms d'un joueur absent, comme celles de sa liaison. Auteurs bloqués exclus :
  leur liste est donc envoyée au serveur.
- Pas de doublon : app en liaison, elle affiche elle-même. Une page de navigateur cachée le dit (`away`), car elle s'endort. L'arrêt de jeu part
  à toutes les apps, même en liaison : mieux vaut deux alertes qu'aucune.
- Le texte passe par Google (Android) et Apple (iPhone), chiffré pour le site seulement : dit dans les règles de confidentialité. 200 caractères au
  plus ; abandonné après 10 minutes.
- Android : sans `google-services.json`, le module n'est pas embarqué (il ferait planter l'app). Version native 6 (1.5).

## D145 — Commandant IA

- Demande du propriétaire. Un ou deux commandants joués par une IA, un par équipe. Programme à part (`commander/`), sur le PC de l'orga :
  gratuit et sans quota (Ollama), aucun port ouvert, serveur et app inchangés. Mode d'emploi : docs/COMMANDER.md.
- Le bot est un joueur de grade Commandant, invité comme un autre. Pas de clé API : elle voit les deux camps, ce serait tricher. Le serveur
  filtre donc lui-même ce que l'IA sait. Contrepartie : il ne lit pas le canal des unités.
- Un seul programme pour les deux camps, qui ne partagent que le modèle et l'analyse du terrain. Un test vérifie qu'aucun mot de l'un n'arrive
  chez l'autre.
- L'IA choisit, le code contrôle : huit actions existent, sans coordonnées, chacune vérifiée (limites, zones interdites, eau, pente,
  bâtiments). Un refus est écrit au journal, jamais corrigé en silence. Départ en Validation : ordres et marqueurs attendent l'orga.
- Bâtiments interdits tant que l'orga ne les a pas ouverts : la carte ne dit ni s'ils sont privés, ni s'ils sont dangereux. Ces choix restent
  sur son PC.
- Urgence réelle : le code répond et prévient l'orga, l'IA n'est jamais appelée. Dans le doute, c'est réel.
- Styles : dits seulement en tête du texte, ils donnaient les mêmes ordres. Le code met donc en premier les positions du style et rappelle sa
  manœuvre, part des unités comprise, à côté de chaque demande.
- Discord facultatif, un salon privé par camp : n'y partent que les textes de l'IA, et seul un rôle choisi y donne des directives. Dit dans les
  règles de confidentialité.
- Écarté pour cette version : corriger le terrain à la main, ouvrir la web app depuis un autre appareil, voix, images, hébergement sur la VM.

## D146 — Commandant IA : procédures militaires

- Demande du propriétaire : s'appuyer sur de vraies procédures. Dix fiches résumées de manuels publics (sources dans docs/COMMANDER.md), adaptées
  à l'airsoft, sans armement ni explosifs. Aucun texte recopié : seulement les principes, avec la page d'origine.
- Le code choisit une ou deux fiches selon la demande. Tout donner, ou en ajouter une hors sujet, affaiblit la bonne (essayé).
- Comparé avec et sans fiches, sur les mêmes appels au vrai modèle : net pour « pris à partie » et « attaquer » (fixer de face, passer par le
  flanc), plus faible pour l'embuscade, presque nul pour tenir et reconnaître, que l'IA faisait déjà bien.
- Une simple question (« Que fait Alpha ? ») ne reçoit ni manœuvre ni fiche : l'IA donnait des ordres au lieu de répondre.

## D147 — Commandant IA : méthode du chef

- Suite de D146, au niveau du poste de commandement : cinq fiches (effet principal, deux plans, prévoir l'ennemi, ordre clair, suivi de la
  situation), tirées du RFT 3.2.1 (p. 39 à 44) et du Ranger Handbook. Elles accompagnent aussi une simple question, sans la manœuvre.
- Un principe abstrait ne change rien aux réponses de gemma4:26b ; une forme de réponse concrète (« Mon plan : … Le risque : … ») si (essayé
  sur les mêmes appels, avec et sans).
- Un contact d'un joueur est « signalé », jamais « supposé » : un joueur sur place a raison.
- Le modèle écrit parfois le lieu `"null"` en texte : lu comme « sans lieu ». Un ordre de mouvement sans lieu reste refusé.
- Ajoutées ensuite d'après FT-05, MCDP 6 et CALL 95-7 : « décider dans l'urgence » et « passer la relève ». Essayée puis retirée : « traiter
  une information » (un contact signalé ne doit déranger qu'une unité), sans effet sur gemma4:26b en deux versions.

## D148 — Tests du serveur : un tour de boucle attend la vraie boucle

- `tick()` ne fait rien si un tour est déjà en cours. La vraie boucle (1 s) tournant aussi pendant les tests, un tour demandé était parfois
  ignoré, et le test échouait au hasard (CI du 25/12/2026, missions). Les tests passent par `runTick`, qui attend la fin du tour en cours.
- Seuls les tests changent, pas le serveur. Vérifié avec une boucle de 5 ms : l'ancien test échoue 2 fois sur 3, le nouveau jamais sur 3.

## D149 — Commandant IA : types d'unités, rôles et effectifs

- Demande du propriétaire. `forces.ts` lit l'ORBAT en direct : niveau, icône, spécialistes, effectif en jeu. L'emploi de chaque unité est placé
  à côté de la demande et passe avant la manœuvre du style. Sans lui, gemma4:26b envoyait l'équipe medic à l'assaut (2 fois sur 2) ; avec, jamais
  (essayé sur les mêmes appels).
- Le style engage une part des unités : on compte les équipes de feu, sans leur groupe en plus, sans le soutien ni les unités vides.
- Le total des hommes est compté par le code : le modèle additionne mal.
- L'IA désigne une unité par son nom : elle confondait la référence U1 (Alpha) et l'unité « Alpha 1 ». Un ordre qui nomme une autre unité que
  celle visée est refusé, avec sa raison.

## D150 — Commandant IA : commander à deux avec un humain

- Demande du propriétaire. `sharing.ts` lit le partage dans l'ORBAT : une unité est au commandant (niveau 2) placé dans elle ou dans l'unité la plus
  proche au-dessus. L'IA avec une branche n'ordonne qu'à celle-ci. Sans ORBAT séparé, les unités sont communes. Contrôlé par `planAction`, et de nouveau
  au clic de l'orga ; un message d'équipe qui commande une unité de l'autre est refusé aussi.
- Un ordre de l'autre commandant tient 20 min (choix, à régler à l'usage), sauf s'il rend l'unité ou si l'orga la nomme dans une consigne.
- **Limite du serveur, laissée telle quelle** : depuis D123, un ordre n'est visible que de l'émetteur, des destinataires et de l'orga. L'IA ne voit donc
  pas les ordres de l'autre commandant, sauf écrits dans le chat, et lui ne voit pas ceux de l'IA. D'où : ordres sur une unité commune toujours
  soumis au clic de l'orga, et annonce de ceux de l'IA dans « commandement ». Montrer les ordres d'une équipe à ses commandants demanderait un
  changement de `server/`, à décider par le propriétaire ; `sharing.ts` en tiendrait compte sans changement.

## D151 — Commandant IA : fatigue théorique et relève

- Demande du propriétaire. `fatigue.ts` compte des kilomètres-effort (100 m de montée = 1 km), course ×2, mitrailleur ×1,3, repos en moins. Seuils
  (12 km-effort = 100 %, relève dès 60 %, 25 points d'écart) choisis, pas mesurés sur de vrais joueurs.
- Le code choisit qui relève qui, le modèle rédige l'ordre. Une unité qui passe le seuil est signalée une fois. Seuls l'heure et le total vont sur le
  disque, jamais une position.

## D152 — Ligne de front des drapeaux : milieu neutre, deux fronts

- Demande du propriétaire. Les drapeaux neutres comptent maintenant comme un camp sans couleur (avant, ils étaient ignorés, D91) : chaque équipe a
  son front face à eux, d'un trait à sa seule couleur. Là où deux équipes se touchent, il ne reste qu'une ligne, trait de l'une et tirets de l'autre.
- La jonction se fait donc portion par portion, pas d'un coup. Un drapeau neutre oublié derrière les lignes garde sa poche sans couleur : il reste à prendre.
- Avec ou sans zone, même calcul (`zoneFront` ; sans zone, un carré autour des drapeaux dont le bord n'est pas tracé). À trois équipes et plus, chaque
  frontière porte les couleurs des deux voisins. Une seule équipe et des neutres : son front s'affiche aussi. Ruée inchangée. Replay compris, même
  pour les parties déjà jouées ; rien de plus n'est envoyé.

## D153 — Commandant IA : le lieu demandé et ses homonymes

- « Prenez le hameau » : gemma4:26b prenait l'objectif « Hameau » de l'orga pour le vrai hameau « Malaval », 530 m plus loin. Le contrôle du lieu
  refusait alors l'ordre d'assaut, à raison : l'assouplir l'aurait envoyé au mauvais endroit. Il n'a donc pas changé.
- Le code dit maintenant au modèle quel est le lieu demandé, où il est et quel P donner. Un ordre vers un lieu qui en porte seulement le mot est
  refusé (`terrain.twins`) : prévenu par le texte seul, le modèle y allait encore. Un lieu demandé par son vrai nom n'est pas concerné.
- Un ordre refusé parmi d'autres acceptés est redemandé une fois, avec la raison : avant, la manœuvre partait sans lui.
- Essai sur partie simulée : assaut donné à 37 m de l'objectif 7 fois sur 7, sans refus.

## D154 — Commandant IA : signalements des joueurs

- Demande du propriétaire. « Je vois une lumière à 300 m, azimut 276 » restait sans réponse si l'IA n'était pas appelée ; appelée, elle concluait
  à l'ennemi et déplaçait toute l'équipe, sans situer la lumière.
- `reports.ts` reconnaît le signalement (liste de mots, sans IA) et calcule le point depuis la position du joueur, si elle a moins de 3 min. Le
  modèle ne calcule rien. Une précision (« 200 m ») dans les 3 min complète le signalement du même joueur.
- Un indice donne un marqueur « inconnu », une réponse et **un seul ordre** : la reco, sinon l'unité la plus proche, jamais une unité fatiguée. Le
  code refuse le reste. « Contact » ou « ennemi » garde la manœuvre normale, avec le point exact en plus. En Validation, marqueur et ordre attendent
  le clic. Le marqueur part comme un contact non confirmé, avec le même délai.
- Limites : l'azimut est pris par rapport au nord de la carte ; une tournure hors de la liste n'est pas reconnue.

## D155 — Commandant IA : attendre le compte rendu, parler moins robotique

- Demande du propriétaire. `missions.ts` suit chaque unité envoyée observer ou vérifier : question à l'arrivée (60 m du poste, ou 120 m de ce
  qu'il faut regarder), relance après 2 min de silence, « où en êtes-vous ? » après 6 min sans arriver, 3 messages au plus, oubli après 20 min
  ou au premier ordre plus récent. Délais choisis, à régler à l'usage. En Validation, l'attente ne commence qu'au clic.
- Le code tient l'attente et trie les réponses (accusé, « attendez », question, compte rendu) ; le modèle parle. S'il se tait, une phrase fixe part.
  Un compte rendu ne déplace que l'unité qui l'a fait, sauf si elle annonce un contact. L'attente est en mémoire : un redémarrage l'oublie.
- Ton : consigne de parler comme un chef humain, et ses trois derniers messages montrés pour qu'il change de tournure.
- « C'est où ? » : distance et azimut sont calculés depuis celui qui demande ; le modèle donnait le poste d'observation à la place.

## D156 — Commandant IA : mémoire de l'événement

- Demande du propriétaire. L'IA ne relisait que les 15 derniers messages et 12 notes qu'elle pensait ou non à prendre. `chronicle.ts` tient un
  journal par camp : le **code** note les faits datés (400 au plus) et une photographie de l'équipe tous les quarts d'heure ; l'IA ne fait que
  les résumer. Un résumé raté ou refusé (vide, trop long, heure absente des faits) ne perd rien : les faits restent.
- Résumé en priorité négative : il passe après les réponses des deux camps, mais n'attend pas un moment libre, qui ne vient pas en plein combat.
- À chaque décision, l'IA relit le résumé, les 20 derniers faits et 6 anciens au plus qui partagent un mot avec la demande.
- Gardé dans `commander/data` (exclu de git), effacé avec la session ou l'équipe. Il contient des lieux et des extraits de messages du seul camp,
  jamais un message d'urgence réelle ; le test d'étanchéité le couvre.
- Une question sur le passé (« fais le bilan », « quelqu'un a vérifié ? ») n'obtient pas d'ordre, et un événement simultané attend le tour suivant.

## D157 — Commandant IA : situations graves, tir et identification

- Dix comptes rendus types du propriétaire, joués avec la vraie IA : 7 sur 10 ignorés sans son indicatif, et le tir autorisé 5 fois sur 5 sur
  des silhouettes non identifiées, alors qu'un groupe ami était à côté.
- `cases.ts` reconnaît par des mots, sans IA : demande de tir, civils, touché sous le feu, équipe coincée, piège, drone, équipe perdue,
  munitions, brouillage, ennemi en approche. Le code donne les faits (alliés proches, dernière position, délai) et les ordres indispensables ;
  s'ils manquent dans la réponse du modèle, ou si l'IA est en panne, le code les donne lui-même.
- **Feu vert** : refusé par le code dans tout message ou ordre tant qu'un joueur de l'unité qui demande n'a pas dit que ce sont des ennemis
  identifiés, ou que les civils sont partis. Le doute tient 10 min. L'orga peut l'autoriser par une consigne. Riposter reste toujours permis.
- Piège : marqué à la position de celui qui le voit ; un ordre qui y mène, ou y passe en ligne droite, est refusé tant que le signalement dure
  (durée des contacts). Drone, brouillage : l'unité ne part pas ailleurs. Équipe perdue : aucun ordre ne lui est donné, une autre va voir.
- Une négation n'écarte plus que son morceau de phrase : « pick-up à 200 m, ils ne nous ont pas vus » est un signalement.
- « Blessé » et « hémorragie » restent traités en urgence réelle : choix antérieur, inchangé.
- Limites : une tournure hors des listes n'est pas reconnue ; un tir autorisé dans une tournure inconnue ne serait pas bloqué.

## D158 — Commandant IA : officier, zones et axes d'attaque

- Dix nouveaux comptes rendus types : 6 appels sur 13 par « QG » ou « Commandement » ignorés, un prisonnier laissé seul 5 fois sur 5, un chef hors
  combat pris pour une équipe perdue, un véhicule suspect inventé à partir d'une clairière inondée.
- Le nom du poste (QG, commandement, commandant, PC, TOC) appelle l'IA seulement quand on s'adresse à lui : « on est au QG » ne l'appelle pas.
- Nouvelles situations dans `cases.ts` : tireur isolé, prisonnier, intrusion radio, panne, chef hors combat, carte fausse, fatigue, documents trouvés.
  Le code trace lui-même ce qui presse, avant l'appel à l'IA : zone battue par le tireur, zone de danger de 100 m autour d'un piège, axe ennemi,
  véhicule immobilisé, lieu impraticable et nouveau lieu. Un ordre qui mène dans la zone battue est refusé.
- L'IA dessine aussi des zones (`polygon`, 3 à 8 lieux, sommets remis en ordre par le code). Un ordre d'attaque avec un lieu trace son axe, une fois.
  Ce sont des dessins d'équipe, pas des zones de l'orga : `server/` et `web/` inchangés. Ils sont retirés après 30 min.
- « Sonné », « incohérent », « désorienté » rejoignent les mots d'urgence réelle : dans le doute, c'est réel.
- Limites : une situation hors des listes n'est pas entendue sans appeler l'IA ; le modèle reste parfois maladroit dans ses manœuvres.

## D159 — Commandant IA : tri de tous les messages, doctrine et dangers réels

- Cent situations du propriétaire, jouées avec la vraie IA : elle se taisait hors de ses mots clés, laissait passer lunettes retirées, promeneur, feu
  et orage, et déplaçait des unités sans raison.
- **Tri** (`triage.ts`) : chaque message d'équipe est classé par un premier appel court (environ 0,5 à 1 s), à température 0 : danger réel,
  situation de `cases.ts`, fiche, ou rien. Si l'IA est en panne, les mots clés reprennent la main. La demande de tir ne passe pas par le tri.
- **Fiches** (`doctrine.ts`) : une par situation, avec la conduite à tenir, les faits calculés, l'ordre indispensable, ce qui est interdit, et une réponse
  de secours. Une fiche dit aussi si des ordres sont permis : la plupart n'en appellent aucun.
- **Dangers réels** (`emergency.ts`) : texte fixe, orga prévenu, endroit marqué sans clic, même en Validation. Lunettes, passant, feu et orage arrêtent
  l'IA jusqu'à « C'est traité ».
- « Blessé » et « saigne » ne sont plus une urgence quand le message parle de carte médicale, bandage de jeu, bleedout ou chrono de saignement. Les autres
  mots d'urgence gardent la priorité. Remplace sur ce point D157.
- Ce n'est pas un réentraînement du modèle : 100 exemples n'y suffiraient pas, et ses poids sont inchangés. Le savoir est dans le code et les fiches.
- La file de l'IA garantit un tour aux travaux de fond : le tri, plus fréquent, empêchait la mémoire d'être résumée sous forte charge.
- Essais, joueurs simulés, réponses jugées par l'auteur du code : 97 réactions correctes sur 100 au dernier passage complet, les 3 autres corrigées puis rejouées
  seules. Sur 56 phrases nouvelles, 54 bien classées par le tri du premier coup.
- Limites : un appel de plus par message ; pendant une alerte, seuls les mots des listes sont vus ; le tri peut se tromper ; les dangers réels sont
  marqués à la position du joueur qui écrit, pas du danger.

## D160 — Commandant IA : mille situations, réponses resserrées

- Le fichier du propriétaire contient 1 000 messages, mais 50 situations types et 845 textes différents : lieux, indicatifs et chiffres changent. Tous sont passés
  par le tri ; 275 ont été joués en entier, par échantillons couvrant les 50 types.
- La correction de la réponse du tri est une fonction pure et testée (`settled`, `triage.ts`), sortie de `officer.ts`.
- **Double crise** : un ennemi en marche vers un point que personne ne tient passe avant une équipe coincée. Le défenseur du point n'est plus envoyé ailleurs.
- **Joueur perdu** : réponse donnée par le code. Le modèle annonçait des secours que personne n'envoyait.
- **Lieu nommé** : si le lieu est sur la carte, l'ennemi vu ou la position dite à la voix y est marqué. Sinon rien, jamais sur celui qui parle.
- **Chemin impraticable** : barré pour toute l'équipe, avec un détour. **Équipe sans nouvelles** : sa dernière position connue est marquée.
- **Tireur en lisière** : « depuis la lisière nord-est, 70 mètres » donne une direction, la zone battue est tracée. Le mot « mètres » passait pour une demande
  de dessin (« mets une zone »).
- **Micro ouvert** : rappelé à tous. Remplace le silence choisi en D159.
- Essais, joueurs simulés : les 1 000 messages sont classés dans la famille attendue. 24 phrases nouvelles sur 24 bien classées du premier coup, et les
  156 des lots précédents le restent.
- Limites : la forme des messages est répétitive, ce lot prouve la régularité plus que la variété. Les réponses sont jugées par l'auteur du code.

## D161 — Commandant IA : météo et lumière

- **Open-Meteo**, et non un service à clé obligatoire : gratuit sans clé pour un usage non commercial, vent, visibilité et prévisions compris. Une clé
  d'abonnement se met dans `WEATHER_API_KEY` (`commander/.env`) ; elle n'entre dans aucun message d'erreur ni dans la web app.
- Ce qui sort du PC : le centre de la zone, arrondi au centième de degré (environ 1 km). Un relevé pour les deux camps : la météo est neutre.
- Soleil et lune sont calculés sur place (`sky.ts`), sans dépendance : la nuit est connue même sans réseau. « Nuit sombre » : soleil sous −6°, et lune
  couchée, trop fine ou cachée par les nuages.
- Les annonces (nuit, orage, vent, brouillard, pluie, neige, chaud, froid) sont écrites par le code, une fois toutes les 3 h : elles partent même si l'IA
  est en panne, et sans clic, car ce ne sont pas des décisions de jeu.
- L'orage prévu prévient l'orga sans arrêter la partie. Le tonnerre entendu par un joueur reste un danger réel qui l'arrête (D159).
- Le matériel de nuit annoncé est retenu par unité et par camp, et effacé avec la partie. Le code refuse un assaut de nuit à une unité qui a dit n'avoir rien.
- Corrigé au passage : notre propre drone n'est plus pris pour un drone ennemi, « on a des lampes » n'est plus une lumière suspecte.
- Limites : essayé avec de vrais relevés pour une nuit claire ; nuit sombre, brouillard, orage, canicule et soleil bas ont été simulés. Pas de réglage pour
  une partie en intérieur : la question sur le matériel de nuit y est posée une fois pour rien.

## D162 — Commandant IA : un chef offensif décide

Essai réel à deux : le commandant ne marquait pas l'ennemi et retenait le tir même après identification.

- « Possible opfor », « ce sont des ennemis » ou « ils portent des répliques », sans distance ni direction, reprennent le point déjà signalé, en marqueur ennemi.
- « Ce sont des ennemis, on engage ? » identifie avant de demander ; « …, non ? » ne dit rien de sûr.
- Chef offensif (style offensif ou audace d'au moins 7) : sur un ennemi identifié, sans allié à moins de 100 m, ni civil ni doute en cours, le code donne le feu vert.
  Il ne le répète pas en entier : une seconde demande reçoit « le feu vert tient ».
- Un tracé demandé sans appeler le commandant lui est quand même adressé.
- Les noms d'armes réelles repris d'un joueur sont remplacés par « répliques » avant envoi.

Même essai, ensuite :

- Un objet allié tout près empêchait de marquer un signalement : seuls les marqueurs non alliés comptent comme doublon.
- « Menace éliminée » ou « supprime la flèche » : le code retire les marques du commandant (jamais celles des joueurs), sans appeler l'IA.
- Le marqueur d'un signalement prend le symbole APP-6 de ce que le joueur décrit (personnel, véhicule avec ou sans personnel, blindé, mortier, antichar,
  tireur isolé), « inconnu » tant que personne n'a dit que c'est un ennemi ; une précision remplace le symbole posé avant.
- Le commandant dispose de tous les symboles de MapLink (fichiers fournis, symboles OTAN, tâches tactiques).
- Emprise trop grande pour l'analyse : le terrain est analysé dans un carré de 4 km autour des joueurs.
- « Trace-nous un itinéraire » : le code calcule le passage le plus couvert et le moins vu, le trace et donne longueur et part à couvert ; vers un ennemi,
  il s'arrête à 60 m.
- « Deux personnes à 150 m, azimut 180 » ou « un pickup » sont des signalements, donc marqués.
- L'unité du commandant IA, quand il y est seul, n'est personne : absente du résumé, et les phrases qui lui parlent ne partent pas.
- La section de commandement (unité du commandant IA sans joueur en direct) n'est pas une équipe : ses hommes se comptent dans ses équipes.
- Le marqueur dit combien ils sont ; « l'autre est parti à 100 m, azimut 85 de leur position » marque l'homme parti depuis le point connu.
- « Préparez une embuscade avec point de repli » : le code choisit les deux sur le terrain, les marque et donne distance et azimut depuis le joueur.
- « Confirmé comme ennemi » ou « passez les marqueurs en hostiles » change la marque et lève un doute « possiblement civil » du même joueur.
- « Il est parti » retire sa marque ; « mission accomplie » retire aussi l'embuscade, le point de repli et l'itinéraire.
- Chef offensif, initiative : sur un ennemi armé et situé, il prépare sans qu'on le demande l'embuscade et le point de repli, puis attend « en position ».
- Fiche de contact : à chaque message, l'IA dit dans des cases fixes qui, combien, où, armé, ennemi ou parti ; le code refuse un chiffre ou un « ennemi » absent du message, puis marque. Les listes de mots restent le secours.
- La liste des contacts en cours est donnée à l'IA : elle ne les re-marque pas.
- Tour d'initiative : réglable, 0 par défaut. En Autonome, un chef offensif reprend la situation et donne au plus un ordre à la fois.
- 20 envois par minute au lieu de 12, retraits non comptés : remplacer des marqueurs faisait taire le commandant.

## D163 — Disposition « bandeaux haut et bas », alerte à l'orga

Demande et modèle du propriétaire ; réponses : le triangle rouge prévient l'orga, les messages s'affichent en bulles par le bouton,
l'économie montre le solde et les prix.

- Réglage de l'appareil `mapLayout` : `side` (par défaut) ou `bars`. Les bandeaux valent pour le téléphone couché, la tablette et l'ordinateur ;
  téléphone debout ou vidéo de drone ouverte : boutons à droite.
- `.map-pane` se réduit à l'espace entre les bandeaux, seule la carte passe dessous : fenêtres et alertes n'ont rien à décaler.
- Azimut : boussole, sinon direction de marche, sinon haut de la carte. Échelle : trait fixe, distance variable, au centre de la carte.
  Bandeaux de 36 px, échelle à cheval sur le bord (demande du propriétaire) ; les boutons gardent 44 px de haut au toucher.
- Objectif : phase en cours de la dernière mission ouverte, sinon dernier ordre reçu (jamais un arrêt de jeu).
- Le nom ouvre le menu ☰ (absent du modèle, mais il faut pouvoir inviter et quitter). Boutons médical et Marshall ajoutés quand ils existent.
- Dans un sandbox, le bouton du bandeau est le même crayon doré que dans la colonne (demande du propriétaire).
- Alerte à l'orga : un message du canal orga qui commence par `[ALERTE]` (`isOrgaAlert`), donc ni table ni route nouvelle, et file hors ligne comprise.
  Elle passe malgré un brouilleur. La console la montre en rouge et bipe jusqu'à « Traité », retenu sur l'appareil seulement.

## D164 — Messages sur la carte au choix, alerte dans la colonne, couleurs la nuit

Demandes du propriétaire.

- Réglage `mapMessages` (les deux dispositions, activé par défaut ; pas avec une vidéo de drone, faute de place) : désactivé, le bouton des messages ouvre la fenêtre complète.
- « Alerter l'orga » (D163) existe aussi dans la colonne de boutons, en dernier ; mêmes conditions (`canAlert`).
- Mode nuit : dans les réglages, « Carte et marqueurs », plus sur l'écran de carte (demande du propriétaire).
- Mode nuit de l'écran joueur : le voile rouge sur toute la page effaçait les couleurs. Le fond de carte et les images superposées
  rougissent dans la carte (`map/nightLayer.ts`, sous les couches métier), les textes par les variables de couleur, et un voile sombre
  atténue le tout : unités, marqueurs, dessins, statuts et voyants restent reconnaissables. Plans clairs assombris de moitié, sinon un
  ennemi rouge s'y perd. Photos et vidéos rougissent ; le QR plein écran reste blanc, pour être scanné. Accueil et console : voile rouge complet, comme avant.
- Contrepartie : un peu de bleu et de vert dans l'écran, donc une vision nocturne un peu moins protégée qu'avec le rouge seul.
- « Où me mettre en observation ? » : le code choisit le poste sur le terrain et le marque ; à défaut, un point permis en retrait, en disant que la vue n'est pas garantie.
- Patrouille demandée ou ordonnée : jusqu'à quatre points de passage numérotés et leur circuit sur la carte, jamais à moins de 100 m d'un contact.
- Un ordre d'observation du commandant IA pose aussi son marqueur.

## D165 — Commandant IA : il réfléchit, lit toute la zone et tient un plan

Il répondait au dernier message sans suite dans les idées, et n'analysait que 450 m autour de trois lieux.

- Réflexion guidée avant chaque décision (situation, options, choix), dans le même appel. La réflexion libre de gemma4:26b prenait 50 à 65 s sans finir ; celle-ci donne une décision en 9 à 14 s.
- Secteurs : toute la zone permise en carrés de 150 à 400 m, avec le meilleur point de chacun et l'heure du dernier passage. Les douze plus proches de l'équipe sont donnés à l'IA.
- Plan de mission (réglage, coupé par défaut) : l'IA conçoit 1 à 4 étapes, le code donne les ordres, dessine points et axes, suit les arrivées et enchaîne. Autre plan si l'étape traîne, si un ennemi est signalé, si une unité est détournée ou vide, ou sur demande ; jamais plus d'un en 3 min sans demande.
- Les directions écrites par l'IA dans le plan sont ôtées : souvent fausses. Le code donne l'endroit exact.
- 30 envois par minute au lieu de 20 : une étape à trois unités en prend onze.

## D166 — Commandant IA : modes de jeu, perks et zone de combat

Il traitait un drapeau comme un simple lieu, et ne connaissait ni score, ni perks.

- Il lit, avec sa session de joueur, l'état des modes (drapeaux, Ruée, escorte, Battle Royale), les perks et les points. Aucun changement au serveur.
- Le code calcule ce qui est prenable, le score et ce qui peut être lancé ; l'IA choisit. La façon de prendre un drapeau (QR code, temps, grade) est ajoutée à l'ordre par le code.
- Une étape de prise attend la prise, pas l'arrivée. Objectif perdu : nouveau plan, et pas d'ordre à chaud qui le contredirait.
- Perks (réglage, actif par défaut) : un au plus par décision ou par étape, jamais deux fois le même au même endroit. Verrou, alarme et drone sur un contact frais partent du code : l'IA met 10 s à décider, un drapeau se perd avant. Jamais renvoyé après une erreur : il pourrait être payé deux fois.
- Zone de combat : une zone de MapLink choisie dans la web app borne tout envoi de joueurs, sauf vers une réapparition ou une zone neutre.
- Battle Royale : MapLink compte le bot parmi les joueurs. Il se déclare hors jeu quand tous ses hommes le sont, sinon son équipe ne serait jamais éliminée.
- Ordres reçus : accusés dans MapLink, « reçu » de vive voix garanti par le code, gardés deux heures dans chaque décision. La demande d'un joueur reste une demande : n'importe qui commanderait sinon l'équipe.

## D167 — Bouton perks dans le bandeau du bas, relief en couleur

Demandes du propriétaire.

- Bandeau du bas : « Perks » (étoile) si l'équipe a des perks de carte, « Économie » si la partie compte des points ; sinon ni l'un ni l'autre.
  Choisir un perk, puis toucher la carte : il part là, même sur un drapeau, un joueur ou un objet. Pas de confirmation, comme dans la roue. Mêmes contrôles qu'elle, et le serveur décide.
- Relief en couleur : réglage de l'appareil `colorRelief`, par-dessus n'importe quel fond, avec les mêmes tuiles d'altitude que la 3D (donc hors ligne de la même façon).
  Un fond de plus dans `BASEMAP_IDS` aurait demandé de mettre à jour le serveur, et retiré les chemins ou la photo.
- La palette s'étale entre le point bas et le point haut de la zone affichée (20 m au moins) : sur une échelle fixe, un terrain de jeu serait d'une seule couleur.
  Contrepartie : une couleur ne vaut pas toujours la même altitude ; la légende du menu de carte donne les deux extrêmes.
- Pas de rouge dans la palette : il reste aux ennemis. De nuit, tout rougit : on ne lit plus que clair et sombre.

## D168 — Plusieurs objets à la fois, à partir d'un marqueur

Choix du propriétaire parmi quatre propositions (lasso dans la roue, bouton permanent, liste à cocher).

- Roue d'un objet que l'on peut modifier → « Plusieurs », puis on touche les autres un par un ; retoucher un objet le retire. Joueurs, orga et sandbox.
- Marqueurs, dessins et photos, mais seulement ceux que l'on a le droit de modifier : le serveur refuserait les autres.
- Déplacer : on touche la nouvelle place du premier objet choisi, les autres gardent leur écart.
- Modifier : faction, couleur, partage. Rien n'est coché au départ, ce qu'on ne touche pas ne change pas ; ce qui n'a pas de sens pour un objet (faction d'un trait) est ignoré.
- Pas de route de groupe : une modification par objet dans la file habituelle, donc hors ligne, historique et droits inchangés.

## D169 — Toucher à côté d'une fenêtre la ferme

Demande du propriétaire.

- Écran joueur (partie, sandbox, carte libre) : une touche sur la carte ferme la fenêtre ou le menu de carte ouvert ; la croix et Échap restent. Glisser ou zoomer ne ferme rien.
- Toucher un objet, un joueur ou un drapeau ferme la fenêtre et ouvre ce qui est touché, comme avant.
- Exception : un texte écrit et pas encore envoyé garde la fenêtre ouverte, sinon un doigt à côté l'effacerait. Vaut aussi pour les formulaires d'objet, joueur et console.
- Mesure, cheminement et ligne de vue gardent leur fenêtre : toucher la carte y sert à poser des points. Les alertes à accuser ne se ferment pas ainsi.
- Fenêtre ouverte, les bandeaux d'état laissent passer le doigt jusqu'à la carte (sauf leurs boutons) : sur un téléphone debout, ils occupent presque tout ce qui reste visible.

## D170 — Annonces vocales

Demande du propriétaire. Trois réglages de l'appareil, éteints au départ (« Annonces vocales ») :

- Messages et ordres reçus : nom de l'auteur, texte, lieu si une position est jointe. Ni les miens, ni ceux d'un joueur bloqué.
- Marqueurs posés par les autres : symbole, faction, étiquette, zones nommées, case du quadrillage, distance et direction. Au-delà de trois d'affilée, seulement leur nombre.
- Marqueurs ennemis proches, de 50 m à 1 km, partie en cours : distance et direction. Redit seulement après être franchement sorti du rayon (20 % et 20 m de plus), à cause du flou du GPS.
- Rien d'inventé côté serveur : seulement ce que le joueur voit déjà. Un nom de zone caché n'est pas dit ; carte brouillée, aucun marqueur n'est annoncé.
- Si l'orga retire l'outil « suivi » (D95), ni distance ni direction, donc pas d'alerte de proximité : la voix redonnerait ce qu'elle a retiré.
- Rien de plus vieux qu'une minute : un retour de réseau ne récite pas tout l'arriéré. Rien dans un sandbox.
- Voix installées sur l'appareil seulement : Chrome en propose d'autres qui enverraient le texte à Google.
- L'app Android ne donne pas de voix aux pages web : module propre `Speech` (Java, versionCode 7, sans permission). `minNative` ne bouge pas : une app plus ancienne dit de se mettre à jour.
- iPhone : la voix de Safari, sans module. Écran éteint, elle se tait ; parler en arrière-plan demanderait un droit « audio » qu'Apple contrôle de près (2.5.4).

## D171 — Obus IEM, toxique et fumigène de BravoSierraMortar

Demande du propriétaire. Complète D79 ; BSM écrit le type d'obus et sa zone dans chaque tir (`fx`, `smoke`, `radius`, `dur`, `delay`, `tail`).

- Fumigène : ne touche plus personne. Avant, tout tir de BSM comptait comme un explosif.
- IEM : agit comme un brouilleur (§5.2) sur **tous** les joueurs de la zone, alliés compris. L'orga choisit ce qu'il coupe (carte, messages, perks brouillables) dans la liaison BSM.
- Toxique : le joueur est prévenu en entrant, puis passe « hors jeu » après le délai. Sortir à temps remet le compteur à zéro. Les deux camps sont concernés.
- Nuage poussé par le vent : BSM envoie le bout de la traînée (`tail`) ; la zone est à `radius` de la ligne impact–`tail`. MapLink ne connaît pas le vent.
- Taille, durée et délai se règlent dans BSM, pour que les deux cartes dessinent la même zone. Le serveur les borne : la base de BSM est ouverte à qui a le code.
- Zones actives seulement en jeu : une pause les suspend et remet les compteurs à zéro. « Effacer tous les tirs » dans BSM les arrête.
- La zone est montrée à tous dès l'impact, avec sa couleur (IEM bleu, toxique vert), sinon personne ne pourrait l'éviter.
- Position vieille de plus d'une minute : le joueur n'est pas compté (toxique). Compteurs en mémoire : un redémarrage du serveur les remet à zéro.

## D172 — Commandant IA : Qwen 3.8 conseillé, et trois réponses du code corrigées

Demande du propriétaire : un commandant plus juste, gratuit et local. Trois modèles comparés sur les mêmes messages et la même partie simulée.

- Réponses justes, relues à la main : `gemma4:26b-a4b-it-qat` 18 sur 42, `qwen3.8:27b-q4_K_M` 30 sur 42, `gemma4:31b-it-qat` 27 sur 39. Délai médian : 10, 41 et 38 s, un jeu tournant sur la même carte.
- Qwen 3.8 devient le modèle conseillé à partir de 22 Go. Gemma 31B écarté : il refuse des ordres normaux, et reste bloqué quand la carte est pleine.
- Les plans de mission n'ont pas départagé les modèles (quatre essais chacun).
- « Envoyez Charlie observer le Fort » : le code marquait un poste pour celui qui parle. Un ordre qui nomme une autre unité va maintenant à l'IA ; de même pour une patrouille.
- « Dites à tout le monde : silence radio » n'est plus pris pour l'annonce d'une unité qui se tait, à laquelle le code répond « Reçu ».
- Question dont le briefing parle (règle, code, mot de passe) : la réponse de l'IA n'est plus refusée faute de « demandez à l'orga » ou de « qui a un indice ? ».
- « Repliez Alpha sur la Base » adressé au commandant n'est plus pris pour une unité qui change le plan seule, à qui le code répondait « négatif ». « On se replie » l'est toujours.
- « Dites… » et « faites… » sont des ordres. Le commandant n'ajoute rien à un ordre reçu, sauf l'appui dont il a besoin.
- Ordre annoncé (« Bravo part au nord ») mais refusé par les contrôles : il est redemandé une fois ; refusé encore, le commandant dit qu'il n'est pas parti.
- Limites vues avec Qwen 3.8 : 32 à 48 s par réponse et 87 s par plan ; il peut se tromper de côté (« au nord » avec un lieu au sud) et un plan a ignoré une consigne du briefing.

## D173 — Commandant IA : effectif ennemi, perk demandé, attaque annoncée sans ordre

Mêmes messages rejoués, carte graphique libre : `qwen3.8:27b-q4_K_M` 32 réponses justes sur 42, `gemma4:26b-a4b-it-qat` 21. Délai médian de Qwen : 19 s par réponse, 42 s par plan (Gemma 26B : 5 s et 5 s). Les délais de D172 étaient gonflés par un jeu ouvert.

- « Combien d'ennemis tiennent le Fort ? » va à l'IA : le code répondait la distance de nos unités.
- « Lancez l'interception radio » (ou un autre perk) n'est plus pris pour une intrusion ennemie. Si le perk ne peut pas partir, le code en donne la raison à l'IA.
- Mouvement annoncé (« Bravo et Charlie attaquent ») sans aucun ordre envoyé : il est redemandé une fois. Une unité oubliée quand une autre a reçu son ordre n'est pas détectée.
- Ces trois messages, trois essais chacun après correction : 9 sur 9.
- Encore mal suivis : « silence radio » (une fois sur deux, des unités bougent aussi) et une consigne du briefing dans un plan.

## D174 — Commandant IA : un marqueur pour chaque ordre, même pour un joueur sans unité

Vu en jeu : un joueur rattaché à aucune unité demandait une zone à fouiller. L'ordre était refusé (« unité inconnue »), le tracé aussi, et le commandant annonçait « j'ai marqué la zone », puis faisait chercher une panne d'affichage.

- Un ordre peut nommer un joueur : il part à son unité ou, s'il n'en a pas, à l'équipe, avec son nom devant. Sa position sert aussi de repère de lieu.
- Chaque ordre qui envoie quelqu'un pose un marqueur « Objectif … », remplacé par l'ordre suivant. Pas de marqueur sur un drapeau, déjà visible.
- « Marquez la carte », « aucun marqueur » : le code remet le lieu du dernier ordre, avec distance et azimut. Sans ordre récent, l'IA choisit le lieu.
- Marqueur annoncé mais absent : redemandé une fois, puis le commandant se corrige. De même, un lieu donné de vive voix sans ordre est redemandé en ordre.
- Seul avec le commandant, un joueur lui parle dès qu'il pose une question. « Commandant j'ai rien à faire », sans virgule, est un appel et attend un ordre.

## D175 — Commandant IA : rapport de chaque squad

Demande du propriétaire : souvent, un seul joueur tient l'application pour huit sur le terrain. L'IA croyait à une équipe d'un homme et ne l'envoyait pas à l'assaut.

- 20 s après l'arrivée d'un joueur dans une squad, au début comme pour toute squad créée ensuite, le code demande à son chef (sinon à un joueur connecté) l'effectif total, les rôles, les munitions et la radio. Un rappel après 5 min, puis il n'insiste pas.
- Par message privé : MapLink ne laisse écrire et lire que dans le canal de sa propre unité, et le serveur n'est pas modifié.
- Réponse lue par le code, en privé ou dans « Équipe » : « 8 en tout, 1 medic », « on est six », « on n'est plus que 5 » plus tard. Sans nombre, l'IA le redemande.
- L'effectif annoncé compte dans le total, l'emploi des unités et les relèves. Le rapport est donné mot pour mot à l'IA.
- Limites : une squad sans joueur sur l'application ne peut pas être interrogée ; les touchés sans application ne sont connus que si on les annonce.

## D176 — Commandant IA : les repères d'un ordre ne sont montrés qu'à la squad concernée

Demande du propriétaire : ne pas encombrer la carte de toute l'équipe.

- Pour la seule squad (et ses équipes) : objectif, poste d'observation, points et tracé de patrouille, itinéraire, axe d'attaque, repères et axes d'une étape du plan. Un joueur sans unité : pour lui seul.
- Pour toute l'équipe : ennemis, signalements, pièges, dangers réels, embuscade et repli, regroupements, zones, étapes à venir. Le code refuse à l'IA de les réserver à une squad.
- MapLink ne permet de viser que sa propre unité ou un joueur, et le serveur n'est pas modifié : le code pose un exemplaire privé par joueur (`audience.ts`). Ils comptent pour un seul dans les limites, le résumé donné à l'IA, les déplacements et les retraits.
- Un axe ou un poste au nom d'une seule unité est pour elle, même si l'IA oublie de le dire (essayé avec Qwen).
- Demander un repère n'efface plus celui d'une autre squad.
- Limites : qui rejoint la squad après la pose ne voit pas le repère avant le prochain ; un commandant humain de l'équipe ne le voit pas non plus ; au-delà de 12 joueurs, le repère est montré à toute l'équipe. L'orga voit tout.
