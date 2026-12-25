import { existsSync } from 'node:fs';
import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Apps Android (D66) et iPhone (D67) : la web app emballée par Capacitor. Le code
 * web est embarqué (démarrage hors ligne) puis remplacé par la dernière version
 * publiée sur le site (platform/appUpdate.ts) ; seul un changement natif repasse
 * par le Play Store. Sur iPhone (D107), pas de mise à jour depuis le site : Apple la refuse
 * (règle 2.5.2) ; chaque version passe par TestFlight / l'App Store.
 */

/**
 * Plugins de l'app iPhone : tous ceux du projet, sauf le module de mise à jour depuis le site
 * (@capgo/capacitor-updater), refusé par Apple (D107). Un nouveau plugin doit être ajouté ici,
 * sinon il manque à l'app iPhone (un test le vérifie).
 */
export const IOS_PLUGINS = [
  '@capacitor-community/background-geolocation',
  '@capacitor-community/bluetooth-le',
  '@capacitor-community/keep-awake',
  '@capacitor/app',
  '@capacitor/device',
  '@capacitor/filesystem',
  '@capacitor/haptics',
  '@capacitor/local-notifications',
  '@capacitor/push-notifications',
  '@capacitor/share',
];
/**
 * Android : les mêmes, plus la mise à jour depuis le site. Notifications app fermée (D144) seulement si le fichier
 * Firebase est là : sans lui, le module ferait planter l'app à la première inscription.
 */
export const ANDROID_PLUGINS = [...IOS_PLUGINS, '@capgo/capacitor-updater'].filter((p) => p !== '@capacitor/push-notifications' || existsSync('android/app/google-services.json'));
const config: CapacitorConfig = {
  appId: 'fr.bravosierraevents.maplink',
  appName: 'BSE MapLink',
  // Build « native » de Vite : base « / », sans le chemin GitHub Pages.
  webDir: 'dist-native',
  server: {
    // BSE Médical (D103) : le bouton médical l'ouvre dans l'app même, qui revient ensuite
    // sur https://localhost (Android) ou capacitor://localhost (iPhone).
    allowNavigation: ['project-bsm-7d32c.web.app'],
  },
  ios: { includePlugins: IOS_PLUGINS },
  android: {
    includePlugins: ANDROID_PLUGINS,
    // Sans le pont historique, Android coupe les positions au bout de 5 min en arrière-plan
    // (@capacitor-community/background-geolocation).
    useLegacyBridge: true,
  },
  plugins: {
    // Fond sombre : icônes claires dans les barres d'Android.
    SystemBars: { style: 'DARK' },
    CapacitorUpdater: {
      // Mises à jour pilotées par l'app elle-même depuis le site : aucun service tiers.
      autoUpdate: false,
      updateUrl: '',
      statsUrl: '',
      channelUrl: '',
      appReadyTimeout: 15000,
      autoDeletePrevious: true,
      // HTTPS seul (GitHub Pages). BSE_UPDATE_HTTP=1 : essai local d'une mise à jour servie
      // en HTTP depuis le PC (docs/ANDROID.md) ; jamais posé par la CI.
      httpsOnly: process.env.BSE_UPDATE_HTTP !== '1',
    },
    // Choix du module Meshtastic (D73).
    BluetoothLe: {
      displayStrings: { scanning: 'Recherche des modules…', cancel: 'Annuler', availableDevices: 'Modules à portée', noDeviceFound: 'Aucun module trouvé' },
    },
    // App à l'écran : elle affiche elle-même ce qu'elle reçoit.
    PushNotifications: { presentationOptions: [] },
    LocalNotifications: {
      smallIcon: 'ic_stat_bse',
      iconColor: '#C9A23A',
    },
  },
};

export default config;
