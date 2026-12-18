import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as maplibregl from 'maplibre-gl';
import { formatBearing, formatDistance, type LonLat } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { whenStyleReady } from '../map/whenReady';
import { vibrate } from '../platform/notify';
import { advanceRoute, DEFAULT_ROUTE_RADIUS, ROUTE_RADII, routeGuidance } from './route';

const SOURCE = 'route';
const LINE = 'route-line';
const DONE = 'route-done';

/** Parcours gardé sur l'appareil (effacé en quittant la partie, comme les autres caches). */
interface Stored {
  points: LonLat[];
  next: number;
  going: boolean;
  radius: number;
}

export const routeKey = (scope: string) => `bse.route.${scope}`;

export function loadRoute(scope: string): Stored | null {
  try {
    const raw = localStorage.getItem(routeKey(scope));
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null;
  }
}

interface Props {
  map: maplibregl.Map;
  /** Partie (ou « free » sur la carte libre) : un parcours par partie. */
  scope: string;
  /** Premier point (depuis la roue) ; absent pour reprendre le parcours gardé. */
  start: LonLat | null;
  myPosition: LonLat | null;
  onClose: () => void;
  /** Pose des points en cours : la roue et les autres outils laissent les touches de la carte. */
  onPlanning?: (planning: boolean) => void;
}

/**
 * Cheminement par points de passage (§4.7) : chaque touche pose un point, puis
 * « Partir » suit la position. À chaque point franchi le téléphone vibre (deux
 * coups), à l'arrivée trois coups longs. Distance et azimut vers le prochain point,
 * distance restante. Local à l'appareil.
 */
