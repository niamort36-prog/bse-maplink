/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { isTileRequest, OFFLINE_TILE_CACHE, RUNTIME_TILE_CACHE } from './offline/tiles';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

/**
 * Service worker (§7, hors-ligne) : l'application elle-même en précache (site
 * web seulement), et les tuiles de carte servies depuis le cache d'abord. L'API et le temps
 * réel ne passent jamais par ici.
 */
self.skipWaiting();
clientsClaim();

/**
 * App Android (D66, origine https://localhost) : les fichiers de l'app sont sur
 * le téléphone et changent à chaque mise à jour ; les garder en précache ferait
 * servir une ancienne page qui réclame des fichiers disparus. Là-bas, le
 * service worker ne garde que les tuiles.
 */
const nativeApp = self.location.origin === 'https://localhost';
if (nativeApp) {
  self.addEventListener('activate', (event) => {
    event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('workbox-precache')).map((k) => caches.delete(k)))));
  });
} else {
  cleanupOutdatedCaches();
  precacheAndRoute(self.__WB_MANIFEST);
  const base = import.meta.env.BASE_URL;
  registerRoute(new NavigationRoute(createHandlerBoundToURL(`${base}index.html`), { denylist: [/^\/api\//, /^\/realtime/] }));
}

const runtime = new CacheFirst({
  cacheName: RUNTIME_TILE_CACHE,
  plugins: [new ExpirationPlugin({ maxEntries: 3_000, maxAgeSeconds: 30 * 24 * 3600, purgeOnQuotaError: true })],
});

// Tuiles : d'abord la zone téléchargée exprès, puis celles déjà vues, puis le réseau.
registerRoute(
  ({ url }) => isTileRequest(url),
  async (options) => {
    const saved = await caches.open(OFFLINE_TILE_CACHE).then((c) => c.match(options.request));
    return saved ?? runtime.handle(options);
  },
);

/** Notification app fermée (D144) : le message chiffré du serveur, affiché même sans page ouverte. */
self.addEventListener('push', (event) => {
  const { title, body, tag } = event.data?.json() as { title: string; body: string; tag: string };
  event.waitUntil(
    (async () => {
      // La page cachée l'a peut-être déjà affichée : on la remplace sans sonner une seconde fois.
      const shown = await self.registration.getNotifications({ tag });
      const renotify = !shown.some((n) => n.body === body);
      await self.registration.showNotification(title, { body, tag, renotify, icon: `${import.meta.env.BASE_URL}app-icon.svg` } as NotificationOptions);
    })(),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    (async () => {
      const [page] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      if (page) await page.focus();
      else await self.clients.openWindow(`${import.meta.env.BASE_URL}app`);
    })(),
  );
});
