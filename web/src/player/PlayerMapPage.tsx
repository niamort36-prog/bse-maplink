import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BASEMAPS } from '../map/basemaps';
import { TacticalMap } from '../map/TacticalMap';
import { useGeolocation } from '../platform/geolocation';
import { useWakeLock } from '../platform/wakeLock';
import { useSettings } from '../state/settings';
import { ServerBadge } from '../ui/ServerBadge';

/** Écran carte du joueur (§4.2). Phase 1 : fonds, position, contrôles. */
export function PlayerMapPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  const geo = useGeolocation();
  const [layersOpen, setLayersOpen] = useState(false);
  const [followHeading, setFollowHeading] = useState(false);
  const [recenter, setRecenter] = useState(0);
  useWakeLock(settings.keepAwake);

  const fix = geo.kind === 'fix' ? geo.fix : null;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <TacticalMap basemap={settings.basemap} fix={fix} followHeading={followHeading} recenterSignal={recenter} />

      <div className="map-hud">
        <ServerBadge />
        <div className="data" style={{ marginTop: 6 }}>
          {fix ? (
            <>
              {fix.lat.toFixed(5)} {fix.lon.toFixed(5)}
              <br />
              <span className="dim">{t('map.accuracy', { m: Math.round(fix.accuracy) })}</span>
            </>
          ) : (
            <span className="dim">
              {geo.kind === 'denied' ? t('map.geoDenied') : geo.kind === 'locating' ? t('map.locating') : t('map.noFix')}
            </span>
          )}
        </div>
      </div>

      <div className="map-controls">
        <Link className="btn btn-icon" to="/" aria-label={t('common.back')}>←</Link>
        <button className="btn btn-icon" aria-label={t('map.layers')} aria-expanded={layersOpen} onClick={() => setLayersOpen((o) => !o)}>
          ▦
        </button>
        <button className="btn btn-icon" aria-label={t('map.recenter')} disabled={!fix} onClick={() => setRecenter((n) => n + 1)}>
          ◎
        </button>
        <button
          className="btn btn-icon"
          aria-label={followHeading ? t('map.followHeading') : t('map.northUp')}
          aria-pressed={followHeading}
          onClick={() => setFollowHeading((f) => !f)}
        >
          {followHeading ? '⇧' : 'N'}
        </button>
        <button className="btn btn-icon" aria-label={t('map.night')} aria-pressed={settings.nightMode} onClick={() => settings.set({ nightMode: !settings.nightMode })}>
          ☾
        </button>
        <button className="btn btn-icon" aria-label={t('map.fullscreen')} onClick={toggleFullscreen}>
          ⛶
        </button>
      </div>

      {layersOpen && (
        <div className="layer-menu" role="menu" aria-label={t('map.layers')}>
          {BASEMAPS.map((b) => (
            <button
              key={b.id}
              role="menuitemradio"
              aria-checked={settings.basemap === b.id}
              aria-pressed={settings.basemap === b.id}
              className="btn"
              onClick={() => {
                settings.set({ basemap: b.id });
                setLayersOpen(false);
              }}
            >
              {t(b.labelKey)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
