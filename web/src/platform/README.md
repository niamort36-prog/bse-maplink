# Plateforme

Seul endroit où l'app appelle les API matérielles du navigateur
(géolocalisation, wake lock, vibration, notifications, enregistrement de
fichiers). Dans l'app Android (Capacitor, DECISIONS D66), `isNative` est vrai
et ces fichiers passent par les plugins natifs ; le reste de l'app ne change
pas.

- `geolocation.ts` : GPS ; sur Android, suivi écran éteint avec notification.
- `nativeHttp.ts` : envoi de position app en arrière-plan (réseau natif).
- `notify.ts`, `wakeLock.ts` : notifications, vibrations, écran allumé.
- `files.ts` : téléchargement (web) ou menu Partager (Android).
- `appUpdate.ts` : mise à jour de l'app Android depuis le site.
- `meshRadio.ts` : liaison Bluetooth avec un module Meshtastic (D73), Web Bluetooth ou plugin natif.
