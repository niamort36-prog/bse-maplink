import { Capacitor } from '@capacitor/core';

/** Vrai dans les apps Android (D66) et iPhone (D67) emballées par Capacitor, faux dans le navigateur. */
export const isNative = Capacitor.isNativePlatform();

/** Vrai dans l'app iPhone (D67) : pas de notification permanente ni de service worker. */
export const isIos = isNative && Capacitor.getPlatform() === 'ios';
