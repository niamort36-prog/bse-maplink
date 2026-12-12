import type { ApiError, ErrorCode } from '@bse/shared';
import { useSession } from '../state/session';
import { usePlayerSession } from '../state/playerSession';
import { useSettings } from '../state/settings';
import { saveFile } from '../platform/files';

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

/** Quelle session porte la requête : celle de l'orga (console) ou du joueur (app). */
export type Identity = 'orga' | 'player' | 'none';

interface RequestOptions {
  method?: string;
  body?: unknown;
  as?: Identity;
}

/**
 * Appel à l'API publique (§10) : l'app n'a aucun accès privilégié, elle passe
 * par les mêmes routes que n'importe quel client tiers.
 */
export async function api<T>(path: string, init: RequestOptions = {}): Promise<T> {
  const as = init.as ?? 'orga';
  const token = as === 'orga' ? useSession.getState().token : as === 'player' ? usePlayerSession.getState().token : null;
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
    if (res.status === 401 && token) {
      if (as === 'orga') useSession.getState().signOut();
      if (as === 'player') usePlayerSession.getState().leave('revoked');
    }
    throw new ApiRequestError(res.status, err?.code ?? 'INTERNAL', err?.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}

/** URL publique d'une invitation, celle que porte le QR (§3.6). */
export function joinUrl(token: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}join/${token}`;
}

/** Lien encodé dans le QR d'un drapeau (D71) : ouvert hors de l'app, il explique quoi faire. */
export function flagQrUrl(code: string): string {
  return `${window.location.origin}${import.meta.env.BASE_URL}f/${code}`;
}

/** Extrait le jeton d'un lien d'invitation, d'où qu'il vienne. */
export function tokenFromText(text: string): string | null {
  const match = /join\/([\w-]+\.[\w-]+)/.exec(text.trim()) ?? /^([\w-]+\.[\w-]+)$/.exec(text.trim());
  return match?.[1] ?? null;
}

/**
 * Téléchargement d'un export (§10) : même route publique, mais le corps
 * (GeoJSON, GPX, KML, CoT) part en fichier au lieu d'être lu comme JSON.
 */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const token = useSession.getState().token;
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
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? fallbackName;
  await saveFile(await res.blob(), name);
}
