import { z } from 'zod';

/** Client de l'API publique de MapLink, avec la session de joueur du bot. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Adresse du serveur : HTTPS, sauf en local (le jeton de session circule à chaque appel). */
export const apiUrlSchema = z
  .url({ protocol: /^https?$/, error: 'Adresse du serveur invalide.' })
  .refine((u) => {
    const { protocol, hostname } = new URL(u);
    return protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  }, 'Le serveur doit être en HTTPS.')
  .transform((u) => new URL(u).origin);

/** Jeton lu dans un lien d'invitation (…/join/JETON) ou collé seul, comme dans l'app. */
export const inviteToken = (text: string): string | null => (/join\/([\w-]+\.[\w-]+)/.exec(text) ?? /^\s*([\w-]+\.[\w-]+)\s*$/.exec(text))?.[1] ?? null;

export async function api<T>(base: string, path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1${path}`, {
      method: init.method ?? 'GET',
      headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Serveur MapLink injoignable.');
  }
  const data = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? 'HTTP', data?.error?.message ?? `Erreur ${res.status} du serveur MapLink.`);
  return data as T;
}
