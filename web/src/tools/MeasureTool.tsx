import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as maplibregl from 'maplibre-gl';
import { formatBearing, formatDistance, type LonLat } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { whenStyleReady } from '../map/whenReady';
import { measure } from './measure';
import { fetchProfile, type Profile, type ProfilePoint } from './profile';
import { ProfileChart } from './ProfileChart';

const SOURCE = 'measure';
const LINE = 'measure-line';
const VERTICES = 'measure-vertices';

interface Props {
  map: maplibregl.Map;
  start: LonLat;
  myPosition: LonLat | null;
  onClose: () => void;
}

/**
 * Mesure multi-segments (§4.7) : chaque touche ajoute un point. Distance et
 * azimut (degrés, millièmes) de chaque segment, total, virages ; profil
 * altimétrique réductible.
 */
export function MeasureTool({ map, start, myPosition, onClose }: Props) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const angleUnit = useSettings((s) => s.angleUnit);
  const [points, setPoints] = useState<LonLat[]>([start]);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState<{ key: string; data: Profile | null; error?: boolean } | null>(null);
  const [hover, setHover] = useState<ProfilePoint | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const m = useMemo(() => measure(points), [points]);
  const labelMarkers = useRef<maplibregl.Marker[]>([]);
  const hoverMarker = useRef<maplibregl.Marker | null>(null);

  // Chaque touche sur la carte ajoute un point.
  useEffect(() => {
    const click = (e: maplibregl.MapMouseEvent) => setPoints((p) => [...p, [e.lngLat.lng, e.lngLat.lat]]);
    map.on('click', click);
    return () => {
      map.off('click', click);
    };
  }, [map]);

  // Tracé : ligne en pointillé, sommets, et une étiquette par segment.
  useEffect(() => {
    const data = {
      type: 'FeatureCollection' as const,
      features: [
        ...(points.length >= 2 ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: points } }] : []),
        ...points.map((p) => ({ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: p } })),
      ],
    };
    const draw = () => {
      if (!whenStyleReady(map, draw)) return;
      const src = map.getSource(SOURCE) as maplibregl.GeoJSONSource | undefined;
      if (src) return src.setData(data);
      map.addSource(SOURCE, { type: 'geojson', data });
      map.addLayer({ id: LINE, type: 'line', source: SOURCE, filter: ['==', ['geometry-type'], 'LineString'], paint: { 'line-color': '#FFD24D', 'line-width': 3, 'line-dasharray': [2, 1] } });
      map.addLayer({ id: VERTICES, type: 'circle', source: SOURCE, filter: ['==', ['geometry-type'], 'Point'], paint: { 'circle-radius': 5, 'circle-color': '#0A0F0F', 'circle-stroke-color': '#FFD24D', 'circle-stroke-width': 2 } });
    };
    draw();
    map.on('style.load', draw);
    labelMarkers.current.forEach((mk) => mk.remove());
    labelMarkers.current = m.segments.map((s) => {
      const el = document.createElement('div');
      el.className = 'measure-label data';
      el.textContent = `${formatDistance(s.distance, distanceUnit)} · ${formatBearing(s.azimuth, angleUnit)}`;
      return new maplibregl.Marker({ element: el }).setLngLat([(s.from[0] + s.to[0]) / 2, (s.from[1] + s.to[1]) / 2]).addTo(map);
    });
    return () => {
      map.off('style.load', draw);
    };
  }, [map, points, m, distanceUnit, angleUnit]);

  // Nettoyage à la fermeture.
  useEffect(
    () => () => {
      labelMarkers.current.forEach((mk) => mk.remove());
      hoverMarker.current?.remove();
      if (map.getLayer(VERTICES)) map.removeLayer(VERTICES);
      if (map.getLayer(LINE)) map.removeLayer(LINE);
      if (map.getSource(SOURCE)) map.removeSource(SOURCE);
    },
    [map],
  );

  // Profil : demandé seulement quand le panneau est ouvert, et refait si le tracé change.
  const key = JSON.stringify(points);
  useEffect(() => {
    if (!profileOpen || points.length < 2 || profile?.key === key) return;
    const ctrl = new AbortController();
    const timer = window.setTimeout(() => {
      fetchProfile(points, ctrl.signal).then(
        (data) => setProfile({ key, data }),
        () => !ctrl.signal.aborted && setProfile({ key, data: null, error: true }),
      );
    }, 400);
    return () => {
      ctrl.abort();
      window.clearTimeout(timer);
    };
  }, [profileOpen, key, points, profile?.key]);

  // Point du profil survolé → repère sur la carte.
  useEffect(() => {
    hoverMarker.current?.remove();
    hoverMarker.current = null;
    if (!hover) return;
    const el = document.createElement('div');
    el.className = 'measure-hover';
    hoverMarker.current = new maplibregl.Marker({ element: el }).setLngLat([hover.lon, hover.lat]).addTo(map);
  }, [hover, map]);

  const current = profile?.key === key ? profile : null;

  return (
    <div className="player-panel measure-panel" role="dialog" aria-label={t('tools.measure')}>
      <div className="topbar" style={{ marginBottom: 4 }}>
        <button className="link-button" aria-expanded={!collapsed} onClick={() => setCollapsed((c) => !c)}>
          <strong style={{ color: 'var(--gold)' }}>{t('tools.measure')}</strong>{' '}
          <span className="data">{formatDistance(m.total, distanceUnit)}</span> {collapsed ? '▴' : '▾'}
        </button>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {!collapsed && (
        <>
          {points.length < 2 ? (
            <p className="hint">{t('tools.measureHint')}</p>
          ) : (
            <ol className="measure-list data">
              {m.segments.map((s, i) => (
                <li key={i}>
                  {formatDistance(s.distance, distanceUnit)} · {formatBearing(s.azimuth, angleUnit)}
                  {i > 0 && <span className="dim"> · {t('tools.turn', { deg: Math.round(m.turns[i - 1]!) })}</span>}
                </li>
              ))}
            </ol>
          )}
          <div className="row-actions">
            <button className="btn" disabled={points.length < 2} onClick={() => setPoints((p) => p.slice(0, -1))}>{t('objects.undo')}</button>
            <button className="btn" disabled={!myPosition} onClick={() => myPosition && setPoints((p) => [myPosition, ...p])}>{t('tools.fromMe')}</button>
            <button className="btn" aria-expanded={profileOpen} disabled={points.length < 2} onClick={() => setProfileOpen((o) => !o)}>
              {t('tools.profile')} {profileOpen ? '▾' : '▸'}
            </button>
          </div>
        </>
      )}
      {profileOpen && points.length >= 2 && (
        <div className="profile-box">
          {!current ? (
            <p className="dim">{t('common.loading')}</p>
          ) : current.error ? (
            <p className="error">{t('tools.profileError')}</p>
          ) : !current.data ? (
            <p className="dim">{t('tools.profileNoData')}</p>
          ) : (
            <>
              <div className="data">
                ▲ {Math.round(current.data.gain)} m · ▼ {Math.round(current.data.loss)} m · {t('tools.minMax', { min: Math.round(current.data.min), max: Math.round(current.data.max) })}
              </div>
              {!collapsed && <ProfileChart profile={current.data} onHover={setHover} />}
              <p className="hint">{t('tools.profileSource')}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
