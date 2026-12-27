# PROMPT DE CRÉATION — BSE MapLink

> Ce document fait autorité sur le comportement attendu. Les références `§N`
> dans le code pointent vers ses sections. Les réponses du propriétaire aux
> questions de cadrage et les choix techniques sont dans
> [DECISIONS.md](DECISIONS.md).

---

## 0. Ton rôle et ta méthode de travail

Tu es un développeur full-stack senior spécialisé en applications cartographiques temps réel (SIG web, WebSocket, PWA mobiles) et en outils de type C2 / Blue Force Tracking (ATAK, ARES ALPHA, TacSync, TraceForce).

Tu vas construire avec moi **BSE MapLink**, une web app multijoueur de carte tactique pour l'airsoft et le milsim, hébergée sur GitHub.

Règles de travail :

1. **Avant d'écrire du code**, lis tout ce document, puis pose-moi en une seule fois les questions bloquantes (10 max). Pour le reste, prends une décision raisonnable et note-la dans `docs/DECISIONS.md`.
2. Crée un fichier `CLAUDE.md` à la racine : stack, commandes (dev, build, test, deploy), conventions, structure des dossiers, état d'avancement. Tiens-le à jour à chaque fin de phase.
3. Travaille **phase par phase** (section 12). Ne commence pas une phase sans que la précédente soit fonctionnelle, testée et commitée. À la fin de chaque phase : résumé de ce qui marche, de ce qui reste, et comment le tester sur téléphone.
4. Code en **TypeScript strict**. Commentaires et interface en **français**. Noms de variables/fonctions en anglais.
5. Tout ce qui est logique de jeu (positions visibles, perks, zones, droits) est **décidé côté serveur**. Le client n'est jamais digne de confiance : un joueur ne doit jamais recevoir la position d'un ennemi qu'il n'a pas le droit de voir, même dans les données réseau.
6. Pense **extensibilité** dès le départ : les perks, les types de zones, les fonds de carte et les sources de données (Meshtastic, flux vidéo drone) doivent être des modules qu'on ajoute sans réécrire le cœur.
7. Pense **API ouverte** dès le départ (section 10) : tout ce que fait l'interface doit passer par une API documentée qu'une autre application pourra appeler plus tard.

---

## 1. Vision produit

BSE MapLink (nom provisoire, BSE = Battle Squad Events) donne à chaque joueur une carte tactique partagée en temps réel : sa position, celle de ses alliés, les marqueurs et dessins de son équipe, les zones et objectifs posés par l'organisation, un chat hiérarchique et des « perks » de jeu (drone de reconnaissance, brouilleur…).

Deux interfaces distinctes :

- **Console Orga (web, PC + responsive)** : créer et piloter une partie.
- **App Joueur (PWA mobile)** : carte, chat, outils, perks sur le terrain.

Références fonctionnelles à étudier pour l'esprit (ne pas copier leur UI ni leurs assets) :
- **ARES ALPHA** : chaîne de commandement hiérarchique, ordres descendants, statuts joueurs (vivant / mort / médic demandé), perks, modes de jeu, cartes personnalisées par événement.
- **ATAK-CIV** : outil « range & bearing », dessin (lignes, formes), point dropper avec symboles normés, géofences avec déclencheurs, profils d'élévation, menu radial sur les objets.
- **TacSync / TraceForce / STORM** : rejoindre une session par QR code, overlay de grille, mode maillé (mesh) en secours.

---

## 2. Rôles et hiérarchie

| Rôle | Niveau | Peut |
|---|---|---|
| **Super-admin** | 0 | Gérer l'instance, les clés API, toutes les parties |
| **Orga** | 1 | Tout sur sa partie : équipes, zones, objectifs, perks, horaires, QR de tous niveaux, voir toutes les équipes |
| **Commandant** (chef de faction) | 2 | Structurer son équipe (escouades, arbre hiérarchique), générer des QR de grade inférieur, droits sur les perks accordés à l'équipe |
| **Capitaine / Chef de section** | 3 | Gérer ses escouades, générer des QR de grade inférieur |
| **Squad Leader** | 4 | Gérer son escouade, générer des QR « joueur » pour son escouade |
| **Joueur** | 5 | Jouer |

