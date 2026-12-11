import { useMemo, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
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
import { usePlayerSession } from '../state/playerSession';
import { useLiveGame } from '../live/useLiveGame';
import { usePositionSender } from '../live/usePositionSender';
import { useLiveLayer } from '../map/liveLayer';
import { LiveBadge } from '../live/LiveBadge';
import { StatusPicker } from '../live/StatusPicker';
import { canEditObject, LEVEL } from '@bse/shared';
import { useMapObjects } from '../objects/useMapObjects';
import { MapObjectTools } from '../objects/MapObjectTools';
import type { ShownObject } from '../objects/outbox';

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
  const token = usePlayerSession((st) => st.token);
  const endedReason = usePlayerSession((st) => st.endedReason);
  const [map, setMap] = useState<MlMap | null>(null);
  useWakeLock(settings.keepAwake);

  const fix = geo.kind === 'fix' ? geo.fix : null;
  const live = useLiveGame({ token: profile ? token : null });
  usePositionSender(profile ? fix : null, live.connection, settings.economy, live.sendPosition);

  const me = live.snapshot?.members.find((m) => m.membershipId === profile?.membershipId);
  const viewer = useMemo(
    () => ({ teamId: profile?.team?.id ?? null, omniscient: false, selfId: profile?.membershipId ?? null }),
    [profile?.team?.id, profile?.membershipId],
  );
  useLiveLayer(map, live.snapshot, viewer, live.clockSkew);

  const owner = useMemo(
    () => ({
      membershipId: profile?.membershipId ?? null,
      name: profile?.callsign || profile?.nickname || '',
      teamId: profile?.team?.id ?? null,
      unitId: profile?.unit?.id ?? null,
    }),
    [profile?.membershipId, profile?.callsign, profile?.nickname, profile?.team?.id, profile?.unit?.id],
  );
  const objects = useMapObjects({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player', owner });
  const members = live.snapshot?.members ?? [];
  const units = live.snapshot?.units ?? [];
  // Même règle que le serveur, pour ne proposer que ce qui sera accepté (le serveur tranche).
  const canEdit = (o: ShownObject) => {
    if (!profile) return false;
    const ownerMember = members.find((m) => m.membershipId === o.ownerMembershipId);
    return canEditObject(
      { kind: 'member', membershipId: profile.membershipId, teamId: profile.team?.id ?? null, unitId: profile.unit?.id ?? null, level: profile.level },
      { ...o, ownerLevel: ownerMember?.level ?? (o.ownerMembershipId ? LEVEL.player : null) },
      ownerMember?.unitId ?? o.unitId,
      units,
    );
  };
  const teammates = members
    .filter((m) => m.membershipId !== profile?.membershipId)
    .map((m) => ({ id: m.membershipId, name: m.callsign || m.nickname }));
  const gameStatus = live.snapshot?.gameStatus ?? profile?.game.status;
  const banner =
    gameStatus === 'paused' ? t('live.paused') : gameStatus === 'ended' || gameStatus === 'archived' ? t('live.ended') : gameStatus === 'open' || gameStatus === 'draft' ? t('live.notRunning') : null;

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
        onReady={setMap}
      />

      {profile && (
        <MapObjectTools
          map={map}
          objects={objects.objects}
          create={objects.create}
          update={objects.update}
          remove={objects.remove}
          canEdit={canEdit}
          canCreate={gameStatus !== 'ended' && gameStatus !== 'archived'}
          myPosition={fix ? [fix.lon, fix.lat] : null}
          teammates={teammates}
          hasUnit={profile.unit !== null}
        />
      )}
      {profile && banner && <div className="game-banner" role="status">{banner}</div>}
      {!profile && endedReason === 'revoked' && <div className="game-banner" role="alert">{t('live.revoked')}</div>}
      {profile && <StatusPicker
          status={me?.status ?? 'alive'}
          onChange={(status) => {
            live.sendStatus(status);
            // Affichage immédiat, même hors ligne : le serveur confirmera (ou corrigera) à la reconnexion.
            if (me) live.dispatch({ type: 'status', membershipId: me.membershipId, status });
          }}
        />}

      <div className="map-hud">
        {profile ? <LiveBadge connection={live.connection} /> : <ServerBadge />}
        {profile && (
          <div style={{ marginTop: 6 }}>
            <strong style={{ color: 'var(--gold)' }}>{profile.callsign || profile.nickname}</strong>
            <span className="dim"> · {profile.rankLabel}{profile.unit ? ` · ${profile.unit.name}` : ''}</span>
            {offline && <div className="hint">{t('player.offlineProfile')}</div>}
            {objects.pendingCount > 0 && <div className="hint">⟳ {t('objects.pendingCount', { count: objects.pendingCount })}</div>}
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
