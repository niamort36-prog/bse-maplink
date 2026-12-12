import { Capacitor } from '@capacitor/core';

/** Vrai dans l'app Android (Capacitor, D66), faux dans le navigateur. */
export const isNative = Capacitor.isNativePlatform();
