import type { TFunction } from 'i18next';
import { ApiRequestError } from '../api/client';

/** Message à afficher : le message français du serveur en français, la traduction du code sinon. */
export function errorMessage(err: unknown, t: TFunction, language: string): string {
  if (err instanceof ApiRequestError) {
    if (language === 'fr' && err.code !== 'NETWORK') return err.message;
    return t(`errors.${err.code}`);
  }
  return t('errors.INTERNAL');
}
