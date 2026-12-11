import files from '../generated/icon-files.json';
import { buildCatalog } from './catalog';

/** Catalogue chargé depuis les fichiers fournis ; vide si assets/icons l'est (§6). */
export const ICON_CATALOG = buildCatalog(files as string[]);
export { iconUrl, type IconEntry } from './catalog';
