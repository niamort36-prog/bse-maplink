/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';
import { ExpirationPlugin } from 'workbox-expiration';
import { isTileRequest, OFFLINE_TILE_CACHE, RUNTIME_TILE_CACHE } from './offline/tiles';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: Array<{ url: string; revision: string | null }> };

/**
 * Service worker (§7, hors-ligne) : l'application elle-même en précache, et
 * les tuiles de carte servies depuis le cache d'abord. L'API et le temps
 * réel ne passent jamais par ici.
 */
self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

const base = import.meta.env.BASE_URL;
registerRoute(new NavigationRoute(createHandlerBoundToURL(`${base}index.html`), { denylist: [/^\/api\//, /^\/realtime/] }));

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
