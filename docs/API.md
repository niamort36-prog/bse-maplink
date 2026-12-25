# API ouverte — guide du développeur (§10)

BSE MapLink est « API-first » : la console et l'app joueur passent par les
mêmes routes publiques que n'importe quelle application tierce. Ce guide
explique comment brancher la vôtre (outil de comms, tableau de bord, ATAK,
passerelle Meshtastic…).

- Référence complète des routes : [`openapi.yaml`](openapi.yaml), et
  l'interface interactive `https://<serveur>/api/docs`.
- Toutes les routes sont sous `/api/v1`. Les erreurs ont la forme
  `{ "error": { "code": "…", "message": "…" } }` : `code` est stable,
  `message` est en français et peut s'afficher tel quel.
- Horodatages ISO 8601 en UTC, **ceux du serveur font foi**.
- Coordonnées en WGS 84, ordre GeoJSON `[longitude, latitude]`.

## 1. Authentification : clé API

Une clé se demande au **super-admin**, qui la crée dans la console
(Console → Clés API). Elle est rattachée à un compte orga, agit en son nom
et ne voit que **les parties de ce compte**, éventuellement restreintes à
certaines d'entre elles.

```http
GET /api/v1/games
Authorization: Bearer bse_…
```

- La clé n'est affichée **qu'une fois**, à sa création. Ensuite la console
  n'en montre que le début (`bse_xxxxxx…`), pour la reconnaître.
- Elle n'expire pas : elle se **révoque** (Console → Clés API → Révoquer),
  avec effet immédiat (`401`).
- Une clé n'a jamais les pouvoirs du super-admin, même créée pour lui.

### Droits (scopes)

Chaque clé porte une liste de droits `<ressource>:<read|write>`. `read`
couvre `GET`, `write` tout le reste. Une route hors de ses droits répond
`403` avec le code `API_SCOPE`.

| Ressource | Routes |
|---|---|
| `games` | parties (et leur photo : `GET`, `PUT`, `DELETE /games/{id}/cover`), équipes, grades, membres, ORBAT, zones (et journal), perks, invitations |
| `live` | photo live, historique, positions ; **connexion temps réel** (Socket.IO) |
| `objects` | marqueurs et dessins de la carte |
| `messages` | chat, ordres et signalements |
| `webhooks` | webhooks de la partie |
| `export` | exports GeoJSON / GPX / KML / CoT |

Restent **fermés aux clés** : authentification des comptes (`/auth/*`),
routes joueur (`/me/*`), administration (`/admin/*`). Une route nouvelle
sans ressource connue est refusée par défaut.

### Limites de débit

Comptées **par clé** (comme par session), jamais par adresse IP : tout un
terrain partage souvent la même IP. Au-delà : `429` avec `RATE_LIMITED` et
l'en-tête `retry-after`.

## 2. Temps réel (Socket.IO)

```js
import { io } from 'socket.io-client';

const socket = io('https://<serveur>', {
  path: '/realtime',
  auth: { token: 'bse_…' }, // droit « live:read » obligatoire
  transports: ['websocket'],
});
socket.on('hello', ({ serverTime }) => {
  // Une clé (comme un orga) choisit la partie à suivre :
  socket.emit('orga:watch', { gameId }, (res) => console.log(res)); // { ok: true } puis 'snapshot'
});
socket.on('snapshot', (s) => { /* photo complète : membres, unités, statut */ });
socket.on('member:position', ({ membershipId, position }) => { /* … */ });
```

Une clé voit la partie **comme un orga** (vue omnisciente). Côté joueurs, le
serveur filtre par équipe avant d'émettre (§0.5) : un joueur ne reçoit
jamais ce qu'il n'a pas le droit de voir.

### Événements serveur → client

