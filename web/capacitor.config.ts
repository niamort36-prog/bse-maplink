import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Apps Android (D66) et iPhone (D67) : la web app emballée par Capacitor. Le code
 * web est embarqué (démarrage hors ligne) puis remplacé par la dernière version
 * publiée sur le site (platform/appUpdate.ts) ; seul un changement natif repasse
 * par le Play Store ou TestFlight / App Store.
 */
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
  android: {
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
    LocalNotifications: {
      smallIcon: 'ic_stat_bse',
      iconColor: '#C9A23A',
    },
  },
};

export default config;
