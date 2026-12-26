import { addProtocol } from 'maplibre-gl';
import { isIos } from '../platform/native';
import { networkUrl, OFFLINE_TILE_CACHE, RUNTIME_TILE_CACHE, TILE_PROTOCOL } from './tiles';

/*
 * Tuiles hors ligne sans service worker (§7, D67). Sur iPhone, l'app Capacitor
 * (origine capacitor://localhost) n'a pas de service worker : la carte demande
 * alors ses tuiles par ce protocole, qui fait le même travail que sw.ts —
 * d'abord la zone téléchargée exprès, puis les tuiles déjà vues, puis le réseau.
 * Les caches et leurs clés (adresses https) sont les mêmes : le panneau
 * « Cartes hors ligne » ne change pas.
 */

const RUNTIME_MAX = 3_000;

/** Vrai dans l'app iPhone ; `localStorage['bse.tileProtocol'] = '1'` le force (essai dans un navigateur). */
export const tileProtocolEnabled =
  isIos || (typeof localStorage !== 'undefined' && localStorage.getItem('bse.tileProtocol') === '1');

let puts = 0;

async function trimRuntime(cache: Cache): Promise<void> {
  const keys = await cache.keys();
  // Les plus anciennes d'abord (ordre d'insertion) : même plafond que le service worker.
  await Promise.all(keys.slice(0, Math.max(0, keys.length - RUNTIME_MAX)).map((k) => cache.delete(k)));
}

/** Tuile gardée sur l'appareil, sinon prise sur le réseau. */
export async function fetchTile(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  const withCache = typeof caches !== 'undefined';
  if (withCache) {
    const saved = (await caches.open(OFFLINE_TILE_CACHE).then((c) => c.match(url))) ?? (await caches.open(RUNTIME_TILE_CACHE).then((c) => c.match(url)));
    if (saved) return saved.arrayBuffer();
  }
  const res = await fetch(url, { signal, mode: 'cors' });
  if (!res.ok) throw new Error(`Tuile ${res.status}`); // 404 hors couverture (ombrage) : normal
  if (withCache) {
    const cache = await caches.open(RUNTIME_TILE_CACHE);
    await cache.put(url, res.clone()).catch(() => {});
    if (++puts % 200 === 0) void trimRuntime(cache).catch(() => {});
  }
  return res.arrayBuffer();
}

let registered = false;

/** À appeler une fois, avant de créer une carte. Sans effet hors de l'app iPhone. */
export function registerTileProtocol(): void {
  if (!tileProtocolEnabled || registered) return;
  registered = true;
  addProtocol(TILE_PROTOCOL, async (params, abort) => ({ data: await fetchTile(networkUrl(params.url), abort.signal) }));
}
