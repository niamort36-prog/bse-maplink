import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
type MlMap = maplibregl.Map;
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 charge son worker relativement à son propre fichier, ce que le
// pré-bundling de Vite casse : on lui donne l'URL explicitement.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { BasemapId, Polygon } from '@bse/shared';
import { basemapStyle } from './basemaps';
import { whenStyleReady } from './whenReady';
import { registerTileProtocol, tileProtocolEnabled } from '../offline/tileProtocol';
import type { Fix } from '../platform/geolocation';

maplibregl.setWorkerUrl(workerUrl);
registerTileProtocol();

/** Centre par défaut : la France métropolitaine, faute d'emprise de partie. */
const DEFAULT_VIEW = { center: [2.5, 46.6] as [number, number], zoom: 5 };

interface Props {
  basemap: BasemapId;
  fix?: Fix | null;
  /** Quand vrai, la carte tourne avec le cap du joueur (§4.2). */
  followHeading?: boolean;
  recenterSignal?: number;
  /** Emprise du terrain (§3.1), tracée en pointillés dorés. */
  bounds?: Polygon | null;
  /** Cadrer la carte sur l'emprise à l'ouverture, faute de position GPS. */
  fitToBounds?: boolean;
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

export function boundsBox(bounds: Polygon): [[number, number], [number, number]] {
  const ring = bounds.coordinates[0] ?? [];
  const lons = ring.map((c) => c[0]);
  const lats = ring.map((c) => c[1]);
  return [
    [Math.min(...lons), Math.min(...lats)],
    [Math.max(...lons), Math.max(...lats)],
  ];
}

export function TacticalMap({ basemap, fix, followHeading = false, recenterSignal = 0, bounds, fitToBounds = false, onReady }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const meMarker = useRef<maplibregl.Marker | null>(null);
  const centeredOnce = useRef(false);
  const boundsRef = useRef(bounds);
  boundsRef.current = bounds;

  useEffect(() => {
    if (!container.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: basemapStyle(basemap, tileProtocolEnabled),
      ...DEFAULT_VIEW,
      attributionControl: { compact: true },
      maxPitch: 0,
    });
    // Aide au débogage en développement seulement (console du navigateur).
    if (import.meta.env.DEV) (window as unknown as { __bseMap?: MlMap }).__bseMap = m;
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.on('style.load', () => drawBounds(m, boundsRef.current));
    m.on('load', () => {
      if (fitToBounds && boundsRef.current) m.fitBounds(boundsBox(boundsRef.current), { padding: 40, duration: 0 });
      setMap(m);
      onReady?.(m);
    });
    return () => m.remove();
    // La carte est créée une seule fois ; le fond change via setStyle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // diff:false garantit l'événement style.load, qui retrace les couches métier.
    map?.setStyle(basemapStyle(basemap, tileProtocolEnabled), { diff: false });
  }, [map, basemap]);

  useEffect(() => {
    if (!map) return;
    const draw = () => drawBounds(map, boundsRef.current);
    if (whenStyleReady(map, draw)) draw();
  }, [map, bounds]);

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
