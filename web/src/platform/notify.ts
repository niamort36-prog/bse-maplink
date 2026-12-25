/**
 * Notifications et vibration (§4.8). Seul fichier qui y touche : dans l'app
 * Android (D66), notifications locales et vibreur natifs ; dans le navigateur,
 * API Notification et service worker.
 */
import { Haptics } from '@capacitor/haptics';
import { LocalNotifications } from '@capacitor/local-notifications';
import { isNative } from './native';

export function vibrate(pattern: number | number[]): void {
  if (isNative) {
    // Le vibreur natif ne prend qu'une durée : on rejoue le motif (vibration, pause, vibration…).
    const steps = Array.isArray(pattern) ? pattern : [pattern];
    let at = 0;
    steps.forEach((ms, i) => {
      if (i % 2 === 0) window.setTimeout(() => void Haptics.vibrate({ duration: ms }).catch(() => {}), at);
      at += ms;
    });
    return;
  }
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* non pris en charge : sans importance */
  }
}

type Permission = NotificationPermission | 'unsupported';

/** État connu de la permission native (lu au démarrage, l'API native est asynchrone). */
let nativePermission: NotificationPermission = 'default';
const fromNative = (s: string): NotificationPermission => (s === 'granted' ? 'granted' : s === 'denied' ? 'denied' : 'default');
const permissionListeners = new Set<(p: Permission) => void>();
const changed = (p: Permission): Permission => {
  for (const l of permissionListeners) l(p);
  return p;
};
/** Prévient quand l'accord est connu ou donné (inscription aux notifications app fermée, D144). */
export function onNotificationPermission(l: (p: Permission) => void): () => void {
  permissionListeners.add(l);
  return () => permissionListeners.delete(l);
}
if (isNative) void LocalNotifications.checkPermissions().then((p) => changed((nativePermission = fromNative(p.display))), () => {});

export function notificationsSupported(): boolean {
  return isNative || typeof Notification !== 'undefined';
}

export function notificationPermission(): Permission {
  if (isNative) return nativePermission;
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

/** À appeler sur un geste de l'utilisateur (les navigateurs l'exigent). */
export async function requestNotifications(): Promise<Permission> {
  if (isNative) {
    nativePermission = fromNative((await LocalNotifications.requestPermissions().catch(() => ({ display: 'denied' }))).display);
    return changed(nativePermission);
  }
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return changed(await Notification.requestPermission());
}

/** Identifiant numérique stable d'une étiquette : une notification par sujet, la nouvelle remplace l'ancienne. */
function tagId(tag: string): number {
  let h = 0;
  for (let i = 0; i < tag.length; i++) h = (h * 31 + tag.charCodeAt(i)) | 0;
  return Math.abs(h) % 2_000_000_000;
}

/**
 * Notification système, seulement quand l'app n'est pas au premier plan (au
 * premier plan, le badge et la vibration suffisent). Dans le navigateur, passe
 * par le service worker quand il existe : c'est la seule voie sur Android.
 */
export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (document.visibilityState === 'visible') return;
  if (isNative) {
    if (nativePermission !== 'granted') return;
    // Affichage immédiat : pas d'« alarme exacte », sinon le plugin ouvre d'abord l'écran
    // « Alarmes et rappels » d'Android (impossible app en arrière-plan : l'appel reste bloqué).
    await LocalNotifications.schedule({ notifications: [{ id: tagId(tag), title, body, isExactNotification: false }] }).catch(() => {});
    return;
  }
  if (!notificationsSupported() || Notification.permission !== 'granted') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: `${import.meta.env.BASE_URL}app-icon.svg` });
    else new Notification(title, { body, tag });
  } catch {
    /* refusée par le navigateur : le badge reste */
  }
}
