/**
 * Remplace web/src/objects/photos.ts, qui a besoin de la session du joueur : une photo posée sur la carte garde son
 * cadre et son nom, sans l'image.
 */
export const loadedPhotoUrl = (): string | null => null;
export const photoUrl = (): Promise<string | null> => Promise.resolve(null);
