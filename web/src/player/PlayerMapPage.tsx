import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { BASEMAPS } from '../map/basemaps';
import { TacticalMap } from '../map/TacticalMap';
import { useGeolocation } from '../platform/geolocation';
import { useWakeLock } from '../platform/wakeLock';
import { useSettings } from '../state/settings';
import { ServerBadge } from '../ui/ServerBadge';
import { usePlayerProfile } from './usePlayerProfile';
import { PlayerMenu } from './PlayerMenu';

/** Écran carte du joueur (§4.2). Sans session de partie, c'est un simple aperçu de carte. */
export function PlayerMapPage() {
  const { t } = useTranslation();
  const settings = useSettings();
  const geo = useGeolocation();
  const [layersOpen, setLayersOpen] = useState(false);
  const [followHeading, setFollowHeading] = useState(false);
  const [recenter, setRecenter] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const { profile, offline } = usePlayerProfile();
  useWakeLock(settings.keepAwake);

  const fix = geo.kind === 'fix' ? geo.fix : null;

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => {});
  };

  return (
    <div style={{ position: 'fixed', inset: 0 }}>
      <TacticalMap
        basemap={settings.basemap}
        fix={fix}
        followHeading={followHeading}
        recenterSignal={recenter}
        bounds={profile?.game.bounds ?? null}
        fitToBounds
      />

      <div className="map-hud">
        <ServerBadge />
        {profile && (
          <div style={{ marginTop: 6 }}>
            <strong style={{ color: 'var(--gold)' }}>{profile.callsign || profile.nickname}</strong>
            <span className="dim"> · {profile.rankLabel}{profile.unit ? ` · ${profile.unit.name}` : ''}</span>
            {offline && <div className="hint">{t('player.offlineProfile')}</div>}
          </div>
        )}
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
        {profile ? (
          <button className="btn btn-icon" aria-label={t('player.menu')} aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>☰</button>
        ) : (
          <Link className="btn btn-icon" to="/" aria-label={t('common.back')}>←</Link>
        )}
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

      {menuOpen && profile && <PlayerMenu profile={profile} onClose={() => setMenuOpen(false)} />}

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
