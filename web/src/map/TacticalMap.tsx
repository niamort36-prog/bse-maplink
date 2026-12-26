import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
type MlMap = maplibregl.Map;
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 charge son worker relativement à son propre fichier, ce que le
// pré-bundling de Vite casse : on lui donne l'URL explicitement.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { BasemapId, Polygon } from '@bse/shared';
import { basemapStyle, TERRAIN_EXAGGERATION, TERRAIN_SOURCE, type ReliefRange } from './basemaps';
import { followRelief, useReliefRange } from './reliefLayer';
import { applyNight } from './nightLayer';
import { whenStyleReady } from './whenReady';
import { registerTileProtocol, tileProtocolEnabled } from '../offline/tileProtocol';
import { useSettings } from '../state/settings';
import { enableRaisedIcons } from './raisedIcons';
import type { Fix } from '../platform/geolocation';
import type { DistanceUnit } from '../objects/geometry';
import { installSetDataGuard } from './power';

/** Pieds comme yards : l'échelle MapLibre ne connaît que « imperial » (ft / mi). */
const scaleUnit = (u: DistanceUnit) => (u === 'metric' ? 'metric' : 'imperial');

maplibregl.setWorkerUrl(workerUrl);
registerTileProtocol();

/** Inclinaison en relief 3D (D69) : à l'activation, et au plus. */
const TERRAIN_PITCH = 60;
const TERRAIN_MAX_PITCH = 75;

/** Centre par défaut : la France métropolitaine, faute d'emprise de partie. */
const DEFAULT_VIEW = { center: [2.5, 46.6] as [number, number], zoom: 5 };

interface Props {
  basemap: BasemapId;
  fix?: Fix | null;
  /** Quand vrai, la carte tourne avec le cap du joueur (§4.2). */
  followHeading?: boolean;
  recenterSignal?: number;
  /** Suivi GPS : la carte reste centrée sur le joueur à chaque position. */
  follow?: boolean;
  /** Le joueur a déplacé la carte à la main : le suivi s'arrête. */
  onFollowStop?: () => void;
  /** Emprise du terrain (§3.1), tracée en pointillés dorés. */
  bounds?: Polygon | null;
  /** Cadrer la carte sur l'emprise à l'ouverture, faute de position GPS. */
  fitToBounds?: boolean;
  /** Vue de départ imposée (partie ↔ son sandbox, D126) : ni emprise, ni recentrage sur ma position. */
  startView?: { center: [number, number]; zoom: number } | null;
  onReady?: (map: MlMap) => void;
}

const BOUNDS_SOURCE = 'game-bounds';

/** Les couches métier disparaissent à chaque changement de fond : on les remet. */
function drawBounds(map: MlMap, bounds: Polygon | null | undefined) {
  const data: maplibregl.GeoJSONSourceSpecification['data'] = {
    type: 'FeatureCollection',
    features: bounds ? [{ type: 'Feature', properties: {}, geometry: bounds }] : [],
  };
  const source = map.getSource(BOUNDS_SOURCE) as maplibregl.GeoJSONSource | undefined;
  if (source) {
    source.setData(data);
    return;
  }
  map.addSource(BOUNDS_SOURCE, { type: 'geojson', data });
  map.addLayer({
    id: 'game-bounds-line',
    type: 'line',
    source: BOUNDS_SOURCE,
    paint: { 'line-color': '#C9A23A', 'line-width': 3, 'line-dasharray': [2, 1.5] },
  });
}

/**
 * Relief 3D (D69) : posé après chaque chargement de style, jamais dans le style lui-même.
 * Toujours retiré d'abord : à réglage identique, setTerrain ne fait rien et le relief resterait
 * branché sur la source du style précédent, dont les tuiles n'arrivent jamais (taches noires).
 */
function applyTerrain(map: MlMap, on: boolean) {
  map.setTerrain(null);
  if (on && map.getSource(TERRAIN_SOURCE)) map.setTerrain({ source: TERRAIN_SOURCE, exaggeration: TERRAIN_EXAGGERATION });
}

/** Palette du relief en couleur : celle de la dernière zone vue, en attendant les altitudes d'ici. */
const reliefStart = (on: boolean): ReliefRange | null => (on ? (useReliefRange.getState().range ?? [0, 500]) : null);

export function boundsBox(bounds: Polygon): [[number, number], [number, number]] {
  const ring = bounds.coordinates[0] ?? [];
  const lons = ring.map((c) => c[0]);
  const lats = ring.map((c) => c[1]);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}