| Événement | Contenu |
|---|---|
| `hello` | `{ serverTime }`, dès la connexion |
| `snapshot` | photo complète filtrée (après `orga:watch`, et sur `sync`) |
| `member:position` | `{ membershipId, position }` |
| `member:status` | `{ membershipId, status }` (vivant, blessé, mort…) |
| `member:presence` | `{ membershipId, online }` |
| `member:joined` / `member:updated` | membre complet |
| `member:removed` | `{ membershipId }` |
| `game:status` | `{ gameId, status }` |
| `object:upserted` / `object:removed` | marqueur ou dessin / `{ id }` |
| `units:changed` | `{ teamId, units }` (ORBAT) |
| `message:new` / `message:read` | message / accusé de lecture |
| `order:new` / `order:ack` | ordre / accusé de réception ; `kind: "stop"` = arrêt de jeu (D142) |
| `zone:upserted` / `zone:removed` | zone / `{ id }` |
| `zone:alert` | alerte de géofence ciblée |
| `journal:new` | entrée du journal d'événements (orgas) |
| `perk:upserted`, `perk:reveal`, `perk:grants`, `perk:jammed` | perks (§5) |
| `perk:intercept` | `{ activationId, body, at }` : message rapide adverse capté par une interception radio (D84), à l'équipe lanceuse seulement |
| `rush:update` | état de la Ruée (D87), le même pour tous ; `counts` (effectifs dans le secteur actif) seulement pour les orgas |
| `br:update` | état du Battle Royale (D99) ; `members` (participants, hors zone, éliminés) seulement pour les orgas |
| `overlays:update` | images superposées (D100) que la room a le droit de voir |
| `br:warning` | Battle Royale : au seul joueur concerné, hors zone ou non et heure de son élimination |
| `command:update` / `command:changed` | économie de perks (D88) : nouveau solde d'une équipe (son équipe et les orgas) / règles changées, relire `GET /games/{gameId}/command` |
| `flag:upserted` / `flag:removed` | drapeau (mode capture, D71) / `{ id }` ; le QR (`tagId`) n'est envoyé qu'aux orgas |
| `flags:changed` | un mode de jeu a été activé ou retiré : relire `GET /games/{gameId}/flags` |
| `flag:alarm` | `{ flagId, flagName, count, at }` : ennemi près d'un drapeau (perk alarme), à l'équipe seulement |
| `flag:capture` | capture avec délai lancée, en pause ou reprise (`progressMs` à l'heure `at`, `paused`) ; `by` seulement pour l'équipe et les orgas |
| `flag:captureEnded` | `{ flagId, teamId, result: 'captured' \| 'cancelled', reason }` |
| `orga:alert` | alerte pour les orgas (anomalie GPS…) |
| `game:features` | outils retirés aux joueurs changés (D95) : `{ disabledFeatures }` |
| `mission:alert` | aux destinataires : `{ id, title, kind: 'new' \| 'phase' \| 'remind' \| 'success' \| 'failure' }` (D120) |
| `mission:upserted` / `mission:removed` | mission (D94) : à l'orga, et aux seuls destinataires une fois attribuée / `{ id }` |
| `referee:note` | bon point ou avertissement d'un Marshall (D93), au joueur noté ou à toute l'unité |
| `report:new` | signalement d'un contenu, nouveau ou traité (D108) : orgas seulement, jamais le Marshall |

### Événements client → serveur

Chacun accepte un accusé `(res) => …` : `{ ok: true }` ou
`{ ok: false, code, message }`.

| Événement | Rôle |
|---|---|
| `orga:watch` | `{ gameId }` : suivre une partie (orga ou clé) |
| `sync` | redemander la photo complète |
| `position`, `position:backlog`, `status` | réservés aux joueurs |
| `mesh:relay` | joueur : position `{ kind: 'position', membershipId, lon, lat, accuracy, at }` ou statut `{ kind: 'status', membershipId, status, at }`, message d'équipe `{ kind: 'message', membershipId, id, body, position, at }` ou objet partagé à l'équipe `{ kind: 'object', membershipId, object, at }` (corps de création, id compris) d'un équipier entendu par radio Meshtastic (D73) ; même équipe, 15 min au plus |

Un changement d'unité ou de grade coupe les sockets du joueur concerné
(`io server disconnect`) pour le reconnecter avec ses nouveaux droits.

## 3. Webhooks sortants

Réglés par partie (Console → partie → Intégrations, ou
`POST /games/{gameId}/webhooks`). Le serveur envoie un `POST` JSON à chaque
événement choisi :

| Événement | `data` |
|---|---|
| `game.status` | `{ status }` |
| `member.joined` | `{ member }` |
| `member.removed` | entrée du journal (`membershipId`, `nickname`) : retiré par l'orga (`player_removed`) ou parti par « Quitter » (`player_left`) |
| `zone.enter` / `zone.exit` | zone, joueur, équipe |
| `perk.activated` / `perk.neutralized` | perk, équipe, position |
| `flag.captured` | drapeau, équipe qui le prend, équipe qui le perd, joueur |
| `flag.score_adjusted` | équipe, points ajoutés ou retirés, motif, nouveau total |
| `escort.zone` | escorte : zone validée (nom, équipe qui escorte, arrivée ou non) |
| `escort.victory` | escorte : camp gagnant (`attackers` / `defenders`), équipe, raison (`arrived`, `vipOut`, `time`, `ended`) |
| `rush.captured` | Ruée : secteur pris (zone, nom, équipe qui attaque, joueurs présents, rang et nombre de secteurs ; `forced` s'il est donné par l'orga) |
| `rush.returned` | Ruée : secteur rendu à la défense par l'orga (zone, nom) |
| `rush.victory` | Ruée : camp gagnant, équipe, raison (`captured`, `time`, `ended`) |
| `br.eliminated` | Battle Royale : joueur éliminé (membre, équipe, nom, raison `zone`, `declared` ou `orga`) |
| `br.victory` | Battle Royale : vainqueur (équipe, ou joueur en solo, nom) et raison (`last`, `none`, `ended`) |
| `mortar.impact` | BravoSierraMortar : impact (équipe qui tire, point, rayon, joueurs touchés) |
| `medic.draw` | BSE Médical : carte tirée (joueur, équipe, carte, gravité, source, position) |
| `flag.victory` | équipe gagnante (null = égalité), raison (`target`, `allFlags`, `time`, `ended`), scores |
| `message.created` | `{ message }` (tous canaux, y compris privés) |
| `order.created` | `{ order }` |
| `mission.assigned` / `mission.resolved` | entrée du journal : titre, équipe, destinataire ; verdict et points (D94) |

```json
{
  "id": "0f8c…",
  "event": "zone.enter",
  "gameId": "d2f1…",
  "occurredAt": "2026-12-11T14:03:12.418Z",
  "data": { "…": "…" }
}
```

En-têtes : `X-BSE-Event`, `X-BSE-Delivery` (= `id`, unique : servez-vous-en
pour ignorer un doublon), `X-BSE-Timestamp` (secondes Unix),
`X-BSE-Signature`.

### Vérifier la signature

`X-BSE-Signature = "sha256=" + HMAC-SHA256(secret, "<timestamp>.<corps brut>")`,
en hexadécimal. Le secret (`whsec_…`) n'est donné qu'à la création du
webhook. Refusez un horodatage trop ancien (5 min) : cela bloque le rejeu.

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

function verify(secret, req, rawBody) {
  const ts = req.headers['x-bse-timestamp'];
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex'));
  const given = Buffer.from(String(req.headers['x-bse-signature']));
  return expected.length === given.length && timingSafeEqual(expected, given);
}
```

### Livraison

- Répondez vite (`2xx` en moins de 5 s) et traitez ensuite.
- Un échec réseau, un `5xx` ou un `429` est retenté après 2 s, 15 s puis
  60 s. Un autre `4xx` n'est pas retenté.
- Après 50 échecs consécutifs, le webhook se désactive ; le réactiver remet
  le compteur à zéro. La console montre le dernier statut et la dernière
  erreur.
- `POST /games/{gameId}/webhooks/{id}/ping` envoie un événement `ping`
  d'essai.
- HTTPS obligatoire ; les adresses internes (privées, boucle locale,
  métadonnées cloud) sont refusées, y compris après résolution DNS.

## 4. Exports et import (droit `export:read`)

| Route | Format | Contenu |
|---|---|---|
| `GET /games/{id}/export/geojson?layers=zones,objects,members,tracks` | GeoJSON | au choix ; chaque élément porte `bse:layer`, couleurs en simplestyle (`stroke`, `fill`) ; les cercles deviennent des polygones |
| `GET /games/{id}/export/gpx` | GPX 1.1 | une trace par joueur |
| `GET /games/{id}/export/kml` | KML | zones et traces (Google Earth, ATAK) |
| `GET /games/{id}/export/kmz?layers=zones,objects,overlays` | KMZ | la carte : `doc.kml` (dossiers Images, Zones, Dessins, Marqueurs ; icône et affiliation des marqueurs dans `ExtendedData` `bse:icon` / `bse:affiliation`) et les images superposées dans `files/`, calées par `gx:LatLonQuad` (image entière) |
| `GET /games/{id}/export/cot?perspective=<teamId>` | CoT (XML) | joueurs positionnés et marqueurs pour ATAK / WinTAK ; `perspective` = équipe amie (`a-f`), les autres hostiles (`a-h`) ; sans elle, tout est neutre (`a-n`) |

Traces (`geojson` avec `tracks`, `gpx`, `kml`) filtrables par `teamId`,
`membershipId`, `from`, `to` (ISO 8601). Les points enregistrés hors ligne
portent `offline: true` en GeoJSON.

**Import** (droit `games:write`) : `POST /games/{id}/zones/import` avec une
`FeatureCollection` GeoJSON. Polygones → zones, lignes → lignes ; nom lu
dans `name`, couleur dans `stroke`. Les points et géométries multiples sont
ignorés et comptés : `{ "created": 3, "skipped": 1 }`.

## 5. Replay (droit `live:read`)

| Route | Contenu |
|---|---|
| `GET /games/{id}/replay` | métadonnées : joueurs, équipes, unités, journal (avec `visibleToTeamIds`), versions des objets et des zones, perks, chat, bornes `from` / `to` (celles de la découpe `trim` si l'orga en a fait une ; `?full=1` : tout l'enregistrement) |
| `PUT /games/{id}/replay/trim` | partie finie : `{ trim: { from, to } }` recoupe le replay et son export, `{ trim: null }` rend tout (droit `live:write`) |
| `GET /games/{id}/replay/positions?from=…&to=…` | positions d'une tranche (2 h au plus) : par joueur, `[instant ms, lon, lat, cap]`, précédées du dernier point d'avant |
| `GET /games/{id}/replay/export` | fichier complet `{ format: "bse-replay", version: 1, meta, tracks }` |
| `GET /me/replay`, `/me/replay/positions`, `/me/replay/export` | session d'un joueur, partie finie (409 avant) : toutes les équipes, sans rien de l'orga, messages de son équipe seulement ; ouvert aussi à qui a quitté la partie de lui-même (D128) |
| `GET /me/game` | statut, fin et date d'effacement (`purgeAt`) de la partie de cette session, même quittée |

Les règles de reconstitution (interpolation, état à l'instant t, vue
d'équipe, couleurs) sont des fonctions pures de `packages/shared/src/replay.ts`,
réutilisables telles quelles.

## 6. Connecteurs (pour les contributeurs)

`server/src/integrations/` isole tout ce qui parle au monde extérieur. Le
cœur **publie** sur un bus (`app.bus.publish(gameId, type, data)`) ; chaque
connecteur **s'abonne** (`app.bus.subscribe`). Un connecteur qui plante ne
gêne ni le jeu ni les autres. Les webhooks sont le premier ; une passerelle
ATAK (CoT en flux) ou Meshtastic s'ajouterait à côté sans toucher au cœur.
Les formats d'échange purs sont dans `packages/shared/src/formats.ts`.

## Mode « capture de drapeaux » (D71)

Activé par partie (`PATCH /games/{gameId}` avec `modes: ["flags"]`). Routes
sous le tag `drapeaux` (droit `games:*` pour une clé) :

- `GET /games/{gameId}/flags` : drapeaux, équipe qui les tient, conditions ;
- `POST`, `PATCH`, `DELETE /games/{gameId}/flags/{flagId}` : orga, à tout moment
  (équipe, verrou `orgaLocked`, conditions `prerequisites`, QR `tagId`) ;
- `POST /games/{gameId}/flags/{flagId}/capture` `{ code }` : joueur, avec le
  texte lu dans le QR (lien `…/f/CODE` ou code seul). Refus : `FLAG_CODE`,
  `FLAG_LEVEL`, `FLAG_OWN`, `FLAG_LOCKED` (avec le temps restant),
  `FLAG_PREREQUISITES`, `FLAG_BUSY`, `FLAG_TOO_FAR`, `GAME_NOT_RUNNING`. Répond
  `{ flag, capture }` : `capture` nul si le drapeau est pris aussitôt, sinon la
  capture avec délai qui démarre (D72) ;
- `GET /games/{gameId}/flag-state` : règles du mode (`flagRules` : grades,
  délai, diamètre de zone, calcul des points, `frontLine` : ligne de front tracée par
  chaque client entre les drapeaux des équipes, D91 ; `frontZoneId` et `frontFill`, D143), captures en cours et score
  (`score` : points par équipe, temps de jeu compté, victoire ; D76). En
  direct : événement Socket.IO `score:update` ;
- `GET /games/{gameId}/mortars` : BravoSierraMortar (D79), mortier de l'équipe,
  tirs en vol (équipe qui tire) et impacts récents ; en direct `mortar:position`,
  `mortar:shot`, `mortar:impact`. Liaison dans `mortarLink` de `PATCH /games/{gameId}` ;
  `POST /games/{gameId}/mortar-link/sync` (orga) lit la session tout de suite ;
- BSE Médical (D103) : liaison dans `medicLink` de `PATCH /games/{gameId}`
  (`{ enabled, code, teams: { <équipe>: <équipe BSE Médical> } }`) ;
  `GET /games/{gameId}/medic-link/game?code=` (orga) lit la partie BSE Médical et ses équipes ;
  `GET /games/{gameId}/medic` : bouton médical de l'appelant (adresse, code, équipe) ;
  `POST /games/{gameId}/medic/treating` (joueur) `{ active }` : soin en cours, montré en direct
  (`medic:treating`, `treating` de `GET /medic`) seulement si `medicLink.showWhileTreating` ;
  `POST /games/{gameId}/medic/draws` (joueur) `{ id, card, severity, source }` : journalisé
  `medic_draw` avec l'heure du serveur et la dernière position connue, une fois par `id` ;
- `GET /games/{gameId}/escort-state` : mode escorte (D77), état filtré selon
  l'appelant (l'équipe qui escorte et les orgas voient l'escorté et l'avancement) ;
  en direct `escort:update`. Règles dans `escortRules` de `PATCH /games/{gameId}` ;
  `POST /games/{gameId}/escort/reset` (orga) remet à zéro ;
- `POST /games/{gameId}/flag-score/adjust` (orga) : `{ teamId, delta, reason }`,
  pénalité ou bonus noté au journal ; `POST …/flag-score/reset` : remise à zéro ;
- `GET`, `POST /games/{gameId}/flag-tags`, `PATCH`, `DELETE …/flag-tags/{tagId}` :
  QR réutilisables, rattachés au compte de l'orga (pas à la partie).

Les perks `flagLock` et `flagAlarm` se lancent avec `flagId` dans le corps de
`POST /games/{gameId}/perks/{perkId}/activate`, sur un drapeau de l'équipe.

## Notifications app fermée (D144)

Joueur seulement, un appareil par session :

- `GET /me/push` : `{ vapidKey }`, clé publique pour s'abonner en Web Push ;
- `PUT /me/push` : `{ "platform": "web", "token": <adresse d'envoi>, "keys": { "p256dh", "auth" } }`, ou
  `{ "platform": "android" | "ios", "token": <jeton Firebase ou Apple> }` ; `blocked` : membres dont on ne veut rien recevoir.

Une page cachée l'annonce par l'événement Socket.IO `away` `{ away: true }` : le serveur prend alors le relais.

## Arrêt de jeu (D142)

`POST /games/{gameId}/stop` (orga, tag `parties`), corps `{ "id": "<uuid>", "body": "…" }` : met la partie en pause
et envoie à tous les joueurs un ordre `kind: "stop"`, `teamId: null`, à accuser comme les autres
(`POST …/orders/{orderId}/ack`). `409 BAD_TRANSITION` hors partie en cours ou en pause. Au changement de statut
suivant, il devient `stopEnded` : plus rien à afficher ni à accuser.

## Mode « Ruée » (D87)

Activé avec `modes: ["rush"]` et réglé par `rushRules` de `PATCH /games/{gameId}`
(équipe qui attaque, zone de départ facultative, secteurs dans l'ordre, temps de
capture, accélération plafonnée, recul de la barre, limite de temps, fin). Tag `ruee` :

- `GET /games/{gameId}/rush-state` : pour chaque secteur, sa ligne (`line`), sa prise
  (`capturedAt`), sa barre (`progress`, 0 à 1) et `contested` ; `active` (secteurs à
  prendre maintenant, ceux de la ligne active), `line` / `lines`, temps de jeu, victoire.
  Les orgas reçoivent en plus `counts` par secteur actif (attaquants et défenseurs
  présents). En direct : `rush:update`. Dans `rushRules.sectors`, `withPrevious: true`
  place un secteur sur la même ligne que le précédent ;
- `POST /games/{gameId}/rush/reset` (orga) : tout redevient à prendre.
- `POST /games/{gameId}/rush/sectors/{zoneId}` (orga), corps `{ "side": "attackers" | "defenders" }` :
  arbitrage. Aux attaquants, le secteur est pris tout de suite (`rush_captured` avec
  `forced: true`, sans points de commandement) ; à la défense, il redevient à prendre
  (`rush_returned`, webhook `rush.returned`). `409` une fois la Ruée gagnée.

La ligne de front n'est pas envoyée : chaque client la calcule depuis l'état
public (`web/src/rush/front.ts`). Avec `rushRules.frontZoneId` (repris dans l'état), elle s'arrête aux
bords de cette zone et chaque camp y remplit sa part, d'opacité `frontFill` (0 à 0,8 ; D143).

## Mode « Battle Royale » (D99)

Activé avec `modes: ["br"]` et réglé par `brRules` de `PATCH /games/{gameId}` (solo ou équipes,
cercle ou quadrillage et leur rythme, tolérance hors zone, annonce, fin). Tag `battle-royale` :

- `GET /games/{gameId}/br-state` : règles, `defaultCenter`, `grid`, `seed`, `playedMs`, `running`, camps
  (`sides`, `aliveSides`), `alivePlayers`, victoire. La zone n'est pas envoyée : elle se recalcule avec
  `brZoneAt` de `@bse/shared` (et `brPlayedNow` pour avancer le temps depuis `at`). Un joueur reçoit
  `me` (éliminé, ou heure d'élimination s'il est hors zone) ; les orgas, `members`. Si
  `brRules.showAlive` est faux, `sides`, `aliveSides` et `alivePlayers` valent `null` pour les joueurs. En direct : `br:update`
  et, pour le seul joueur hors zone, `br:warning` ;
- `POST /games/{gameId}/br/eliminate` et `/br/revive` (orga), corps `{ "membershipId": "…" }` : arbitrage ;
- `POST /games/{gameId}/br/reset` (orga) : éliminés remis en jeu, nouvelle graine au prochain pas de jeu.

En solo, la position, le statut et la présence d'un joueur ne partent plus à son équipe
(seulement aux orgas) : un client tiers ne reçoit que la sienne.

## Import de données cartographiques (D101)

L'import KMZ / KML de la console lit le fichier sur l'appareil puis appelle :

- `POST /games/{gameId}/objects/import` (orga) : `{ objects: [...] }`, chaque objet au format de
  `POST /objects` ; réponse `{ created, skipped }` (2000 objets au plus, un renvoi ne crée pas de doublon) ;
- `POST /games/{gameId}/zones/import?visibility=all|teams|orga&teamIds=…` (GeoJSON, voir plus haut) ;
- `POST /games/{gameId}/overlays` pour chaque image calée.

## Images superposées (D100)

Tag `images` (droit `objects`). L'orga pose et règle ; chacun lit ce qu'il a le droit de voir :

- `GET /games/{gameId}/overlays` : images visibles de l'appelant, sans l'image elle-même. Placement de la
  partie visible : `center`, `widthM`, `rotation` (degrés, sens horaire depuis le nord), `crop` (fractions
  `x`, `y`, `w`, `h` de l'image), `opacity`, `order`. Les coins se calculent avec `overlayCorners` de
  `@bse/shared`. En direct : `overlays:update` (liste complète, filtrée pour la room) ;
- `GET /games/{gameId}/overlays/{overlayId}/image` : l'image telle qu'envoyée (non recadrée), immuable ;
- `POST /games/{gameId}/overlays` (orga) : `{ id, name, image (base64), imageWidth, imageHeight,
  placement: { center, widthM, … }, visibility: "all" | "team" | "orga", teamId }`, 4 Mo au plus ;
- `PATCH` et `DELETE /games/{gameId}/overlays/{overlayId}` (orga).

## Économie de perks (D88)

Réglée par `commandRules` de `PATCH /games/{gameId}` (activée ou non, points de
départ, gains par objectif, prix de chaque perk, grades qui dépensent). Tag `perks` :

- `GET /games/{gameId}/command` : prix, solde et 50 derniers mouvements (son équipe
  pour un joueur, toutes pour un orga) ;
- `POST /games/{gameId}/command/adjust` (orga) `{ teamId, delta, note }` : ajout ou retrait.

Économie active, `POST …/perks/{perkId}/activate` débite le prix ; refus
`PERK_POINTS` si le solde ne suffit pas, `PERK_LEVEL` si le grade n'est pas parmi
ceux qui dépensent. Chaque mouvement est aussi au journal (`command_points`).

## Interception radio (D84)

Perk `radioIntercept` (`radius`, `durationSec`) : pendant sa durée, un message
**rapide** (un de `quickMessages`) qu'un adversaire envoie depuis le cercle est
recopié à l'équipe lanceuse (`perk:intercept`, texte et heure seulement) et noté au
journal (`perk_intercept`). Un brouilleur adverse qui recoupe le cercle l'éteint.

## Marshall (arbitre, D93)

Invité par l'orga (`POST /games/{gameId}/invites` avec `marshal: true`), sans équipe.
Session joueur, vue omnisciente en lecture (photo live, objets, zones, ORBAT, modes de
jeu), canaux de chat `orga` et `staff` (le canal `staff` réunit orgas et Marshalls, jamais
les joueurs). Tag `arbitrage` :

- `PUT /games/{gameId}/marshal/visibility` `{ visible }` (le Marshall lui-même) : visible,
  il apparaît sur la carte de tous les joueurs (`marshal: true` dans le membre live) ;
- `POST /games/{gameId}/referee-notes` `{ kind: 'good' | 'warning', membershipId | unitId, note }`
  (orga ou Marshall) : noté au journal (`referee_note`) et signalé par `referee:note` ;
- `GET /games/{gameId}/referee-notes` : les notes de la partie, les plus récentes d'abord.

## Missions (D94)

Tag `missions` (droit `games`). L'orga prépare (`POST /games/{gameId}/missions`, `PUT …/{missionId}`,
`DELETE …/{missionId}`), attribue (`POST …/{missionId}/assign` `{ target: 'team' | 'command' | 'unit' | 'member', teamId, unitId?, membershipId? }`)
et juge (`POST …/{missionId}/resolve` `{ result: 'success' | 'failure', scoreDelta, commandDelta }`).
Phases (D120) : `phases[]` `{ id, text, photoIds, icons }`, `icons[]` et `photoIds[]` visibles dès le départ, `zoneId`, `durationMin`
+ `failOnTimeout`, `rewardScore` / `rewardCommand`, `launch` (départ automatique `{ to, when }`). Avec `progressive: true`, un
destinataire ne reçoit que les phases faites et la phase en cours. `POST …/{missionId}/phases/{phaseId}` `{ done }` (orga, ou chef des
destinataires pour la phase en cours), `POST …/{missionId}/report` `{ text, photoIds, position }` (chef), `POST …/{missionId}/remind`
(orga : relance qui n'a pas accusé réception). `objectives` (textes seuls) reste accepté et renvoyé.
Un destinataire accuse réception (`POST …/{missionId}/ack`). `GET /games/{gameId}/missions` : toutes pour l'orga,
celles reçues pour un joueur (jamais un brouillon). Photos : envoyées d'abord par `POST /games/{gameId}/photos`,
puis leurs identifiants dans `photoIds` (8 au plus par bloc).

## Dispositif du groupe (D121)

Tag `orbat`, pour les joueurs (une clé API n'a pas de groupe). `PUT /games/{gameId}/stance`
`{ kind: "sector" | "formation", shape, spacing, axis? }` place le groupe de l'appelant, chef de son unité :
`shape` = `line`, `column`, `wedge` (V inversé), `vee` (V) ou `ell` (L), `null` pour les secteurs ; `spacing` = 5, 10, 15, 20 ou 30 m.
Refus : `NO_POSITION` (position du chef inconnue), `NO_TEAMMATE`. `DELETE` lève le dispositif, `GET` rend
`{ lead, mine }` : celui que je commande (toutes les places) et celui où j'ai une place (la mienne seule).
Socket : `stance:update` (même contenu, à chaque changement) et `stance:alert` (mon chef vient de me placer).
`PATCH /games/{gameId}/members/{membershipId}` `{ individualRole }` change la fonction d'un subordonné.

## Sandbox (D125)

Plan à plusieurs, hors partie. `POST /sandboxes` (`nickname`, `name` facultatif) l'ouvre sans compte et renvoie la session de l'hôte. Les
invitations, les objets de la carte et le temps réel sont ceux d'une partie ; les positions sont refusées et il n'y a pas de replay.

| Route (session joueur) | Effet |
|---|---|
| `PUT /me/sandbox/rights` `{ "blocked": ["drawings"] }` | Options bloquées pour tous les invités (hôte seulement) : `icons`, `drawings`, `photos`, `editOthers`, `plans`, `measure`, `route`, `lineOfSight` |
| `POST /me/sandbox/plan` `{ "objects": [...], "replace": false }` | Ajoute un plan (1000 éléments au plus) → `{ created, skipped }` ; `replace` vide d'abord la carte partagée (hôte seulement) |
| `POST /me/quick-game/end` | Ferme le sandbox (hôte) ; il est effacé quelques minutes après |

Depuis une partie ouverte, en cours ou en pause (D126), avec la session du joueur dans la partie :

| Route | Effet |
|---|---|
| `GET /me/sandboxes` | Sandbox de la partie ouverts par le joueur ou auxquels il est invité |
| `POST /me/sandboxes` `{ "name", "membershipIds": [] }` | En ouvre un et invite des membres de son équipe → session du sandbox |
| `POST /me/sandboxes/{sandboxId}/open` | Entre dans un sandbox où l'on est invité → session du sandbox |
| `POST /me/sandbox/members` `{ "membershipIds": [] }` | Avec la session du sandbox (créateur) : invite d'autres membres |

Les invités reçoivent `sandbox:invited` sur la connexion temps réel de la partie. `profile.game.parentId` désigne la partie d'origine.

Fichier de plan : `{ "format": "bse-maplink-plan", "version": 1, "name", "savedAt", "objects": [{ "kind", "geometry", "style", "label", "comment" }] }`.

## Terrains enregistrés (D96)

Tag `terrains` (droit `games`), comptes orga seulement. `POST /games/{gameId}/terrains` `{ name, terrainId? }`
enregistre la partie (nouveau terrain, ou par-dessus `terrainId`) ; `GET /terrains` liste, `GET /terrains/{id}` donne
le contenu (export), `POST /terrains` `{ name, data }` importe, `DELETE /terrains/{id}` supprime.
`POST /games/{gameId}/terrain` `{ terrainId }` charge un terrain dans une partie en brouillon (409 sinon) et renvoie
ce qui a été créé et la liste de ce qui a été laissé de côté (`skipped`).

## Signalements (D108)

Tag `signalements` (droit `messages`). `POST /games/{gameId}/reports` `{ kind: 'message' | 'object' | 'player', targetId,
reason: 'offensive' | 'harassment' | 'inappropriate' | 'spam' | 'other', comment? }` : un joueur (ou l'orga) signale ce
qu'il voit (404 sinon). `GET /games/{gameId}/reports` : tous, pour l'orga. `POST /games/{gameId}/reports/{reportId}/resolve`
`{ action: 'removed' | 'player_removed' | 'dismissed' }` : retirer le contenu, retirer son auteur de la partie ou classer.
Événement temps réel `report:new` (nouveau ou traité), aux orgas seulement. Textes publiés filtrés par le serveur
(`cleanText`). Suppression d'un compte orga : `DELETE /auth/me` `{ password }` (comptes humains seulement).