Règle d'or des invitations : **on ne peut générer un QR que pour un grade strictement inférieur au sien, et uniquement dans son propre périmètre** (sa faction / sa branche de l'arbre). L'orga n'a pas de limite.

Les grades et leurs libellés doivent être **configurables** par partie (ex. « Général / Colonel / Capitaine / Sergent / Soldat »), avec un niveau numérique qui sert aux droits.

---

## 3. Console Orga (web)

### 3.1 Partie
- Nom, description, logo, dates et horaires (début, fin, pauses / phases), fuseau horaire.
- Statut : brouillon → ouverte aux inscriptions → en cours → en pause → terminée → archivée.
- Emprise de la carte (rectangle ou polygone du terrain), fond de carte par défaut, limites de jeu.
- Option : export / import d'une partie (JSON) pour la réutiliser comme modèle.
- Compte orga : mot de passe oublié par lien envoyé par e-mail, une heure, une seule fois (D141).

### 3.2 Équipes / factions
- Créer N équipes : nom, couleur, logo, symbole OTAN par défaut.
- Paramètre de visibilité : par défaut, une équipe ne voit que ses propres membres (+ ce que révèlent les perks).
- Option orga « vue omnisciente » (toutes les équipes visibles) pour l'orga uniquement.

### 3.3 Zones (géofences)
Outils de dessin sur la carte : polygone, cercle, rectangle, ligne.
Chaque zone a :
- Nom, couleur, remplissage (opacité), style de bordure, icône optionnelle.
- **Visibilité** : toutes équipes / certaines équipes / orga seulement.
- **Type** : visuelle uniquement, zone de jeu, zone interdite, zone de respawn, zone objectif, zone neutre/safe…
- **Déclencheurs** (optionnels) : à l'**entrée** et/ou à la **sortie** d'un joueur :
  - qui déclenche : n'importe qui / équipes choisies / rôles choisis ;
  - qui est **alerté** : l'orga, l'équipe du joueur, l'équipe adverse, un rôle précis (ex. commandants), une personne précise, le joueur lui-même ;
  - message personnalisable avec variables (`{joueur}`, `{equipe}`, `{zone}`, `{heure}`) ;
  - délai anti-rebond (ex. 10 s dans la zone avant déclenchement) et cooldown.
- Le calcul entrée/sortie se fait **côté serveur** (PostGIS) à chaque mise à jour de position.

### 3.4 Objectifs
- Point ou zone, nom, description, statut (neutre / capturé par équipe X / détruit…), points.
- Visible par qui, et à partir de quand (apparition programmée).
- Prévoir dans le modèle un champ pour une capture future par QR code ou par présence en zone.

### 3.5 Perks / outils accordés
- Catalogue de perks (section 7). Pour chaque équipe : quels perks, combien d'utilisations, quels rôles peuvent les déclencher, cooldown.
- Paramètres de chaque perk éditables (durée, rayon, visibilité…).

