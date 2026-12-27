# App iPhone (TestFlight, puis App Store)

L'app iPhone est la même app web que l'app Android, emballée avec Capacitor
(DECISIONS D67). Elle ajoute : position envoyée écran éteint (indicateur de
position bleu d'iOS), notifications natives, écran allumé, enregistrement des
photos et exports par le menu Partager, cartes hors ligne.

**Pas besoin de Mac** : l'app est construite par GitHub sur une machine macOS
(workflow `.github/workflows/ios.yml`, gratuit pour un dépôt public).

## Mises à jour : quand faut-il un nouveau build TestFlight ?

**À chaque version que les testeurs doivent recevoir** (D107). Contrairement à
l'app Android, l'app iPhone **ne se met pas à jour depuis le site** : Apple refuse
tout code capable de changer l'app après sa vérification (règle 2.5.2, refus du
20/12/2026). Le module de mise à jour (`@capgo/capacitor-updater`) n'est donc pas
embarqué sur iPhone (`ios.includePlugins`, `web/capacitor.config.ts`), et la CI
échoue s'il y revient.

Pour livrer : lancer l'envoi (voir « Envoyer un build ») ; le numéro de build monte
seul. Si le **code natif** change (nouveau plugin, permission, mise à jour de
Capacitor), monter aussi `versionCode` et `versionName` dans `web/native.json`, et
ajouter tout nouveau plugin à `IOS_PLUGINS` (un test le vérifie).

## Règles d'Apple à respecter

Source : https://developer.apple.com/app-store/review/guidelines/ (lue le 20/12/2026). Chaque changement est
vérifié contre cette liste (résumé dans CLAUDE.md) ; l'état ci-dessous se tient à jour.

