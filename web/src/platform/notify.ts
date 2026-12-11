/**
 * Notifications et vibration (§4.8). Seul fichier qui y touche : le jour où
 * l'app passe sous Capacitor, on branche ici les notifications natives.
 */

export function vibrate(pattern: number | number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* non pris en charge : sans importance */
  }
}

export function notificationsSupported(): boolean {
  return typeof Notification !== 'undefined';
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return notificationsSupported() ? Notification.permission : 'unsupported';
}

/** À appeler sur un geste de l'utilisateur (les navigateurs l'exigent). */
export async function requestNotifications(): Promise<NotificationPermission | 'unsupported'> {
  if (!notificationsSupported()) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

/**
 * Notification système, seulement quand l'app n'est pas au premier plan (au
 * premier plan, le badge et la vibration suffisent). Passe par le service
 * worker quand il existe : c'est la seule voie sur Android.
 */
export async function notify(title: string, body: string, tag: string): Promise<void> {
  if (!notificationsSupported() || Notification.permission !== 'granted' || document.visibilityState === 'visible') return;
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification(title, { body, tag, icon: `${import.meta.env.BASE_URL}app-icon.svg` });
    else new Notification(title, { body, tag });
  } catch {
    /* refusée par le navigateur : le badge reste */
  }
}
