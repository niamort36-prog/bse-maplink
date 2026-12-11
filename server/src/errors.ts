import type { ErrorCode } from '@bse/shared';

/** Erreur métier : code stable pour le client, message français affichable. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
  }
}

export const unauthenticated = () => new HttpError(401, 'UNAUTHENTICATED', 'Session absente ou expirée.');
export const forbidden = (msg = "Vous n'avez pas le droit de faire cela.") => new HttpError(403, 'FORBIDDEN', msg);
export const notFound = (msg = 'Introuvable.') => new HttpError(404, 'NOT_FOUND', msg);
export const conflict = (msg: string) => new HttpError(409, 'CONFLICT', msg);
