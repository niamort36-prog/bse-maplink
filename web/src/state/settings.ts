import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { BasemapId } from '@bse/shared';
import type { Language } from '../i18n';
import type { CoordFormat } from '../tools/coords';
import type { AngleUnit, DistanceUnit } from '../objects/geometry';

/** Cases du bandeau d'état du téléphone couché (D134), dans l'ordre d'affichage. */
export const STRIP_ITEMS = ['battery', 'azimuth', 'coords', 'network', 'mesh', 'gps', 'server', 'clock'] as const;
export type StripItem = (typeof STRIP_ITEMS)[number];

interface SettingsState {
  language: Language;
  /** Surcharge de l'adresse de l'API ; vide = VITE_API_URL. */
  apiUrl: string;
  basemap: BasemapId;
  nightMode: boolean;
  keepAwake: boolean;
  /** Mode économie (§7) : GPS envoyé moins souvent. */
  economy: boolean;
  /** Économie automatique sur batterie faible (§7). */
  economyAuto: boolean;
  /** Outils de carte (§4.2, §4.7). */
  coordFormat: CoordFormat;
  /** Unités d'affichage (D74). */
  distanceUnit: DistanceUnit;
  angleUnit: AngleUnit;
  mgrsGrid: boolean;
  /** Grille affichée : MGRS ou degrés décimaux (D132). */
  gridFormat: 'mgrs' | 'dd';
  /** « Marqueurs » : catégories dans la roue, ou liste directe (D132). */
  markerMenu: 'wheel' | 'list';
  compass: boolean;
  /** Relief 3D (D69) : fond drapé sur le terrain, carte inclinable. */
  terrain3d: boolean;
  /** Relief en couleur sur le fond choisi (D167). */
  colorRelief: boolean;
  /** Infos de jeu réduites (pastilles de perks et de modes : icône et chiffres seulement). */
  compactGameInfo: boolean;
  /** Écran de la carte, hors téléphone debout (D163) : boutons à droite, ou bandeaux en haut et en bas. */
  mapLayout: 'side' | 'bars';
  /** Le bouton des messages les pose sur la carte (D164) ; sinon il ouvre la fenêtre complète. */
  mapMessages: boolean;
  /** Annonces vocales (D170) : messages reçus, marqueurs posés, et rayon d'alerte des marqueurs ennemis en mètres (0 : non). */
  voiceMessages: boolean;
  voiceMarkers: boolean;
  voiceNear: number;
  /** Cases retirées du bandeau d'état (D135) ; vide = tout affiché, y compris une case ajoutée plus tard. */
  stripHidden: StripItem[];
  set: (patch: Partial<Omit<SettingsState, 'set'>>) => void;
}

/** Réglages locaux à l'appareil, conservés hors ligne. */
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      language: navigator.language.startsWith('en') ? 'en' : 'fr',
      apiUrl: '',
      basemap: 'ign-plan',
      nightMode: false,
      keepAwake: false,
      economy: false,
      economyAuto: true,
      coordFormat: 'latlon',
      distanceUnit: 'metric',
      angleUnit: 'both',
      mgrsGrid: false,
      gridFormat: 'mgrs',
      markerMenu: 'wheel',
      compass: false,
      terrain3d: false,
      colorRelief: false,
      compactGameInfo: false,
      mapLayout: 'side',
      mapMessages: true,
      voiceMessages: false,
      voiceMarkers: false,
      voiceNear: 0,
      stripHidden: [],
      set: (patch) => set(patch),
    }),
    { name: 'bse.settings', partialize: ({ set: _set, ...rest }) => rest },
  ),
);
