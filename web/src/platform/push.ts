/**
 * Notifications app fermée (D144) : demande au téléphone ou au navigateur l'adresse où le joindre. Dans les apps,
 * jeton Firebase (Android) ou Apple (iPhone) ; sur le site, Web Push par le service worker (sw.ts).
 */
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { PushNotifications } from '@capacitor/push-notifications';
import type { PushTarget } from '@bse/shared';
import { isNative } from './native';

/** Ce que l'appareil fournit, sans la liste des joueurs bloqués. */
type Device = PushTarget extends infer T ? (T extends unknown ? Omit<T, 'blocked'> : never) : never;

/** App installée avant D144, ou construite sans Firebase : le module n'y est pas. */
const nativePush = () => isNative && Capacitor.isPluginAvailable('PushNotifications');

async function nativeDevice(): Promise<Device | null> {
  const platform = Capacitor.getPlatform() === 'ios' ? ('ios' as const) : ('android' as const);
  // Android : canal « important », sinon la notification arrive sans son ni bandeau.
  if (platform === 'android') await PushNotifications.createChannel({ id: 'game', name: 'Alertes de partie', importance: 5, vibration: true });
  const handles: PluginListenerHandle[] = [];
  try {
    return await new Promise<Device | null>((resolve) => {
      window.setTimeout(() => resolve(null), 20_000);
      void (async () => {
        handles.push(await PushNotifications.addListener('registration', ({ value }) => resolve({ platform, token: value })));
        handles.push(await PushNotifications.addListener('registrationError', () => resolve(null)));
        await PushNotifications.register();
      })().catch(() => resolve(null));
    });
  } finally {
    for (const h of handles) void h.remove();
  }
}

const bytes = (b64url: string) => Uint8Array.from(atob(b64url.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function webDevice(vapidKey: () => Promise<string>): Promise<Device | null> {
  // iPhone : seulement pour le site ajouté à l'écran d'accueil.
  const reg = await navigator.serviceWorker?.getRegistration();
  if (!reg?.pushManager || Notification.permission !== 'granted') return null;
  const key = bytes(await vapidKey());
  let sub = await reg.pushManager.getSubscription();
  // Abonnement pris avec un autre serveur : il ne vaut rien pour celui-ci.
  const old = sub?.options.applicationServerKey;
  if (sub && old && String(new Uint8Array(old)) !== String(key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const { endpoint, keys } = sub.toJSON();
  return endpoint && keys?.p256dh && keys.auth ? { platform: 'web', token: endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } } : null;
}

/** null : pas de notification app fermée sur cet appareil. */
export const pushDevice = (vapidKey: () => Promise<string>): Promise<Device | null> => (nativePush() ? nativeDevice() : isNative ? Promise.resolve(null) : webDevice(vapidKey));
