import { useEffect, useRef } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { DRONE_STALE_MS, type Drone } from '@bse/shared';
import { whenStyleReady } from './whenReady';
import { ICON_CATALOG, iconUrl } from '../icons';
import { visibleInterval } from './power';

const SOURCE = 'drones';
const ICON_LAYER = 'drones-icon';
const LABEL_LAYER = 'drones-label';
const ICON = 'drone-uav';
const HEADING_LAYER = 'drones-heading';
const HEADING = 'drone-heading';
const FONT = '"Rajdhani", "Sofia Sans Condensed", sans-serif';
/** Au-dessus des objets, sous les joueurs. */
const BELOW = 'live-members-symbols';

/** Icône UAV du catalogue fourni (on n'en invente pas). */
const UAV_FILE = ICON_CATALOG.flatMap((e) => Object.values(e.files) as string[]).find((f) => f === 'UAV.png') ?? null;

/** Étiquette sous l'icône : nom, hauteur, et « perdu » si la position date. Les fonds n'ont pas de glyphes. */
function labelImage(text: string, sub: string, stale: boolean, r: number): ImageData {
  const ctx0 = document.createElement('canvas').getContext('2d')!;
  ctx0.font = `700 ${13 * r}px ${FONT}`;
  const w1 = ctx0.measureText(text).width;
  ctx0.font = `600 ${11 * r}px ${FONT}`;
  const w2 = ctx0.measureText(sub).width;
  const pad = 5 * r;
  const w = Math.ceil(Math.max(w1, w2) + pad * 2 + 4 * r);
  const h = Math.ceil(32 * r);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = 'rgba(10,15,15,0.88)';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = stale ? '#8A9090' : '#C9A23A';
  ctx.fillRect(0, 0, 3 * r, h);
  ctx.textBaseline = 'top';
  ctx.fillStyle = stale ? '#B5BBBB' : '#F2F2F2';
  ctx.font = `700 ${13 * r}px ${FONT}`;
  ctx.fillText(text, pad + 2 * r, 2 * r);
  ctx.fillStyle = stale ? '#8A9090' : '#C9A23A';
  ctx.font = `600 ${11 * r}px ${FONT}`;
  ctx.fillText(sub, pad + 2 * r, 17 * r);
  return ctx.getImageData(0, 0, w, h);
}

/** Drones de l'équipe (D65) : icône UAV tournée selon le cap, nom et hauteur dessous. */
export function useDronesLayer(map: maplibregl.Map | null, drones: readonly Drone[], labels: { stale: string; live: string }, onSelect?: (id: string) => void) {
  const state = useRef({ drones, labels, onSelect });
  state.current = { drones, labels, onSelect };
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!map) return;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    let icon: HTMLImageElement | null = null;
    if (UAV_FILE) {
      icon = new Image();
      icon.onload = () => redrawRef.current();
      icon.src = iconUrl(UAV_FILE);
    }

    const redraw = () => {
      if (!whenStyleReady(map, redraw)) return;
      if (icon?.complete && icon.naturalWidth && !map.hasImage(ICON)) {
        const w = 44 * ratio;
        const h = (icon.naturalHeight / icon.naturalWidth) * w;
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d')!.drawImage(icon, 0, 0, w, h);
        map.addImage(ICON, c.getContext('2d')!.getImageData(0, 0, w, h), { pixelRatio: ratio });
      }
      if (!map.hasImage(HEADING)) {
        // Pointe dorée sur un cercle autour de l'icône : le cadre APP-6 ne tourne pas.
        const s = 76 * ratio;
        const c = document.createElement('canvas');
        c.width = c.height = s;
        const g = c.getContext('2d')!;
        g.strokeStyle = 'rgba(201,162,58,0.55)';
        g.lineWidth = 1.5 * ratio;
        g.beginPath();
        g.arc(s / 2, s / 2, s / 2 - 8 * ratio, 0, Math.PI * 2);
        g.stroke();
        g.fillStyle = '#C9A23A';
        g.strokeStyle = '#0A0F0F';
        g.lineWidth = 1.5 * ratio;
        g.beginPath();
        g.moveTo(s / 2, 0.5 * ratio);
        g.lineTo(s / 2 + 7 * ratio, 13 * ratio);
        g.lineTo(s / 2 - 7 * ratio, 13 * ratio);
        g.closePath();
        g.fill();
        g.stroke();
        map.addImage(HEADING, g.getImageData(0, 0, s, s), { pixelRatio: ratio });
      }
      const now = Date.now();
      const features = state.current.drones
        .filter((d) => d.position)
        .map((d) => {
          const p = d.position!;
          const stale = now - new Date(p.seenAt).getTime() > DRONE_STALE_MS;
          const sub = [p.altitude !== null ? `${Math.round(p.altitude)} m` : '', stale ? state.current.labels.stale : d.videoLive ? state.current.labels.live : ''].filter(Boolean).join(' · ');
          const label = `drone-label|${d.name}|${sub}|${stale ? 1 : 0}`;
          if (!map.hasImage(label)) map.addImage(label, labelImage(d.name, sub || '—', stale, ratio), { pixelRatio: ratio });
          return {
            type: 'Feature' as const,
            properties: { id: d.id, heading: p.heading ?? 0, hasHeading: p.heading !== null && !stale, label, opacity: stale ? 0.45 : 1 },
            geometry: { type: 'Point' as const, coordinates: [p.lon, p.lat] },
          };
        });
      const data = { type: 'FeatureCollection', features } as maplibregl.GeoJSONSourceSpecification['data'];
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      const before = map.getLayer(BELOW) ? BELOW : undefined;
      map.addLayer(
        {
          id: LABEL_LAYER,
          type: 'symbol',
          source: SOURCE,
          layout: { 'icon-image': ['get', 'label'], 'icon-anchor': 'top', 'icon-offset': [0, 18], 'icon-allow-overlap': true, 'icon-ignore-placement': true },
        },
        before,
      );
      map.addLayer(
        {
          id: HEADING_LAYER,
          type: 'symbol',
          source: SOURCE,
          filter: ['==', ['get', 'hasHeading'], true],
          layout: {
            'icon-image': HEADING,
            'icon-rotate': ['get', 'heading'],
            'icon-rotation-alignment': 'map',
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
        },
        before,
      );
      map.addLayer(
        {
          id: ICON_LAYER,
          type: 'symbol',
          source: SOURCE,
          layout: {
            'icon-image': ICON,
            'icon-allow-overlap': true,
            'icon-ignore-placement': true,
          },
          paint: { 'icon-opacity': ['get', 'opacity'] },
        },
        before,
      );
    };

    const click = (e: maplibregl.MapMouseEvent) => {
      if (!map.getLayer(ICON_LAYER)) return;
      const hit = map.queryRenderedFeatures(e.point, { layers: [ICON_LAYER, LABEL_LAYER] })[0];
      const id = hit?.properties?.id as string | undefined;
      if (id) state.current.onSelect?.(id);
    };
    // La position vieillit même sans message : on repasse en « perdu » à temps.
    const stopTick = visibleInterval(() => redrawRef.current(), 5000);
    map.on('style.load', redraw);
    map.on('click', click);
    redrawRef.current = redraw;
    redraw();
    return () => {
      stopTick();
      redrawRef.current = () => {};
      map.off('style.load', redraw);
      map.off('click', click);
    };
  }, [map]);

  useEffect(() => {
    redrawRef.current();
  }, [map, drones]);
}