export function TacticalMap({ basemap, fix, followHeading = false, recenterSignal = 0, follow = false, onFollowStop, bounds, fitToBounds = false, startView = null, onReady }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const meMarker = useRef<maplibregl.Marker | null>(null);
  const centeredOnce = useRef(startView !== null);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;
  // Réglage de l'appareil : vaut pour toutes les cartes (joueur, direct, replay).
  const terrain = useSettings((s) => s.terrain3d);
  const terrainRef = useRef(terrain);
  terrainRef.current = terrain;
  const relief = useSettings((s) => s.colorRelief);
  const night = useSettings((s) => s.nightMode);
  const nightRef = useRef(night);
  nightRef.current = night;
  const basemapRef = useRef(basemap);
  basemapRef.current = basemap;
  const scaleRef = useRef<maplibregl.ScaleControl | null>(null);

  useEffect(() => {
    if (!container.current) return;
    installSetDataGuard();
    const m = new maplibregl.Map({
      container: container.current,
      style: basemapStyle(basemap, tileProtocolEnabled, terrain, reliefStart(relief)),
      ...(startView ?? DEFAULT_VIEW),
      attributionControl: { compact: true },
      // Écrans très denses (×3) : dessinée en ×2, la carte (fonds raster) reste nette pour bien moins de calcul graphique.
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
      maxPitch: terrain ? TERRAIN_MAX_PITCH : 0,
    });
    // Source du fond repliée derrière le « i » dès l'ouverture (D115) : MapLibre ne la déplie que si cette classe manque.
    m.getContainer().querySelector('.maplibregl-ctrl-attrib')?.classList.add('maplibregl-compact');
    // Aide au débogage en développement seulement (console du navigateur).
    if (import.meta.env.DEV) (window as unknown as { __bseMap?: MlMap }).__bseMap = m;
    const scale = new maplibregl.ScaleControl({ unit: scaleUnit(useSettings.getState().distanceUnit) });
    scaleRef.current = scale;
    m.addControl(scale, 'bottom-left');
    // Relief 3D : icônes surélevées sur un mât, dessins au sol (D78).
    enableRaisedIcons(m);
    m.on('style.load', () => {
      drawBounds(m, boundsRef.current);
      applyTerrain(m, terrainRef.current);
      applyNight(m, nightRef.current, basemapRef.current);
    });
    m.on('load', () => {
      if (!startView && fitToBounds && boundsRef.current) m.fitBounds(boundsBox(boundsRef.current), { padding: 40, duration: 0 });
      setMap(m);
      onReady?.(m);
    });
    return () => m.remove();
    // La carte est créée une seule fois ; le fond change via setStyle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Échelle dans l'unité de distance choisie (D74).
  const distanceUnit = useSettings((s) => s.distanceUnit);
  useEffect(() => {
    scaleRef.current?.setUnit(scaleUnit(distanceUnit));
  }, [map, distanceUnit]);

  useEffect(() => {
    // diff:false garantit l'événement style.load, qui retrace les couches métier.
    map?.setStyle(basemapStyle(basemap, tileProtocolEnabled, terrain, reliefStart(relief)), { diff: false });
  }, [map, basemap, terrain, relief]);

  useEffect(() => (map && relief ? followRelief(map) : undefined), [map, relief]);

  // Relief 3D : la carte s'incline (deux doigts glissés vers le haut ou le bas, ou clic droit
  // glissé) ; sans relief, elle reste vue de dessus.
  useEffect(() => {
    if (!map) return;
    if (terrain) {
      map.setMaxPitch(TERRAIN_MAX_PITCH);
      map.easeTo({ pitch: TERRAIN_PITCH, duration: 800 });
    } else {
      map.setMaxPitch(0);
    }
  }, [map, terrain]);

  useEffect(() => {
    if (!map) return;
    const draw = () => drawBounds(map, boundsRef.current);
    if (whenStyleReady(map, draw)) draw();
  }, [map, bounds]);

  // Mode nuit : le fond rougit, les symboles gardent leurs couleurs (D164).
  useEffect(() => {
    if (!map) return;
    const draw = () => applyNight(map, nightRef.current, basemapRef.current);
    if (whenStyleReady(map, draw)) draw();
  }, [map, night]);

  // Marqueur « moi » : point doré + flèche de cap si disponible.
  useEffect(() => {
    if (!map || !fix) return;
    if (!meMarker.current) {
      const el = document.createElement('div');
      el.className = 'me-marker';
      el.innerHTML = '<div class="me-heading"></div><div class="me-dot"></div>';
      meMarker.current = new maplibregl.Marker({ element: el, rotationAlignment: 'map' }).setLngLat([fix.lon, fix.lat]).addTo(map);
    }
    meMarker.current.setLngLat([fix.lon, fix.lat]);
    const headingEl = meMarker.current.getElement().querySelector<HTMLElement>('.me-heading');
    if (headingEl) headingEl.style.display = fix.heading === null ? 'none' : 'block';
    if (fix.heading !== null) meMarker.current.setRotation(fix.heading);
    if (!centeredOnce.current) {
      centeredOnce.current = true;
      map.jumpTo({ center: [fix.lon, fix.lat], zoom: 16 });
    }
    if (followHeading && fix.heading !== null) map.easeTo({ bearing: fix.heading, duration: 300 });
  }, [map, fix, followHeading]);

  useEffect(() => {
    if (!map) return;
    if (!followHeading) map.easeTo({ bearing: 0, duration: 300 });
  }, [map, followHeading]);

  // Suivi GPS : recentrer à chaque position (le zoom reste celui du joueur).
  useEffect(() => {
    if (map && fix && follow) map.easeTo({ center: [fix.lon, fix.lat], duration: 400 });
  }, [map, fix, follow]);
  const followStop = useRef(onFollowStop);
  followStop.current = onFollowStop;
  useEffect(() => {
    if (!map || !follow) return;
    // dragstart ne vient que d'un geste : un déplacement à la main arrête le suivi.
    const stop = () => followStop.current?.();
    map.on('dragstart', stop);
    return () => {
      map.off('dragstart', stop);
    };
  }, [map, follow]);

  useEffect(() => {
    if (map && fix && recenterSignal > 0) map.easeTo({ center: [fix.lon, fix.lat], zoom: Math.max(map.getZoom(), 16) });
    // Seul le signal déclenche le recentrage, pas chaque nouvelle position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recenterSignal]);

  // MapLibre impose position:relative à son conteneur : on le place dans un
  // calque absolu plutôt que de le positionner lui-même.
  return (
    <div className="tactical-map-layer">
      <div ref={container} className="tactical-map" />
    </div>
  );
}
