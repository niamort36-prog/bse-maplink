import type { BasemapId } from '@bse/shared';
import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';
import { tileSourceUrl } from '../offline/tiles';

/**
 * Registre des fonds de carte (§4.2, DECISIONS D7). Ajouter un fond = ajouter
 * une entrée ici ; rien d'autre à toucher.
 *
 * Identifiants vérifiés via GetCapabilities de data.geopf.fr le 2026-12-11.
 */
const IGN = 'https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0';
const ign = (layer: string, style: string, matrixSet: string, format: string) =>
  `${IGN}&LAYER=${layer}&STYLE=${style}&TILEMATRIXSET=${matrixSet}&FORMAT=${format}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;

const IGN_ATTRIBUTION = '© <a href="https://geoservices.ign.fr/">IGN</a> Géoplateforme';
const OSM_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

export interface RasterLayerDef {
  id: string;
  tiles: string;
  maxzoom: number;
  attribution: string;
  opacity?: number;
}

export interface Basemap {
  id: BasemapId;
  /** Clé i18n du libellé. */
  labelKey: string;
  layers: RasterLayerDef[];
  /** Téléchargeable pour le hors-ligne (§7). Faux pour OSM, dont les règles interdisent le téléchargement en masse. */
  offline?: boolean;
}

export const BASEMAPS: readonly Basemap[] = [
  {
    id: 'ign-plan',
    labelKey: 'basemap.ign-plan',
    layers: [{ id: 'plan', tiles: ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'normal', 'PM_0_19', 'image/png'), maxzoom: 19, attribution: IGN_ATTRIBUTION }],
  },
  {
    id: 'ign-ortho',
    labelKey: 'basemap.ign-ortho',
    layers: [{ id: 'ortho', tiles: ign('ORTHOIMAGERY.ORTHOPHOTOS', 'normal', 'PM_0_19', 'image/jpeg'), maxzoom: 19, attribution: IGN_ATTRIBUTION }],
  },
  {
    // SCAN 25 exige une clé : le relief est le Plan IGN avec l'ombrage en surcouche.
    id: 'ign-relief',
    labelKey: 'basemap.ign-relief',
    layers: [
      { id: 'plan', tiles: ign('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'normal', 'PM_0_19', 'image/png'), maxzoom: 19, attribution: IGN_ATTRIBUTION },
      {
        id: 'shadow',
        tiles: ign('ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'estompage_grayscale', 'PM_0_15', 'image/png'),
        maxzoom: 15,
        attribution: IGN_ATTRIBUTION,
        opacity: 0.45,
      },
    ],
  },
  {
    id: 'osm',
    labelKey: 'basemap.osm',
    offline: false,
    layers: [{ id: 'osm', tiles: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxzoom: 19, attribution: OSM_ATTRIBUTION }],
  },
];

export function getBasemap(id: BasemapId): Basemap {
  return BASEMAPS.find((b) => b.id === id) ?? BASEMAPS[0]!;
}

/**
 * Relief 3D (D69) : modèle de terrain mondial « Terrain Tiles » (format terrarium,
 * libre, servi par AWS), sur lequel le fond choisi est drapé. Zoom 15 au plus ;
 * MapLibre agrandit au-delà. Toujours ouvert au téléchargement hors ligne.
 */
export const TERRAIN_LAYER: RasterLayerDef = {
  id: 'terrain',
  tiles: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
  maxzoom: 15,
  attribution: 'Relief : <a href="https://github.com/tilezen/joerd/blob/master/docs/attribution.md">Mapzen Terrain Tiles</a>',
};
/** Relief accentué : les terrains de jeu sont souvent peu marqués. */
export const TERRAIN_EXAGGERATION = 1.5;
export const TERRAIN_SOURCE = 'terrain-dem';

/** Relief en couleur (D167), sur le fond choisi : du bleu (bas) au brun (haut). Source à part, comme MapLibre le demande quand la 3D est active. */
export const RELIEF_LAYER = 'basemap-relief-color';
export const RELIEF_COLORS = ['#2C7FB8', '#41B6A6', '#8FD07A', '#F7E27A', '#E8A04A', '#8C4A2A'] as const;
export type ReliefRange = [low: number, high: number];
export const reliefColor = ([low, high]: ReliefRange) =>
  ['interpolate', ['linear'], ['elevation'], ...RELIEF_COLORS.flatMap((c, i) => [low + ((high - low) * i) / (RELIEF_COLORS.length - 1), c])] as unknown as ExpressionSpecification;

/**
 * Style MapLibre complet pour un fond donné. Les couches métier viennent par-dessus.
 * `viaProtocol` : tuiles demandées par le protocole hors ligne de l'app iPhone (D67).
 * `terrain` : fond drapé sur le relief en 3D (D69).
 * `relief` : altitudes aux deux bouts de la palette du relief en couleur (D167) ; null : sans.
 */
export function basemapStyle(id: BasemapId, viaProtocol = false, terrain = false, relief: ReliefRange | null = null): StyleSpecification {
  const basemap = getBasemap(id);
  const style: StyleSpecification = {
    version: 8,
    sources: {},
    layers: [{ id: 'background', type: 'background', paint: { 'background-color': '#0A0F0F' } }],
  };
  for (const layer of basemap.layers) {
    const sourceId = `basemap-${layer.id}`;
    style.sources[sourceId] = {
      type: 'raster',
      tiles: [tileSourceUrl(layer.tiles, viaProtocol)],
      tileSize: 256,
      maxzoom: layer.maxzoom,
      attribution: layer.attribution,
    };
    style.layers.push({
      id: sourceId,
      type: 'raster',
      source: sourceId,
      paint: layer.opacity !== undefined ? { 'raster-opacity': layer.opacity } : {},
    });
  }
  const dem = {
    type: 'raster-dem' as const,
    tiles: [tileSourceUrl(TERRAIN_LAYER.tiles, viaProtocol)],
    encoding: 'terrarium' as const,
    tileSize: 256,
    maxzoom: TERRAIN_LAYER.maxzoom,
    attribution: TERRAIN_LAYER.attribution,
  };
  if (relief) {
    style.sources[RELIEF_LAYER] = dem;
    style.layers.push({ id: RELIEF_LAYER, type: 'color-relief', source: RELIEF_LAYER, paint: { 'color-relief-opacity': 0.55, 'color-relief-color': reliefColor(relief) } });
  }
  if (terrain) {
    style.sources[TERRAIN_SOURCE] = dem;
    // Pas de `style.terrain` ici : après un setStyle, il resterait branché sur l'ancienne
    // source (taches noires). TacticalMap l'active par setTerrain une fois le style chargé.
    // Ciel au-dessus de l'horizon quand la carte est inclinée.
    style.sky = { 'sky-color': '#1d2a2a', 'horizon-color': '#3a4a48', 'sky-horizon-blend': 0.6, 'horizon-fog-blend': 0.6, 'fog-color': '#0A0F0F' };
  }
  return style;
}
