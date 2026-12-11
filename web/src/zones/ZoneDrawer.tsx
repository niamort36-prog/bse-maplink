import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type * as maplibregl from 'maplibre-gl';
import type { MapGeometry, ZoneShape } from '@bse/shared';
import type { LonLat } from '../objects/geometry';
import { whenStyleReady } from '../map/whenReady';
import { AUTO_FINISH, MIN_POINTS, previewLine, zoneGeometry } from './draw';

const DRAFT = 'zone-draft';

/** Tracé d'une zone sur la carte : chaque clic pose un point ; rectangle et cercle se terminent seuls. */
export function ZoneDrawer({ map, shape, onDone, onCancel }: { map: maplibregl.Map; shape: ZoneShape; onDone: (g: { geometry: MapGeometry; radius: number | null }) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [points, setPoints] = useState<LonLat[]>([]);

  // Points tenus aussi dans une ref : la fin automatique se décide hors de setState
  // (React rejoue les fonctions de mise à jour en mode strict : pas d'effet de bord dedans).
  const pointsRef = useRef<LonLat[]>([]);
  pointsRef.current = points;
  useEffect(() => {
    const click = (e: maplibregl.MapMouseEvent) => {
      const next: LonLat[] = [...pointsRef.current, [e.lngLat.lng, e.lngLat.lat]];
      pointsRef.current = next;
      setPoints(next);
      const auto = AUTO_FINISH[shape];
      const g = auto && next.length >= auto ? zoneGeometry(shape, next) : null;
      if (g) onDone(g);
    };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    map.on('click', click);
    window.addEventListener('keydown', key);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('click', click);
      window.removeEventListener('keydown', key);
      map.getCanvas().style.cursor = '';
    };
  }, [map, shape, onDone, onCancel]);

  useEffect(() => {
    const line = previewLine(shape, points);
    const data = {
      type: 'FeatureCollection',
      features: [
        ...points.map((c) => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: c } })),
        ...(line ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } }] : []),
      ],
    } as maplibregl.GeoJSONSourceSpecification['data'];
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const src = map.getSource(DRAFT) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(DRAFT, { type: 'geojson', data });
      map.addLayer({ id: `${DRAFT}-line`, type: 'line', source: DRAFT, paint: { 'line-color': '#FFFFFF', 'line-width': 2, 'line-dasharray': [1, 1] } });
      map.addLayer({ id: `${DRAFT}-pts`, type: 'circle', source: DRAFT, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 6, 'circle-color': '#C9A23A', 'circle-stroke-color': '#0A0F0F', 'circle-stroke-width': 2 } });
    };
    draw();
    map.on('style.load', draw);
    return () => {
      map.off('style.load', draw);
    };
  }, [map, shape, points]);

  useEffect(
    () => () => {
      for (const l of [`${DRAFT}-pts`, `${DRAFT}-line`]) if (map.getLayer(l)) map.removeLayer(l);
      if (map.getSource(DRAFT)) map.removeSource(DRAFT);
    },
    [map],
  );

  const g = zoneGeometry(shape, points);
  return (
    <div className="draw-bar zone-draw-bar" role="toolbar" aria-label={t('zones.drawing')}>
      <span>{t('zones.drawHint', { shape: t(`zones.shape.${shape}`), n: MIN_POINTS[shape] })}</span>
      <button className="btn" disabled={points.length === 0} onClick={() => setPoints((p) => p.slice(0, -1))}>{t('objects.undo')}</button>
      {!AUTO_FINISH[shape] && (
        <button className="btn btn-primary" disabled={!g} onClick={() => g && onDone(g)}>{t('objects.finish')}</button>
      )}
      <button className="btn" onClick={onCancel}>{t('common.cancel')}</button>
    </div>
  );
}
