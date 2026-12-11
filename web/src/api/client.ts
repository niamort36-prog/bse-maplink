import type { ApiError, ErrorCode } from '@bse/shared';
import { useSession } from '../state/session';
import { useSettings } from '../state/settings';

/** Adresse de l'API : réglage local, sinon variable de build, sinon même origine. */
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
 * Appel à l'API publique (§10) : l'app n'a aucun accès privilégié, elle passe
 * par les mêmes routes que n'importe quel client tiers.
 */
export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = useSession.getState().token;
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
    if (res.status === 401) useSession.getState().signOut();
    throw new ApiRequestError(res.status, err?.code ?? 'INTERNAL', err?.message ?? `HTTP ${res.status}`);
  }
  return data as T;
}