| Règle | Exigence | État de MapLink |
|---|---|---|
| 2.5.2 | Aucun code téléchargé qui ajoute ou change une fonction | ✅ mise à jour depuis le site retirée sur iPhone (D107), contrôlée par la CI |
| 2.1 | Build complet ; de quoi tester sans compte (lien d'invitation, QR) ; serveur en ligne pendant la vérification | ✅ partie de démonstration + lien dans les notes ; garder l'API allumée |
| 2.3 | Notes de vérification précises, captures de l'app en usage, métadonnées 4+ | à faire à chaque envoi |
| 2.5.4, 5.1.5 | Arrière-plan seulement pour son usage (position) ; position annoncée et consentie | ✅ annonce au premier lancement, suivi seulement en partie ; justifier le Bluetooth dans les notes |
| 2.5.14 | Caméra avec accord et indication visible | ✅ scan à l'initiative du joueur |
| 2.5.19 | Pas de fonction cachée | ✅ |
| 4.2 | Plus qu'un site emballé | ✅ écran éteint, Bluetooth, notifications, hors ligne |
| 4.7 | App web tierce ouverte dans l'app : pas d'accès natif ni de permission partagée | ✅ BSE Médical : simple page, aucun plugin |
| 5.1.1(i), 5.1.2 | Règles de confidentialité dans l'app et l'App Store, partage avec des tiers déclaré | ✅ `/confidentialite` ; ajouter chaque nouveau connecteur. Discord (Commandant IA, facultatif) y figure : seuls les textes de l'IA y partent, jamais le chat, les noms ni les positions des joueurs, et rien ne part de l'app elle-même |
| 5.1.1(v) | « Si l'app permet de créer un compte, elle doit permettre de le supprimer dans l'app » | ✅ console → « Supprimer mon compte » (D108) |
| 1.2 | Contenus des joueurs : filtrage, signalement, blocage, contact publié | ✅ filtre serveur, signalement → orga, blocage sur l'appareil, contact dans les réglages (D108) |
| 1.5 | Moyen de contact dans l'app et l'URL d'assistance | ✅ « Contact et signalements » dans les réglages ; URL d'assistance = site de l'éditeur |
| 3.1 | Fonction payante = achat intégré Apple, jamais par QR ou clé | sans objet (app gratuite) |
| 4.8 | Connexion Google / Facebook → proposer une option équivalente (ex. Apple) | sans objet (pas de connexion tierce) |

Bouton « Démo » de l'accueil (D110) : dire dans les notes que ce sont des visites guidées d'une app complète, pas une
version d'essai (règle 2.2).

Sandbox (D125) : dire dans les notes que l'entrée ouvre un plan partagé, sans position ni replay, et comment l'ouvrir (aucun compte).
Sandbox d'une partie (D126) : menu ☰ → « Sandbox » dans une partie ouverte ; la position continue d'aller à la partie (déjà annoncée).
Mes parties (D128) : accueil → « Mes parties » ; le replay d'une partie finie montre les deux équipes, sans compte ; il ne s'enregistre que sur l'appareil.
Notifications app fermée (D144) : messages, ordres, arrêt de jeu et alertes de zone de la partie ; jamais de publicité, l'app marche sans (règle 4.5.4).
Arrêt de jeu (D142) : console → Direct → « Arrêt de jeu » ; message de sécurité en plein écran chez les joueurs, retiré par « Bien reçu ».
Alerte à l'orga (D163) : réglages de la carte → « Disposition de l'écran » → triangle rouge sur l'écran de la carte ; message à l'orga
de la partie avec la position si le joueur le veut ; la fenêtre rappelle d'appeler d'abord le 112, l'app ne remplace pas les secours.
Annonces vocales (D170) : réglages de la carte → « Annonces vocales » ; la voix de l'iPhone lit messages et marqueurs, app ouverte ; aucun micro, rien n'est envoyé.
Mot de passe oublié (D141) : console → « Mot de passe oublié ? » ; lien par e-mail.
Carte en PDF (D127) : crayon du sandbox → « Imprimer la carte » → « Télécharger le PDF » (menu de partage).

Notes de vérification : signaler le filtre, le signalement (drapeau à côté d'un message) et la suppression du compte
(console, en bas) au vérificateur. Bandeau d'état (D134) : la boussole sert à afficher l'azimut, rien n'est envoyé.

## Première mise en place (une seule fois)

### 1. Compte Apple Developer

- https://developer.apple.com/programs/ : 99 $ par an.
- Compte **personnel** (nom du propriétaire affiché sur l'App Store) ou
  **organisation** (nom de l'association, exige un numéro D-U-N-S, gratuit mais
  quelques jours d'attente).
- Noter le **Team ID** (10 caractères) : developer.apple.com → Account →
  Membership details.

### 2. Déclarer l'app

1. developer.apple.com → Certificates, Identifiers & Profiles → Identifiers →
   **+** → App IDs → App. Bundle ID explicite : `fr.bravosierraevents.maplink`.
   Cocher **Push Notifications** (D144).
2. https://appstoreconnect.apple.com → Apps → **+** → Nouvelle app : plateforme
   iOS, nom « BSE MapLink », langue principale Français, bundle ID ci-dessus,
   SKU libre (ex. `bse-maplink`).

### 3. Clé API pour la CI

App Store Connect → Users and Access → Integrations → App Store Connect API →
Team Keys → **+** :

- nom : `GitHub CI`, accès : **Admin** (nécessaire pour que Xcode crée tout
  seul le certificat de distribution géré par Apple) ;
- télécharger le fichier `AuthKey_XXXXXXXXXX.p8` (**une seule fois possible**) ;
- noter le **Key ID** et l'**Issuer ID** (en haut de la page).

Garder le `.p8` hors du dépôt, dans un endroit sauvegardé. Perdu, il suffit de
révoquer la clé et d'en créer une autre.

Puis dans GitHub → Settings → Secrets and variables → Actions, créer :

| Secret | Valeur |
|---|---|
| `ASC_KEY_ID` | Key ID |
| `ASC_ISSUER_ID` | Issuer ID |
| `ASC_KEY_BASE64` | le fichier en base64 : `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXXXXXXXX.p8"))` |
| `APPLE_TEAM_ID` | Team ID |

## Envoyer un build sur TestFlight

GitHub → Actions → **App iPhone** → **Run workflow** (case « Envoyer cette
version sur TestFlight » cochée) → Run.

Compter 10 à 15 minutes de construction, puis 10 à 30 minutes de traitement
chez Apple avant que le build apparaisse dans App Store Connect → TestFlight.
Au premier build, répondre à la question sur le chiffrement si elle apparaît :
l'app n'utilise que le chiffrement standard (HTTPS) — c'est déjà déclaré dans
Info.plist (`ITSAppUsesNonExemptEncryption = NO`).

Sans case cochée (ou à chaque poussée qui touche le natif), la CI construit
seulement une archive non signée pour vérifier que l'app compile.

## Inviter les testeurs

- **Testeurs internes** (jusqu'à 100, membres du compte App Store Connect) :
  disponibles dès la fin du traitement, sans relecture d'Apple.
- **Testeurs externes** (jusqu'à 10 000, par e-mail ou **lien public**) :
  le premier build passe une relecture « bêta » d'Apple (en général moins de
  48 h). Créer un groupe, y ajouter le build, puis activer le lien public et le
  diffuser aux joueurs.

Les joueurs installent l'app **TestFlight** depuis l'App Store, puis ouvrent le
lien. Un build TestFlight expire après **90 jours** : en relancer un avant (même
sans changement) ou passer à l'App Store.

Renseigner pour la relecture : description courte, adresse de contact, et des
**instructions de test** — l'app ne sert qu'avec une invitation à une partie.
Fournir un QR / lien d'invitation joueur valable plusieurs semaines (console →
partie → Invitations), sinon le relecteur ne voit rien.

## Plus tard : l'App Store

Fiche de l'app dans App Store Connect : captures d'iPhone 6,9" (1320 × 2868) et
6,5", description, mots-clés, catégorie Navigation ou Sports, URL de
confidentialité https://niamort36-prog.github.io/bse-maplink/confidentialite,
questionnaire « App Privacy » :

- **Localisation précise** : collectée, liée à l'utilisateur (pseudo de
  partie), pour la fonctionnalité de l'app, pas de suivi publicitaire.
- **Contenu utilisateur** (messages, photos) : collecté, fonctionnalité de l'app.
- **Identifiants** : jeton de notification de l'appareil (D144), fonctionnalité de l'app ; aucun identifiant publicitaire ; pas de « tracking ».

Points de relecture à anticiper :

- Position en arrière-plan : la relecture vérifie qu'elle sert une fonction
  visible. L'écran d'information affiché avant la demande et la mention dans
  la description suffisent en général.
- Règle 4.2 (« app qui n'est qu'un site ») : l'app apporte la position écran
  éteint, les notifications et le hors ligne ; le dire dans les notes de relecture.

## Ce qui diffère d'Android

- Pas de notification permanente : iOS signale le suivi par l'indicateur bleu.
- Pas de service worker dans l'app : les tuiles hors ligne passent par le
  protocole `bsetile://` (`web/src/offline/tileProtocol.ts`), avec les mêmes
  caches que le site.
- Origine de l'app : `capacitor://localhost`, toujours admise par le CORS de
  l'API.

## Construire ou ouvrir le projet

Sous Windows, `cap sync ios` échoue (liens symboliques) : c'est normal, la CI
le fait sur Mac. Sur un Mac :

```bash
npx -y npm@11 install
npm run build --workspace packages/shared
npm run build:native --workspace web
cd web && npx cap sync ios && npx cap open ios
```
