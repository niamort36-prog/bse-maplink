# App Android (Play Store)

L'app Android est la même app web, emballée avec Capacitor (DECISIONS D66).
Elle ajoute : position envoyée écran éteint (notification « Partie en cours »),
notifications natives, écran allumé, enregistrement des photos et exports par
le menu Partager. Pour l'iPhone, voir [IOS.md](IOS.md).

## Mises à jour : quand faut-il passer par le Play Store ?

**Presque jamais.** À chaque poussée sur `main`, la CI publie sur le site la
nouvelle version web de l'app (`native/version.json` + un zip). L'app installée
la télécharge d'elle-même et l'installe à l'ouverture suivante, jamais pendant
une partie. Les joueurs n'ont rien à faire.

Un nouvel envoi au Play Store n'est nécessaire que si le **code natif** change :
nouveau plugin Capacitor, nouvelle permission Android, mise à jour de Capacitor.
Dans ce cas :

1. Monter `versionCode` (et `versionName`) dans `web/native.json`.
2. Pousser sur `main` : la CI construit le nouveau bundle signé
   (`bse-maplink.aab`, dans les artefacts « android » de l'exécution).
3. L'envoyer dans la Play Console (Production → Créer une release).

Les versions web publiées ensuite ne s'installent que sur les apps qui ont au moins
`minNative` de `web/native.json` (à défaut, le `versionCode`) : une app restée ancienne
attend la mise à jour du Play Store au lieu de recevoir un code qu'elle ne saurait pas
faire tourner. Si le nouveau code web sait se passer du nouveau natif (plugin absent
détecté par `Capacitor.isPluginAvailable`, option ignorée), laisser `minNative` à
l'ancienne valeur : les apps pas encore mises à jour continuent de recevoir le web.

Plugins modifiés : `patches/` (patch-package, appliqué à chaque `npm install`). Ex. D106 :
cadence du GPS réglable dans `@capacitor-community/background-geolocation`.

## Première publication (une seule fois)

### 1. Clé de signature

Google exige que chaque envoi soit signé par la même clé d'envoi. Elle se crée
une fois, sur le PC du propriétaire :

```powershell
& "$env:JAVA_HOME\bin\keytool" -genkeypair -v -keystore bse-upload.jks -alias bse -keyalg RSA -keysize 2048 -validity 10000
```

Garder `bse-upload.jks` et ses mots de passe **hors du dépôt**, dans un endroit
sauvegardé (gestionnaire de mots de passe). Si elle est perdue, Google permet
d'en déclarer une nouvelle (Play App Signing), mais c'est une démarche.

Puis, dans GitHub → Settings → Secrets and variables → Actions, créer les
secrets :

| Secret | Valeur |
|---|---|
| `BSE_KEYSTORE_BASE64` | le fichier en base64 : `[Convert]::ToBase64String([IO.File]::ReadAllBytes("bse-upload.jks"))` |
| `BSE_KEYSTORE_PASSWORD` | mot de passe du fichier |
| `BSE_KEY_ALIAS` | `bse` |
| `BSE_KEY_PASSWORD` | mot de passe de la clé |

Sans ces secrets, la CI ne construit qu'un APK de test (`bse-maplink-test.apk`).
Avec eux, elle produit `bse-maplink.aab` (Play Store) et `bse-maplink.apk`, ce
dernier aussi publié sur le site (`/android/bse-maplink.apk`) pour installer sans
le Play Store.

### 2. Compte Play Console

- https://play.google.com/console : compte développeur, 25 $ une fois.
  Compte « Organisation » si l'association a un numéro (D-U-N-S), sinon
  « Personnel ».
- **Compte personnel créé après novembre 2023** : Google impose un test fermé
  avec **au moins 12 testeurs pendant 14 jours** avant la mise en production.
  Les membres de l'association font l'affaire : ils s'inscrivent avec leur
  compte Google via le lien du test fermé et gardent l'app installée.

### 3. Fiche de l'app

- Nom : BSE MapLink. Identifiant : `fr.bravosierraevents.maplink` (définitif).
- Icône 512 × 512 et image de présentation 1024 × 500 : `web/native-assets/`.
- Captures d'écran du téléphone (au moins 2) : carte, chat, ORBAT.
- Catégorie : Sports (ou Outils).
- Règles de confidentialité :
  https://niamort36-prog.github.io/bse-maplink/confidentialite

### 4. Questionnaires de la Play Console

- **Sécurité des données** :
  - Position précise : collectée, partagée avec l'équipe et les organisateurs
    de la partie, nécessaire au fonctionnement, non vendue, pas de publicité.
  - Pseudo (« nom ») : collecté, même usage.
  - Photos (si un joueur en pose sur la carte) : collectées, même usage.
  - Messages du chat : collectés, même usage.
  - Données chiffrées en transit (HTTPS) : oui. Suppression : sur demande à
    l'organisateur de la partie.
- **Service de premier plan** (`FOREGROUND_SERVICE_LOCATION`) : déclarer
  « Localisation » ; justification : « Pendant une partie d'airsoft, la position
  du joueur est partagée en continu avec son équipe, y compris écran verrouillé.
  Le suivi démarre quand le joueur rejoint une partie, est signalé par une
  notification permanente, et s'arrête quand il la quitte. » Google demande une
  **courte vidéo** (téléphone filmé ou capture d'écran) : rejoindre une partie →
  écran d'information → autorisation → notification « Partie en cours ».
- **Position en arrière-plan** : l'app ne la demande **pas**
  (pas d'ACCESS_BACKGROUND_LOCATION) ; le service de premier plan suffit.
- Classification du contenu : pas de violence réelle (jeu de stratégie et
  communication), public 12+ conseillé.
- Public cible : adultes ; pas destinée aux enfants.

## Notifications app fermée (D144)

Elles demandent `web/android/app/google-services.json` (docs/DEPLOY.md). Sans ce fichier, l'app se construit sans le module.
Dans la Play Console, « Sécurité des données » : ajouter « Identifiants de l'appareil » (jeton de notification), pour le fonctionnement de l'app.

## Construire en local

Pré-requis : JDK 21, SDK Android (plateforme 36+), Node 24 pour la CLI
Capacitor (le reste du dépôt tourne sous Node 22, `npm run android:sync`
appelle `npx -y node@24` tout seul).

```powershell
cd web
npm run android:sync          # build web (mode native) + copie dans web/android
cd android
.\gradlew.bat assembleDebug   # APK de test : app\build\outputs\apk\debug
```

Gradle doit tourner dans un terminal normal. Signé en local : poser
`BSE_KEYSTORE_FILE`, `BSE_KEYSTORE_PASSWORD`, `BSE_KEY_ALIAS`, `BSE_KEY_PASSWORD`,
puis `.\gradlew.bat bundleRelease`.

### Essai dans l'émulateur contre l'API du PC

L'émulateur ne joint pas toujours `10.0.2.2` (pare-feu) : passer par
`adb reverse`, et viser `http://localhost:3000` (HTTP simple accepté seulement
par les builds de test, `src/debug/AndroidManifest.xml`).

```powershell
adb reverse tcp:3000 tcp:3000
$env:VITE_API_URL = 'http://localhost:3000'; npm run android:sync
```

Essai d'une mise à jour : construire l'app avec `VITE_APP_VERSION=v1`,
`VITE_UPDATE_URL=http://localhost:8099/version.json` et `BSE_UPDATE_HTTP=1`
(le module de mise à jour n'accepte sinon que le HTTPS), puis servir sur le
port 8099 (`adb reverse tcp:8099 tcp:8099`) un `version.json`
`{ version, url, checksum (SHA-256 du zip), minNative }` et le zip de
`dist-native` construit avec `VITE_APP_VERSION=v2`.

Inspecter la WebView : `chrome://inspect` sur le PC (builds de test seulement).
