import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
type MlMap = maplibregl.Map;
import 'maplibre-gl/dist/maplibre-gl.css';
// MapLibre 6 charge son worker relativement à son propre fichier, ce que le
// pré-bundling de Vite casse : on lui donne l'URL explicitement.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import type { BasemapId } from '@bse/shared';
import { basemapStyle } from './basemaps';
import type { Fix } from '../platform/geolocation';

maplibregl.setWorkerUrl(workerUrl);

/** Centre par défaut : la France métropolitaine, faute d'emprise de partie. */
const DEFAULT_VIEW = { center: [2.5, 46.6] as [number, number], zoom: 5 };

interface Props {
  basemap: BasemapId;
  fix?: Fix | null;
  /** Quand vrai, la carte tourne avec le cap du joueur (§4.2). */
  followHeading?: boolean;
  recenterSignal?: number;
  onReady?: (map: MlMap) => void;
}

export function TacticalMap({ basemap, fix, followHeading = false, recenterSignal = 0, onReady }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MlMap | null>(null);
  const meMarker = useRef<maplibregl.Marker | null>(null);
  const centeredOnce = useRef(false);

  useEffect(() => {
    if (!container.current) return;
    const m = new maplibregl.Map({
      container: container.current,
      style: basemapStyle(basemap),
      ...DEFAULT_VIEW,
      attributionControl: { compact: true },
      maxPitch: 0,
    });
    m.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left');
    m.on('load', () => {
      setMap(m);
      onReady?.(m);
    });
    return () => m.remove();
    // La carte est créée une seule fois ; le fond change via setStyle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    map?.setStyle(basemapStyle(basemap));
  }, [map, basemap]);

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