### 3.6 QR codes d'invitation
- Générer un QR par **partie + équipe + rôle/grade + (optionnel) escouade**.
- Options : date d'expiration, nombre d'utilisations max, révocation.
- Affichage plein écran (pour scanner directement depuis l'écran, y compris sur téléphone), impression en planche PDF, lien copiable.
- Le QR contient une URL `https://<app>/join/<token>` ; le token est opaque, signé côté serveur, et ne révèle rien en clair.
- Une QR « orga » permet d'ajouter d'autres orgas.

### 3.7 Pilotage en direct
- Carte live avec tout le monde, journal d'événements (entrées/sorties de zone, perks, captures), diffusion de messages globaux ou par équipe, pause de partie, retrait d'un joueur.
- **Arrêt de jeu** (D142) : pause + message de l'orga en plein écran chez tous les joueurs, à accuser comme un ordre, retiré à la reprise.

### 3.8 Replay de partie
Disponible pour l'orga sur une partie terminée (et, en option, sur une partie en cours, en différé).

- **Carte de rejeu** : on revoit les joueurs (symboles individuels et d'escouade) se déplacer, ainsi que l'apparition, la modification et la suppression des marqueurs, dessins et zones, au moment exact où c'est arrivé.
- **Perks rejoués** : drone (icône + orbite + cercle de révélation), brouilleur (zone + neutralisation du drone), avec leur durée réelle. Les entrées/sorties de zone, captures d'objectif et alertes apparaissent comme des événements visuels brefs.
- **Piste de temps (timeline)** en bas d'écran :
  - curseur déplaçable pour aller à n'importe quel instant de la partie ;
  - lecture / pause, pas à pas (±10 s, ±1 min) ;
  - vitesse de lecture : ×1, ×2, ×5, ×10, ×30, ×60 ;
  - repères cliquables sur la timeline pour les événements clés (perk lancé, objectif capturé, alerte de zone, début/fin de phase), avec filtre par type d'événement ;
  - horloge affichant l'heure réelle de la partie au curseur.
- **Traînées** : option pour afficher la trace des X dernières minutes derrière chaque joueur.
- **Filtres** : afficher/masquer une équipe, une escouade, les marqueurs, les dessins, les perks.
- **Point de vue** : vue globale (toutes équipes) ou vue « comme l'équipe X la voyait » (seulement ce que cette équipe pouvait voir à cet instant).
- **Journal synchronisé** : panneau latéral avec les événements (et en option le chat) qui défile avec la timeline ; cliquer un événement y positionne le curseur.
- Technique : le replay se construit à partir de l'historique horodaté (positions + `event_log` + historique des objets de carte). Interpolation des positions entre deux points pour une animation fluide. Chargement par tranches de temps pour ne pas tout charger d'un coup sur une longue partie.
- **Découpe** : une fois la partie finie, l'orga place un début et une fin sur la timeline pour ne garder que le jeu ; réversible (D124).
- Export possible du replay (fichier JSON de la partie) pour le réimporter ou l'archiver, y compris pour une partie de 72 h (D124).
- **Joueur** : partie finie, il revoit toutes les équipes et les marqueurs des joueurs, sans rien de l'orga et avec les seuls messages de son équipe ; il peut garder ce replay sur l'appareil (D128).

---

## 4. App Joueur (PWA mobile)

### 4.1 Rejoindre
- Scan du QR (caméra) → écran : pseudo, (optionnel) indicatif radio, rôle individuel (fusilier, médic, sniper, MG, radio…) → arrivée sur la carte.
- Session persistante : si le joueur ferme l'app ou perd le réseau, il revient dans la partie sans rescanner.
- Pas de création de compte obligatoire pour un joueur (compte optionnel plus tard).

### 4.2 Carte
- Fonds de carte au choix : **IGN Plan**, **Satellite (ortho IGN)**, **Relief (ombrage / SCAN25 si dispo)**, plus OSM en secours. Sélecteur de couches simple. Relief en couleur en option par-dessus n'importe quel fond (D167).
- Position du joueur (avec cap si disponible), alliés en temps réel.
- Boutons : recentrer sur moi, verrouiller le nord / suivre le cap, plein écran, alerter l'orga (D163). Mode nuit dans les réglages (carte et textes rouges, couleurs des unités et marqueurs gardées en atténué, D164).
- Coordonnées affichables au choix : lat/long, MGRS, UTM.
- Option grille en surimpression, MGRS ou degrés décimaux au choix (D132).

### 4.3 Couleurs ami / ennemi (BLUFOR / REDFOR)
- **Côté joueur, la règle est fixe** : chaque joueur voit toujours **son équipe en BLUFOR (bleu)** et toute équipe adverse en **REDFOR (rouge)**, quelle que soit la couleur de l'équipe définie par l'orga. Les symboles OTAN suivent le même code (cadre ami bleu, cadre hostile rouge). Neutre en vert, inconnu en jaune.
- Le calcul se fait côté client à partir de l'équipe du joueur : deux joueurs d'équipes opposées voient donc chacun leur camp en bleu.
- Les couleurs d'équipe choisies par l'orga ne servent que dans la **console orga** (vue live omnisciente).
- **En replay** : une équipe est tirée **au hasard** pour être BLUFOR, l'autre est REDFOR. S'il y a plus de deux équipes, l'équipe tirée est BLUFOR et les autres sont REDFOR, chacune dans une nuance de rouge différente. L'orga peut relancer le tirage, choisir manuellement l'équipe BLUFOR, ou basculer sur les vraies couleurs d'équipe. En mode « vue de l'équipe X », c'est l'équipe X qui est BLUFOR.

### 4.4 Symbologie OTAN et agrégation par zoom
- Utiliser la librairie **milsymbol** (APP-6 / MIL-STD-2525) pour générer les symboles.
- Chaque joueur a un symbole (par défaut : infanterie), modifiable par lui-même (fusilier, médic…).
- Chaque escouade a : un symbole OTAN, un **nom affiché en haut à gauche** du symbole, une **fréquence radio affichée en bas à gauche**.
- **Zoom proche** : chaque membre apparaît avec son symbole individuel.
- **Zoom éloigné** : seuls les symboles d'escouade restent, positionnés par défaut sur le **Squad Leader** (ou le capitaine si pas de SL). Seuil de bascule configurable.
- Statut joueur visible (vivant / touché / médic demandé / hors jeu) par un liseré ou pictogramme.

### 4.5 Menu radial (roue)
- **Appui long sur la carte** → une roue s'ouvre à cet endroit avec : Marqueurs, Traits, Zones, Mesure, Perks.
- Sous-roue Marqueurs : catégories déployées dans la roue, puis leurs symboles (ou liste directe, au choix dans les réglages, D132) ; liste d'icônes fournies dans `assets/icons/` (point de passage, objectif, ennemi infanterie, véhicule, sniper, danger, rally point…).
- Après choix : choix de la **faction / couleur** (ami, ennemi, neutre, inconnu + couleurs libres) puis pose.
- Chaque marqueur affiche en **petit, en bas à droite, l'heure de pose** (HH:MM). Si le marqueur est modifié, l'heure est remplacée par l'heure de modification (garder l'historique en base).
- **Tap sur un objet existant** → roue d'édition : modifier, déplacer, en choisir plusieurs à la fois (D168), changer couleur, commentaire, supprimer, mesurer distance depuis moi.
- Partage d'un marqueur : mon escouade / mon équipe / un destinataire / moi seul.
- Droits : un joueur modifie ses propres objets ; un supérieur hiérarchique peut modifier ceux de ses subordonnés ; l'orga tout.

### 4.6 Dessin
- Flèches, traits, polylignes, zones (polygone, cercle, rectangle).
- Couleur, épaisseur, style (plein / pointillé), remplissage (oui/non + opacité), étiquette.
- Mêmes règles de partage, horodatage et droits que les marqueurs.

### 4.7 Outils
- **Boussole** superposée au centre de la carte (rose graduée en degrés et en millièmes OTAN, 6400), pour lire un azimut instantanément.
- **Mesure distance / azimut** : tracer un segment ou une polyligne multi-points (avec angles) ; affichage de la distance de chaque segment, de la distance totale et des azimuts.
- **Profil de dénivelé** : pour la ligne tracée, fenêtre **réductible** montrant le profil altimétrique (distance en X, altitude en Y, dénivelé +/−), via le service altimétrique de la Géoplateforme IGN.
- Option « bloodhound » : distance et azimut en direct vers un allié ou un marqueur.

### 4.8 Chat
- Canaux : **Équipe**, **Mon escouade**, **Orga**, **Message privé** à une personne. Les commandants voient aussi un canal « commandement ».
- Notifications à l'arrivée d'un message (notification système quand c'est possible + vibration + badge), app fermée comprise (D144).
- Messages rapides prédéfinis (contact, besoin médic, en position, RAS…) configurables par l'orga.
- Possibilité de joindre une position (clic → centre la carte dessus).
- Accusés de lecture simples.

### 4.9 Gestion hiérarchique (commandant / capitaine)
- Écran « ORBAT » : arbre hiérarchique éditable (glisser-déposer) : Commandant → Capitaines/Sections → Escouades → Joueurs.
- Assigner des joueurs à des escouades, nommer un SL, rattacher des escouades à un capitaine.
- Par escouade : nom, symbole OTAN, fréquence radio, couleur.
- Toucher la carte ferme la fenêtre ouverte, sauf texte en cours de saisie ou outil de mesure (D169).
- Annonces vocales au choix (D170) : messages et ordres reçus ; marqueurs posés par les autres (zone, case, distance, direction) ; marqueurs ennemis à la distance choisie.
- Disposition au choix (D163), hors téléphone debout : boutons à droite, ou bandeaux haut et bas (état, azimut, échelle, boutons de carte ; statut, nom, objectif, messages en bulles, ORBAT, sandbox, économie, alerte à l'orga).
- Téléphone couché (D134) : bandeau d'état en haut (batterie, azimut, coordonnées, réseau, Meshtastic, GPS, serveur, heure) à la place de l'encadré du joueur ;
- Envoyer un **ordre** depuis une discussion, à ses subordonnés qui la lisent (D122) ; dans « Équipe », à sa seule branche, avec choix des groupes s'il y en a plusieurs (D123) ; avec accusé de réception. L'orga vise un nœud de l'arbre (il descend à tous ceux en dessous).
- Génération de QR de grade inférieur directement depuis le téléphone.

### 4.10 Sandbox (D125)
- Depuis l'accueil, sans compte : une carte hors partie pour dessiner un plan, seul ou à plusieurs (invitation par lien ou QR code).
- Mêmes outils qu'en partie ; celui qui l'a ouvert peut bloquer des options à ses invités.
- Gros pointillés jaunes autour de l'écran. Aucune position partagée, aucun replay.
- Plans gardés en petit nombre sur l'appareil, exportés en fichier pour les partager, et rechargés.
- Depuis une partie ouverte, en cours ou en pause (menu ☰, D126) : invités choisis dans l'ORBAT de son équipe ; alliés, marqueurs et zones
  de la partie visibles en transparence et en pointillé ; au retour, le joueur choisit les dessins à importer dans la partie.
- Carte imprimée (ordinateur) ou téléchargée en PDF (partout, D127) : A4 / A3, portrait / paysage, échelle du 1:2 500 au 1:50 000, feuilles
  et éléments à cocher, coordonnées au format choisi, cartouche BSE (échelle, coins, quadrillage, nords, déclinaison).

---

### 4.11 Mes parties (D128)

- « Quitter la partie » propose l'accueil (on reste connecté) ou la sortie définitive.
- Deux parties et deux sandbox ouverts à la fois ; au-delà, on prévient avant de quitter la plus ancienne.
- Parties terminées ou quittées : replay, enregistrement, suppression de l'appareil, temps restant avant l'effacement réglé par l'orga. Une
  fois effacée, il reste le nom de la partie et la fiche du joueur.
- Fiches et replays enregistrés s'exportent en un fichier, à rouvrir sur ordinateur.

## 5. Perks (système modulaire)

Chaque perk est un module avec : `id`, paramètres, conditions de déclenchement, effet serveur, effet visuel client, durée, cooldown.

### 5.1 Drone de reconnaissance
- Déclenché par un joueur autorisé : il choisit un point sur la carte.
- Le drone « orbite » sur une zone circulaire. Paramètres orga : **diamètre**, **durée**, **fréquence de rafraîchissement**, **délai d'arrivée**, **visibilité du drone sur la carte** (qui voit l'icône du drone : personne, l'équipe qui l'a lancé, toutes les équipes, certaines équipes).
- Effet : pendant la durée, les ennemis présents dans le cercle sont révélés **uniquement** à l'équipe qui a lancé le drone (positions calculées et filtrées côté serveur).
- Animation d'orbite et compte à rebours.

### 5.2 Brouilleur
- Pose d'une zone de brouillage (rayon, durée, paramétrables).
- Un drone dont la zone recoupe le brouilleur est neutralisé (plus de révélation) ; option : le lanceur du drone est notifié « signal perdu ».
- Option orga : le brouilleur peut aussi masquer temporairement la position des joueurs de l'équipe qui l'a posé, ou perturber le chat adverse dans la zone (désactivé par défaut).

### 5.3 À prévoir (ne pas coder maintenant, mais l'architecture doit les permettre)
Frappe d'artillerie (zone + délai + alerte), radar / UAV global, ravitaillement, balise de respawn, scan de capture d'objectif par QR.

---

## 6. Assets fournis

- `assets/icons/` : icônes de marqueurs (je les fournirai). Charger dynamiquement tout ce qui s'y trouve ; si le dossier est vide, utiliser des icônes génériques temporaires.
- `assets/references/` : captures d'écran d'inspiration visuelle. Analyse-les pour la direction graphique.
- Direction graphique : interface **sombre, tactique, lisible en plein soleil et de nuit**, gros boutons utilisables avec des gants, contraste élevé, typographie monospace pour les données (coordonnées, heures, fréquences).

---

## 7. Architecture technique (proposition à valider)

> GitHub Pages ne sert que des fichiers statiques : il ne peut pas faire tourner le serveur temps réel. On sépare donc le front (GitHub) et le back.

**Front (dépôt GitHub, déployé sur GitHub Pages via GitHub Actions)**
- Vite + React + TypeScript, PWA (service worker, manifest, installable).
- Carte : **MapLibre GL JS** (ou Leaflet si plus simple pour le dessin — justifie ton choix).
- Dessin : Terra Draw (ou équivalent compatible MapLibre).
- Calculs géo : Turf.js ; coordonnées MGRS : librairie `mgrs`.
- Symboles : `milsymbol`. QR : `qrcode` (génération) + `BarcodeDetector` / `html5-qrcode` (scan).
- Graphique du profil : librairie légère (uPlot ou Chart.js).
- État : Zustand ; stockage local : IndexedDB (Dexie).

**Back (au choix, propose-moi les deux et recommande)**
- **Option A — Supabase** : Postgres + **PostGIS**, Auth, Realtime (canaux par partie/équipe), Row Level Security pour le cloisonnement des équipes, Edge Functions pour les perks, géofences et invitations. Rapide à monter, API REST générée automatiquement.
- **Option B — Auto-hébergé** : Node.js (Fastify) + Socket.IO + Postgres/PostGIS en Docker, sur ma VM Freebox exposée via Cloudflare Tunnel.

**Fonds de carte IGN (Géoplateforme, sans clé pour les couches publiques)**
- Service WMTS : `https://data.geopf.fr/wmts` — vérifie via `GetCapabilities` les identifiants exacts, a priori :
  - Plan : `GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2`
  - Ortho : `ORTHOIMAGERY.ORTHOPHOTOS`
  - Relief : `ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW` (ombrage) en surcouche, SCAN 25 si accessible
- Altimétrie (profil) : service de calcul altimétrique de la Géoplateforme (`elevationLine`). Vérifie l'URL et les limites d'usage dans la doc officielle geoservices.ign.fr.
- Prévoir un cache des tuiles de l'emprise du terrain pour le hors-ligne (téléchargement avant la partie).

**Temps réel**
- Positions envoyées toutes les 3–5 s (configurable), seulement si déplacement > X m ; le serveur rediffuse **filtré par droits**.
- File d'attente locale hors-ligne (marqueurs, messages) resynchronisée à la reconnexion.
- Horodatage serveur faisant foi.

**Limites à me signaler et à gérer**
- Une PWA (surtout sur iOS) ne peut pas suivre le GPS de manière fiable écran éteint ou app en arrière-plan. Garder l'écran allumé (Wake Lock API) en MVP, et préparer l'architecture pour un futur emballage natif **Capacitor** (GPS en arrière-plan, notifications fiables, Bluetooth pour Meshtastic).
- Autonomie batterie : mode « économie » (fréquence GPS réduite).

---

## 8. Modèle de données (à affiner)

`games`, `teams`, `ranks` (grades configurables), `players` (pseudo, rôle individuel, symbole, statut), `memberships` (joueur ↔ partie ↔ équipe ↔ grade), `units` (nœuds de l'arbre : section, escouade… avec `parent_id`, nom, symbole, fréquence, leader), `invites` (token, partie, équipe, grade, unité, créateur, expiration, utilisations), `positions` (dernière position) + `position_history` (historique complet horodaté, indispensable au replay — prévoir partitionnement/index temporel), `map_objects` (marqueurs/dessins : géométrie, type, style, icône, faction, propriétaire, portée de partage, `created_at`, `updated_at`), `map_object_history`, `zones` (géométrie, style, visibilité, déclencheurs), `zone_events`, `objectives`, `perk_definitions`, `perk_grants` (équipe ↔ perk ↔ quotas), `perk_activations`, `messages` (canal, émetteur, destinataire, contenu, position jointe), `orders`, `event_log`, `api_clients`, `webhooks`.

Toutes les géométries en **PostGIS (SRID 4326)**.

---

## 9. Sécurité et équité de jeu

- Cloisonnement des équipes appliqué **en base** (RLS ou équivalent), pas seulement dans l'UI.
- Tokens d'invitation signés, révocables, expirables ; vérification du grade de l'émetteur.
- Limitation de débit (positions, messages, création d'objets).
- Détection basique d'anomalies (téléportation GPS).
- Aucune donnée personnelle superflue ; mention RGPD simple.
- **Historique conservé pour le replay** : toutes les positions (horodatées) et tous les événements sont gardés tant que la partie n'est pas archivée/supprimée ; l'orga choisit la durée de conservation après la partie, puis purge automatique.

---

## 10. API ouverte (préparer dès maintenant, ouvrir plus tard)

Objectif : plus tard, d'autres applications que j'utilise (par ex. une app de comms tactiques par escouade, des outils d'orga d'événements, des boîtiers électroniques de terrain) doivent pouvoir **lire et écrire** dans BSE MapLink et mutualiser les données.

Exigences :
- **API-first** : l'app elle-même consomme la même API que les tiers. Aucune logique cachée uniquement dans le front.
- API **REST versionnée** (`/api/v1/...`) documentée en **OpenAPI 3** (fichier `docs/openapi.yaml`, généré ou maintenu), + flux temps réel documenté (événements WebSocket / Realtime avec schémas JSON).
- Authentification tiers : **clés API** par application (scopes : lecture positions, écriture marqueurs, envoi messages, gestion parties…), révocables depuis la console super-admin ; plus tard OAuth2.
- **Webhooks** sortants configurables : entrée/sortie de zone, capture d'objectif, perk activé, message reçu, joueur rejoint, début/fin de partie (signature HMAC).
- Format d'échange géo standard : **GeoJSON** ; prévoir un export/import **CoT (Cursor on Target)** pour une compatibilité future avec ATAK/WinTAK, et GPX/KML pour les tracés.
- Identifiants stables (UUID) et champ `external_refs` sur les entités principales pour lier des objets d'autres apps.
- Couche « connecteurs » isolée (`/server/integrations/*`) pour brancher une app sans toucher au cœur.

---

## 11. Évolutions prévues (architecture à préparer, pas à coder)

- **Meshtastic** : relais des positions et messages courts via radios LoRa quand il n'y a plus de réseau (Web Bluetooth / Web Serial puis Capacitor). Prévoir une interface `Transport` (internet / mesh) derrière laquelle passent positions et messages, avec format compact.
- **Flux vidéo drone** (type DJI Mavic) : affichage d'un flux (RTMP → HLS/WebRTC via un relais) dans une fenêtre flottante, et position du drone sur la carte.
- Modes de jeu (conquête, domination, battle royale, chrono), scores.
- Comptes joueurs persistants, statistiques.

---

## 12. Plan de réalisation par phases

Chaque phase se termine par : démo testable sur téléphone, tests des règles critiques, commit + tag, mise à jour de `CLAUDE.md`.

1. **Socle** — dépôt, CI GitHub Actions, déploiement GitHub Pages, back choisi en place, schéma de base, auth, squelette Console Orga + PWA, carte avec les 3 fonds IGN + OSM.
2. **Partie & invitations** — création de partie/équipes/grades, QR hiérarchiques (génération, scan, expiration, révocation), rejoindre la partie, session persistante.
3. **Temps réel** — positions live filtrées par équipe et enregistrées dans l'historique, couleurs BLUFOR/REDFOR, statuts joueurs, symboles OTAN, agrégation par zoom, vue orga omnisciente.
4. **Marqueurs & dessin** — menu radial, icônes, couleurs/factions, horodatage, édition/suppression, droits, partage.
5. **Chat & ordres** — canaux, MP, notifications, messages rapides, ordres hiérarchiques.
6. **ORBAT** — arbre hiérarchique, escouades, SL, nom/symbole/fréquence d'escouade affichés sur la carte.
7. **Outils** — boussole, mesure multi-segments, profil altimétrique réductible, MGRS, mode nuit.
8. **Zones & géofences** — dessin orga, visibilité, déclencheurs entrée/sortie, alertes ciblées, journal.
9. **Perks** — moteur de perks, drone, brouilleur, quotas, cooldowns, paramètres orga.
10. **Hors-ligne & robustesse** — cache tuiles, file d'attente, reconnexion, économie batterie, tests de charge (200 joueurs simulés).
11. **Replay** — timeline, vitesses de lecture, repères d'événements, perks rejoués, traînées, tirage BLUFOR/REDFOR, vue par équipe, export.
12. **API ouverte** — OpenAPI, clés API, webhooks, export GeoJSON/GPX/CoT, doc développeur.

---

## 13. Définition de « terminé » pour le MVP (phases 1 à 6)

- Un orga crée une partie avec 2 équipes depuis un PC, affiche un QR sur son téléphone.
- 10 joueurs rejoignent en scannant ; chacun ne voit que son équipe.
- Un commandant crée 2 escouades, nomme les SL, met une fréquence ; en dézoomant on ne voit plus que les 2 symboles d'escouade.
- Chaque joueur voit son équipe en bleu (BLUFOR) ; l'orga voit les vraies couleurs d'équipe.
- Un joueur pose un marqueur « ennemi » par appui long : ses alliés le voient en < 2 s avec l'heure de pose ; l'équipe adverse ne le voit pas.
- Le chat escouade / équipe / orga / MP fonctionne avec notification.
- Couper le réseau 1 minute puis le rétablir : le joueur revient dans la partie et ses actions hors-ligne sont synchronisées.
