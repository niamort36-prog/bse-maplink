import { OVERLAY_MAX_BYTES, OVERLAY_MAX_SIDE, type OverlayCrop } from '@bse/shared';
import { apiBase, type Identity } from '../api/client';
import { useSession } from '../state/session';
import { usePlayerSession } from '../state/playerSession';
import { fitWithin } from '../objects/photos';

/*
 * Images superposées (D100) côté appareil : réduction avant l'envoi, chargement
 * (gardé pour le hors-ligne dans le cache `bse-overlays`) et recadrage dessiné ici.
 */

/** Nom repris par `leave()` de la session joueur, qui l'efface. */
export const OVERLAY_CACHE = 'bse-overlays';

export interface PreparedOverlay {
  base64: string;
  width: number;
  height: number;
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('image'))), type, quality));
}

async function toBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Image choisie → au plus 4096 px de côté et 4 Mo. Un PNG ou un WebP reste en PNG
 * (transparence d'un croquis ou d'un plan détouré) s'il tient ; sinon JPEG, réduit au besoin.
 */
export async function prepareOverlay(file: File): Promise<PreparedOverlay> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d')!;
    const keepAlpha = file.type === 'image/png' || file.type === 'image/webp' || file.type === 'image/gif';
    for (const side of [OVERLAY_MAX_SIDE, 3072, 2048, 1536]) {
      const { w, h } = fitWithin(bitmap.width, bitmap.height, side);
      canvas.width = w;
      canvas.height = h;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      const tries: Array<[string, number | undefined]> = keepAlpha ? [['image/png', undefined], ['image/jpeg', 0.85]] : [['image/jpeg', 0.85], ['image/jpeg', 0.7]];
      for (const [type, q] of tries) {
        const blob = await toBlob(canvas, type, q);
        if (blob.size <= OVERLAY_MAX_BYTES) return { base64: await toBase64(blob), width: w, height: h };
      }
    }
    throw new Error('Image trop lourde');
  } finally {
    bitmap.close();
  }
}

const loaded = new Map<string, Promise<Blob | null>>();
const imageUrl = (gameId: string, id: string) => `${apiBase()}/api/v1/games/${gameId}/overlays/${id}/image`;

async function openCache(): Promise<Cache | null> {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(OVERLAY_CACHE);
  } catch {
    return null;
  }
}

/** L'image telle qu'envoyée : réseau d'abord une fois, puis gardée (elle ne change jamais). */
export function overlayImage(gameId: string, id: string, as: Identity): Promise<Blob | null> {
  const key = `${gameId}/${id}`;
  let p = loaded.get(key);
  if (!p) {
    p = (async () => {
      const url = imageUrl(gameId, id);
      const cache = await openCache();
      const hit = await cache?.match(url).catch(() => undefined);
      if (hit) return hit.blob();
      const token = as === 'orga' ? useSession.getState().token : usePlayerSession.getState().token;
      const res = await fetch(url, { headers: token ? { authorization: `Bearer ${token}` } : {} }).catch(() => null);
      if (!res?.ok) {
        setTimeout(() => loaded.delete(key), 30_000);
        return null;
      }
      await cache?.put(url, res.clone()).catch(() => undefined);
      return res.blob();
    })();
    loaded.set(key, p);
  }
  return p;
}

/** Image déjà envoyée par cet appareil : pas besoin de la retélécharger. */
export function rememberOverlayImage(gameId: string, id: string, base64: string, mime: string): void {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  loaded.set(`${gameId}/${id}`, Promise.resolve(new Blob([bytes], { type: mime })));
}

const cropped = new Map<string, Promise<string | null>>();

/** Adresse locale (blob:) de la partie gardée de l'image ; l'image entière sans recadrage. */
export function croppedOverlayUrl(gameId: string, id: string, crop: OverlayCrop, as: Identity): Promise<string | null> {
  const key = `${gameId}/${id}/${crop.x.toFixed(4)},${crop.y.toFixed(4)},${crop.w.toFixed(4)},${crop.h.toFixed(4)}`;
  let p = cropped.get(key);
  if (!p) {
    p = (async () => {
      const blob = await overlayImage(gameId, id, as);
      if (!blob) {
        cropped.delete(key);
        return null;
      }
      const full = crop.x <= 0 && crop.y <= 0 && crop.w >= 1 && crop.h >= 1;
      if (full) return URL.createObjectURL(blob);
      const bitmap = await createImageBitmap(blob);
      try {
        const sx = Math.round(crop.x * bitmap.width);
        const sy = Math.round(crop.y * bitmap.height);
        const sw = Math.max(1, Math.round(crop.w * bitmap.width));
        const sh = Math.max(1, Math.round(crop.h * bitmap.height));
        const canvas = document.createElement('canvas');
        canvas.width = sw;
        canvas.height = sh;
        canvas.getContext('2d')!.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
        return URL.createObjectURL(await toBlob(canvas, 'image/png'));
      } finally {
        bitmap.close();
      }
    })();
    cropped.set(key, p);
  }
  return p;
}
