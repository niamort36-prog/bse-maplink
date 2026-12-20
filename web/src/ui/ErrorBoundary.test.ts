import { describe, expect, it } from 'vitest';
import { isChunkError } from './ErrorBoundary';

describe('filet de sécurité (D109)', () => {
  it('reconnaît un morceau de l’app introuvable après une mise à jour, sur chaque navigateur', () => {
    expect(isChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(true);
    expect(isChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isChunkError(new Error('error loading dynamically imported module'))).toBe(true);
    expect(isChunkError(new Error('Cannot read properties of undefined'))).toBe(false);
  });
});
