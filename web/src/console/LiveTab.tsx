import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap } from 'maplibre-gl';
import type { Game, LiveMember } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { useLiveLayer } from '../map/liveLayer';
import { useLiveGame } from '../live/useLiveGame';
import { LiveBadge } from '../live/LiveBadge';
import { errorMessage } from '../ui/errors';
import { useMapObjects } from '../objects/useMapObjects';
import { MapObjectTools } from '../objects/MapObjectTools';
import { useChat } from '../chat/useChat';
import { ChatPanel } from '../chat/ChatPanel';
import { OrdersPanel } from '../chat/OrdersPanel';

const ORGA_ACTOR = { kind: 'orga' as const };

const ORGA_OWNER = { membershipId: null, name: 'Orga', teamId: null, unitId: null };

const STATUS_ICON = { alive: '●', hit: '✕', medic: '✚', out: '–' } as const;

/**
 * Vue live omnisciente de l'orga (§3.2) : toutes les équipes, dans leurs
 * vraies couleurs (§4.3). Le serveur n'envoie cette vue qu'aux orgas.
 */
export function LiveTab({ game }: { game: Game }) {
  const { t, i18n } = useTranslation();
  const token = useSession((s) => s.token);
  const basemap = useSettings((s) => s.basemap);
  const [map, setMap] = useState<MlMap | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useLiveGame({ token, watchGameId: game.id });
  const viewer = useMemo(() => ({ teamId: null, omniscient: true }), []);

  useLiveLayer(map, live.snapshot, viewer, live.clockSkew, (sym) => {
    if (sym.kind === 'member') setSelected(sym.id);
    else map?.easeTo({ center: [sym.lon, sym.lat], zoom: (live.snapshot?.aggregationZoom ?? 15) + 1 });
  });

  const objects = useMapObjects({ socket: live.socket, gameId: game.id, as: 'orga', owner: ORGA_OWNER });
  const labels = useMemo(() => ({ order: t('orders.incoming') }), [t]);
  const chat = useChat({ socket: live.socket, gameId: game.id, as: 'orga', me: ORGA_OWNER, labels });
  const [sideTab, setSideTab] = useState<'players' | 'chat' | 'orders'>('players');
  const writable = game.status !== 'archived';
  const now = Date.now() + live.clockSkew;
  const members = live.snapshot?.members ?? [];
  const teams = live.snapshot?.teams ?? [];
  const units = live.snapshot?.units ?? [];

  const locate = (lon: number, lat: number) => map?.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 17) });

  const flyTo = (m: LiveMember) => {
    setSelected(m.membershipId);
    if (m.position && map) map.easeTo({ center: [m.position.lon, m.position.lat], zoom: Math.max(map.getZoom(), 17) });
  };

  const remove = async (m: LiveMember) => {
    if (!confirm(t('live.removeConfirm', { name: m.callsign || m.nickname }))) return;
    setError(null);
    try {
      await api(`/games/${game.id}/members/${m.membershipId}`, { method: 'DELETE' });
      if (selected === m.membershipId) setSelected(null);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  const seen = (m: LiveMember) => {
    if (!m.position) return t('live.never');
    const s = Math.max(0, Math.round((now - Date.parse(m.position.recordedAt)) / 1000));
    if (s < 60) return t('live.lastSeen', { s });
    if (s < 3600) return t('live.lastSeenMin', { m: Math.floor(s / 60) });
    return t('live.lastSeenHour', { h: Math.floor(s / 3600) });
  };

  return (
    <div className="live-console">
      <div className="live-map panel" style={{ padding: 0 }}>
        <TacticalMap basemap={basemap} bounds={game.bounds} fitToBounds onReady={setMap} />
        <MapObjectTools
          map={map}
          objects={objects.objects}
          create={objects.create}
          update={objects.update}
          remove={objects.remove}
          canEdit={() => game.status !== 'archived' && game.status !== 'ended'}
          canCreate={false}
          myPosition={null}
          teammates={[]}
          hasUnit={false}
        />
        <div className="map-hud">
          <LiveBadge connection={live.connection} />
          <div className="dim" style={{ marginTop: 4 }}>
            {t(`status.${live.snapshot?.gameStatus ?? game.status}`)} · {t('live.members', { count: members.length })} · {objects.objects.length} {t('objects.objects').toLowerCase()}
          </div>
        </div>
      </div>

      <aside className="live-side">
        {error && <p className="error" role="alert">{error}</p>}
        {live.alerts.map((a) => (
          <div key={a.id} className="panel live-alert" role="alert">
            <strong>{a.type === 'gps_anomaly' ? t('live.gpsAnomaly') : t('live.alert')}</strong>
            {' — '}
            {members.find((m) => m.membershipId === a.membershipId)?.nickname ?? ''} {a.message}
            <button className="btn" onClick={() => live.dismissAlert(a.id)}>{t('live.dismiss')}</button>
          </div>
        ))}
        <div className="chat-tabs" role="tablist">
          {(['players', 'chat', 'orders'] as const).map((x) => (
            <button key={x} role="tab" className="btn" aria-selected={sideTab === x} onClick={() => setSideTab(x)}>
              {t(x === 'players' ? 'live.players' : x === 'chat' ? 'chat.title' : 'orders.title')}
              {x === 'chat' && sideTab !== 'chat' && chat.unread.total > 0 && <span className="count-badge">{chat.unread.total}</span>}
            </button>
          ))}
        </div>
        {sideTab === 'chat' && (
          <ChatPanel
            embedded
            chat={chat}
            mode="orga"
            me={{ membershipId: null, level: 0, hasUnit: false }}
            teammates={members.map((m) => ({ id: m.membershipId, name: m.callsign || m.nickname }))}
            teams={teams}
            quickMessages={[]}
            myPosition={null}
            canWrite={writable}
            onLocate={locate}
          />
        )}
        {sideTab === 'orders' && (
          <OrdersPanel embedded chat={chat} actor={ORGA_ACTOR} teams={teams} units={units} myPosition={null} canWrite={writable} onLocate={locate} />
        )}
        {sideTab === 'players' && teams.map((team) => {
          const list = members.filter((m) => m.teamId === team.id);
          return (
            <section key={team.id} className="panel">
              <h3 style={{ margin: '0 0 0.5rem' }}>
                <span className="swatch" style={{ background: team.color }} /> {team.name} <span className="dim">({list.length})</span>
              </h3>
              <ul className="rows">
                {list.map((m) => (
                  <li key={m.membershipId} className="row" aria-selected={selected === m.membershipId}>
                    <button className="link-button" aria-pressed={selected === m.membershipId} onClick={() => flyTo(m)}>
                      <span className={`status-${m.status}`} title={t(`playerStatus.${m.status}`)}>
                        <span aria-hidden>{STATUS_ICON[m.status]}</span>
                      </span>{' '}
                      <strong style={{ opacity: m.online ? 1 : 0.55 }}>{m.callsign || m.nickname}</strong>
                      <span className="dim">
                        {' · '}
                        {t(`roles.${m.individualRole}`)}
                        {m.unitId && ` · ${units.find((u) => u.id === m.unitId)?.name ?? ''}`}
                        {' · '}
                        {m.online ? t('live.connected') : t('live.disconnected')}
                        {' · '}
                        {seen(m)}
                      </span>
                    </button>
                    {selected === m.membershipId && game.status !== 'archived' && (
                      <button className="btn" onClick={() => void remove(m)}>{t('live.remove')}</button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </aside>
    </div>
  );
}
