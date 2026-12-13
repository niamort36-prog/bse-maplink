import files from '../generated/icon-files.json';
import { buildCatalog } from './catalog';
import { generatedEntries } from './generated';

/**
 * Catalogue : les fichiers fournis (§6), puis les symboles OTAN et missions
 * ajoutés (D89) ; une clé déjà fournie en fichier garde le fichier.
 */
const provided = buildCatalog(files as string[]);
export const ICON_CATALOG = [...provided, ...generatedEntries().filter((g) => !provided.some((p) => p.key === g.key))];
export { iconLabel, iconUrl, isColorable, ICON_CATEGORIES, type IconCategory, type IconEntry } from './catalog';
