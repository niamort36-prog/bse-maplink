import { PHOTO_MAX_BYTES } from '@bse/shared';
import { safeFileName, saveFile } from '../platform/files';
import { api, apiBase, ApiRequestError, type Identity } from '../api/client';
import { useSession } from '../state/session';
import { usePlayerSession } from '../state/playerSession';

/*
 * Photos posées sur la carte (D64). L'appareil réduit l'image et fabrique la
 * vignette lui-même (le serveur ne retouche rien) ; l'affichage passe par la
 * même route que n'importe quel client, avec le jeton de la session.
 */

const FULL_SIDE = 1600;
const THUMB_SIDE = 160;

/** Qui demande : le joueur si c'est sa partie, sinon l'orga (console, replay). */
export function identityFor(gameId: string): Identity {
  const { profile, other } = usePlayerSession.getState();
  return profile?.game.id === gameId ? 'player' : other?.profile.game.id === gameId ? 'waiting' : 'orga';
}

/** Taille réduite pour tenir dans un carré `max` de côté, sans agrandir. Pur. */
export function fitWithin(w: number, h: number, max: number): { w: number; h: number } {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

async function toJpeg(source: ImageBitmap, max: number, quality: number, square = false): Promise<Blob> {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  if (square) {
    // Vignette carrée : on garde le centre de l'image.
    const side = Math.min(source.width, source.height);
    canvas.width = canvas.height = Math.min(max, side);
    ctx.drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, canvas.width, canvas.height);
  } else {
    const { w, h } = fitWithin(source.width, source.height, max);
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(source, 0, 0, w, h);
  }
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('jpeg'))), 'image/jpeg', quality));
}

const toBase64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export interface PreparedPhoto {
  full: Blob;
  thumb: Blob;
  /** Aperçu local, avant l'envoi. */
  preview: string;
}

/** Photo choisie ou prise → JPEG réduit + vignette carrée. L'orientation EXIF est appliquée. */
export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  try {
    let full = await toJpeg(bitmap, FULL_SIDE, 0.82);
    if (full.size > PHOTO_MAX_BYTES) full = await toJpeg(bitmap, 1200, 0.7);
    const thumb = await toJpeg(bitmap, THUMB_SIDE, 0.75, true);
    return { full, thumb, preview: URL.createObjectURL(thumb) };
  } finally {
    bitmap.close();
  }
}

const urls = new Map<string, Promise<string | null>>();
const ready = new Map<string, string>();
const key = (gameId: string, photoId: string, size: 'full' | 'thumb') => `${gameId}/${photoId}/${size}`;

/** Envoie la photo ; elle s'affiche ensuite sans la retélécharger. */
export async function uploadPhoto(gameId: string, photoId: string, photo: PreparedPhoto): Promise<void> {
  await api(`/games/${gameId}/photos`, {
    as: identityFor(gameId),
    method: 'POST',
    body: { id: photoId, full: await toBase64(photo.full), thumb: await toBase64(photo.thumb) },
  });
  for (const [size, blob] of [['full', photo.full], ['thumb', photo.thumb]] as const) {
    const url = URL.createObjectURL(blob);
    ready.set(key(gameId, photoId, size), url);
    urls.set(key(gameId, photoId, size), Promise.resolve(url));
  }
}

/** Adresse locale (blob:) de l'image, chargée une fois ; null si refusée ou introuvable. */
export function photoUrl(gameId: string, photoId: string, size: 'full' | 'thumb'): Promise<string | null> {
  const k = key(gameId, photoId, size);
  let p = urls.get(k);
  if (!p) {
    const as = identityFor(gameId);
    const token = as === 'orga' ? useSession.getState().token : usePlayerSession.getState().token;
    p = fetch(`${apiBase()}/api/v1/games/${gameId}/photos/${photoId}?size=${size}`, { headers: token ? { authorization: `Bearer ${token}` } : {} })
      .then(async (res) => {
        if (!res.ok) throw new ApiRequestError(res.status, 'NOT_FOUND', `HTTP ${res.status}`);
        const url = URL.createObjectURL(await res.blob());
        ready.set(k, url);
        return url;
      })
      .catch(() => {
        // Réseau absent ou refus : nouvel essai au plus tôt dans 30 s.
        setTimeout(() => urls.delete(k), 30_000);
        return null;
      });
    urls.set(k, p);
  }
  return p;
}

/** Image déjà chargée, sans attendre (dessin de la carte). */
export const loadedPhotoUrl = (gameId: string, photoId: string, size: 'full' | 'thumb') => ready.get(key(gameId, photoId, size)) ?? null;

/** Enregistre l'image en pleine taille sur l'appareil. */
export async function downloadPhoto(gameId: string, photoId: string, name: string): Promise<boolean> {
  const url = await photoUrl(gameId, photoId, 'full');
  if (!url) return false;
  const blob = await fetch(url).then((r) => r.blob(), () => null);
  return blob ? saveFile(blob, `${safeFileName(name, 'photo')}.jpg`) : false;
}
