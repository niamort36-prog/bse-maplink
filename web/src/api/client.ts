import type { ApiError, ErrorCode } from '@bse/shared';
import { useSession } from '../state/session';
import { usePlayerSession, waitingSlot } from '../state/playerSession';
import { useSettings } from '../state/settings';
import { saveFile } from '../platform/files';
import { isNative } from '../platform/native';

/** Adresse de l'API : réglage local, sinon variable de build, sinon localhost. */
export function apiBase(): string {
  const override = useSettings.getState().apiUrl.trim();
  const base = override || import.meta.env.VITE_API_URL || 'http://localhost:3000';
  return base.replace(/\/+$/, '');
}

export class ApiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
  ) {
    super(message);
  }
}

/**
 * Rien à voir avec un refus du serveur : réseau absent, serveur en cours de redémarrage (502 à 504 du relais),
 * trop de demandes. L'action en attente se garde et repart plus tard.
 */
export const isTransient = (err: unknown) => err instanceof ApiRequestError && (err.code === 'NETWORK' || err.status === 429 || (err.status >= 502 && err.status <= 504));

/** Quelle session porte la requête : celle de l'orga (console) ou du joueur (app). */
export type Identity = 'orga' | 'player' | 'waiting' | 'none';

/** Session de joueur visée : l'active, ou celle qui attend (la partie, pendant son sandbox ; D126). */
function playerSlot(as: Identity) {
  const s = usePlayerSession.getState();
  return as === 'player' ? s : as === 'waiting' ? waitingSlot(s) : null;
}

/** Jeton de cette session, pour les images chargées sans passer par `api`. */
export const tokenOf = (as: Identity) => (as === 'orga' ? useSession.getState().token : (playerSlot(as)?.token ?? null));

/** La session visée est-elle toujours celle de cette partie ? On a pu passer de la partie au sandbox pendant un envoi. */
export const speaksFor = (as: Identity, gameId: string | null) => as === 'orga' || playerSlot(as)?.profile?.game.id === gameId;

interface RequestOptions {
  method?: string;
  body?: unknown;
  as?: Identity;
  /** Jeton d'une partie qui n'est pas à l'écran (D128) : un refus ne ferme aucune session. */
  token?: string;
}

/**
 * Appel à l'API publique (§10) : l'app n'a aucun accès privilégié, elle passe
 * par les mêmes routes que n'importe quel client tiers.
 */
export async function api<T>(path: string, init: RequestOptions = {}): Promise<T> {
  const as = init.as ?? 'orga';
  const token = init.token ?? tokenOf(as);
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Serveur injoignable.');
  }
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data as ApiError | null)?.error;
    // Session révoquée côté serveur : on l'oublie. Une coupure réseau, elle, ne déconnecte jamais.
    if (res.status === 401 && token && !init.token) {
      if (as === 'orga') useSession.getState().signOut();
      // Une réponse tardive ne doit pas fermer la session prise entre-temps.
      const slot = playerSlot(as);
      if (slot?.token === token) as === 'waiting' ? usePlayerSession.getState().close(slot.profile!.game.id, { token: null }) : usePlayerSession.getState().leave('revoked');
    }
    throw new ApiRequestError(res.status, err?.code ?? 'INTERNAL', err?.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}

/**
 * Adresse du site public, terminée par « / » : celle des liens et QR partagés, qui doivent s'ouvrir sur
 * n'importe quel appareil. Dans les apps, l'origine de la page (capacitor://localhost, https://localhost)
 * n'existe que sur ce téléphone : on prend le site publié, déduit de l'adresse des mises à jour.
 */
export function publicSiteBase(): string {
  const manifest = import.meta.env.VITE_UPDATE_URL;
  if (isNative && manifest) return manifest.replace(/native\/version\.json$/, '');
  return `${window.location.origin}${import.meta.env.BASE_URL}`;
}

/** URL publique d'une invitation, celle que porte le QR (§3.6). */
export function joinUrl(token: string): string {
  return `${publicSiteBase()}join/${token}`;
}

/** Lien encodé dans le QR d'un drapeau (D71) : ouvert hors de l'app, il explique quoi faire. */
export function flagQrUrl(code: string): string {
  return `${publicSiteBase()}f/${code}`;
}

/** Extrait le jeton d'un lien d'invitation, d'où qu'il vienne. */
export function tokenFromText(text: string): string | null {
  const match = /join\/([\w-]+\.[\w-]+)/.exec(text.trim()) ?? /^([\w-]+\.[\w-]+)$/.exec(text.trim());
  return match?.[1] ?? null;
}

async function download(path: string, token: string | null): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(`${apiBase()}/api/v1${path}`, { headers: token ? { authorization: `Bearer ${token}` } : {} });
  } catch {
    throw new ApiRequestError(0, 'NETWORK', 'Serveur injoignable.');
  }
  if (!res.ok) {
    const err = ((await res.json().catch(() => null)) as ApiError | null)?.error;
    throw new ApiRequestError(res.status, err?.code ?? 'INTERNAL', err?.message ?? `HTTP ${res.status}`);
  }
  return res;
}

/** Réponse entière, sans la lire comme JSON : un replay à garder sur l'appareil (D128). */
export const apiBlob = async (path: string, token: string): Promise<Blob> => (await download(path, token)).blob();

/**
 * Téléchargement d'un export (§10) : même route publique, mais le corps
 * (GeoJSON, GPX, KML, CoT) part en fichier au lieu d'être lu comme JSON.
 */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const res = await download(path, useSession.getState().token);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  await saveFile(await res.blob(), name);
}