export function RouteTool({ map, scope, start, myPosition, onClose, onPlanning }: Props) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useSettings((s) => s.angleUnit);
  const [route, setRoute] = useState<Stored>(() => {
    const saved = start ? null : loadRoute(scope);
    return saved ?? { points: start ? [start] : [], next: 0, going: false, radius: DEFAULT_ROUTE_RADIUS };
  });
  const [toast, setToast] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const labels = useRef<maplibregl.Marker[]>([]);
  const arrived = route.going && route.next >= route.points.length && route.points.length > 0;

  useEffect(() => {
    localStorage.setItem(routeKey(scope), JSON.stringify(route));
  }, [scope, route]);

  const planning = !route.going;
  const planningRef = useRef(onPlanning);
  planningRef.current = onPlanning;
  useEffect(() => {
    planningRef.current?.(planning);
  }, [planning]);
  useEffect(() => () => planningRef.current?.(false), []);

  // Pose des points : chaque touche sur la carte en ajoute un.
  useEffect(() => {
    if (!planning) return;
    const click = (e: maplibregl.MapMouseEvent) => setRoute((r) => ({ ...r, points: [...r.points, [e.lngLat.lng, e.lngLat.lat]] }));
    map.on('click', click);
    return () => {
      map.off('click', click);
    };
  }, [map, planning]);

  // Suivi : chaque position peut franchir un ou plusieurs points.
  useEffect(() => {
    if (!route.going || !myPosition || route.next >= route.points.length) return;
    const step = advanceRoute(route.points, route.next, myPosition, route.radius);
    if (!step.reached.length) return;
    const done = step.next >= route.points.length;
    vibrate(done ? [400, 150, 400, 150, 400] : [200, 100, 200]);
    setToast(done ? t('route.arrived') : t('route.reached', { n: step.reached.at(-1)! + 1, total: route.points.length }));
    setRoute((r) => ({ ...r, next: step.next }));
  }, [myPosition, route.going, route.next, route.points, route.radius, t]);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(id);
  }, [toast]);

  // Tracé : déjà parcouru en gris, la suite en pointillé doré ; points numérotés.
  useEffect(() => {
    const { points, next } = route;
    const passed = points.slice(0, Math.max(1, next));
    const ahead = points.slice(Math.max(0, next - 1));
    const data = {
      type: 'FeatureCollection' as const,
      features: [
        ...(route.going && next > 1 ? [{ type: 'Feature' as const, properties: { part: 'done' }, geometry: { type: 'LineString' as const, coordinates: passed } }] : []),
        ...(ahead.length >= 2 ? [{ type: 'Feature' as const, properties: { part: 'ahead' }, geometry: { type: 'LineString' as const, coordinates: route.going ? ahead : points } }] : []),
      ],
    };
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      map.addLayer({ id: DONE, type: 'line', source: SOURCE, filter: ['==', ['get', 'part'], 'done'], paint: { 'line-color': '#8A8F8F', 'line-width': 3, 'line-opacity': 0.8 } });
      map.addLayer({ id: LINE, type: 'line', source: SOURCE, filter: ['==', ['get', 'part'], 'ahead'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#FFD24D', 'line-width': 4, 'line-dasharray': [2, 1.5] } });
    };
    draw();
    map.on('style.load', draw);
    labels.current.forEach((mk) => mk.remove());
    labels.current = points.map((p, i) => {
      const el = document.createElement('div');
      el.className = `route-point data${route.going && i < next ? ' passed' : ''}${route.going && i === next ? ' current' : ''}`;
      el.textContent = String(i + 1);
      return new maplibregl.Marker({ element: el }).setLngLat(p).addTo(map);
    });
    return () => {
      map.off('style.load', draw);
    };
  }, [map, route]);

  useEffect(
    () => () => {
      labels.current.forEach((mk) => mk.remove());
      for (const id of [LINE, DONE]) if (map.getLayer(id)) map.removeLayer(id);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    },
    [map],
  );

  const close = () => {
    localStorage.removeItem(routeKey(scope));
    onClose();
  };
  const guide = myPosition && route.going ? routeGuidance(route.points, route.next, myPosition) : null;

  return (
    <div className="player-panel measure-panel" role="dialog" aria-label={t('route.title')}>
      <div className="topbar" style={{ marginBottom: 4 }}>
        <button className="link-button" aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)}>
          <strong style={{ color: 'var(--gold)' }}>{t('route.title')}</strong>{' '}
          <span className="data">
            {arrived
              ? t('route.arrivedShort')
              : route.going
                ? t('route.progress', { n: Math.min(route.next + 1, route.points.length), total: route.points.length })
                : t('route.points', { count: route.points.length })}
          </span>{' '}
          {collapsed ? '▴' : '▾'}
        </button>
        <button className="btn btn-icon" onClick={close} aria-label={t('route.end')} title={t('route.end')}>✕</button>
      </div>
      {guide && !arrived && (
        <p className="data route-guide">
          → {t('route.toPoint', { n: route.next + 1 })} : <strong>{formatDistance(guide.distance, distanceUnit)}</strong> · <strong>{formatBearing(guide.azimuth, angleUnit)}</strong>
          <span className="dim"> · {t('route.remaining', { d: formatDistance(guide.remaining, distanceUnit) })}</span>
        </p>
      )}
      {route.going && !myPosition && !arrived && <p className="hint">{t('route.noGps')}</p>}
      {!collapsed && (
        <>
          {planning && <p className="hint">{t('route.hint')}</p>}
          <div className="row-actions">
            {planning ? (
              <>
                <button className="btn" disabled={route.points.length < 1} onClick={() => setRoute((r) => ({ ...r, points: r.points.slice(0, -1) }))}>{t('objects.undo')}</button>
                <button className="btn" disabled={!myPosition} onClick={() => myPosition && setRoute((r) => ({ ...r, points: [myPosition, ...r.points] }))}>{t('tools.fromMe')}</button>
                <button className="btn btn-primary" disabled={route.points.length < 1} onClick={() => setRoute((r) => ({ ...r, going: true, next: 0 }))}>{t('route.go')}</button>
              </>
            ) : (
              <>
                <button className="btn" onClick={() => setRoute((r) => ({ ...r, going: false, next: 0 }))}>{t('route.edit')}</button>
                {!arrived && (
                  <button className="btn" onClick={() => setRoute((r) => ({ ...r, next: Math.min(r.next + 1, r.points.length) }))}>{t('route.skip')}</button>
                )}
              </>
            )}
            <label className="field-row" style={{ margin: 0 }}>
              <span className="dim">{t('route.radius')}</span>
              <select value={route.radius} onChange={(e) => setRoute((r) => ({ ...r, radius: Number(e.target.value) }))}>
                {ROUTE_RADII.map((m) => (
                  <option key={m} value={m}>{formatDistance(m, distanceUnit)}</option>
                ))}
              </select>
            </label>
          </div>
        </>
      )}
      {toast && <div className="map-toast" role="status">{toast}</div>}
    </div>
  );
}
