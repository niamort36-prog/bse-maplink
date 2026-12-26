import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap } from 'maplibre-gl';
import type { Game, LiveMember } from '@bse/shared';
import { api } from '../api/client';
import { useSession } from '../state/session';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { Terrain3dToggle } from '../map/Terrain3dToggle';
import { useLiveLayer } from '../map/liveLayer';
import { useLiveGame } from '../live/useLiveGame';
import { LiveBadge } from '../live/LiveBadge';
import { errorMessage } from '../ui/errors';
import { Icon, type IconName } from '../ui/Icon';
import { useMapObjects } from '../objects/useMapObjects';
import { MapObjectTools } from '../objects/MapObjectTools';
import { useChat } from '../chat/useChat';
import { ChatPanel } from '../chat/ChatPanel';
import { OrdersPanel } from '../chat/OrdersPanel';
import { ZONE_TYPE_COLORS, type ZoneShape } from '@bse/shared';
import { autoGridSize } from '../zones/draw';
import { useZones } from '../zones/useZones';
import { useZonesLayer } from '../map/zonesLayer';
import { ZoneDrawer } from '../zones/ZoneDrawer';
import { ZoneForm } from '../zones/ZoneForm';
import { ZonesPanel } from '../zones/ZonesPanel';
import { JournalPanel } from '../zones/JournalPanel';
import { ReportsPanel } from '../moderation/ReportsPanel';
import { useReports } from '../moderation/useReports';
import { usePerks } from '../perks/usePerks';
import { usePerksLayer } from '../map/perksLayer';
import { mmss } from '../perks/PerkBar';
import { perkPhase } from '@bse/shared';
import { useFlags } from '../flags/useFlags';
import { flagAt, useFlagsLayer } from '../map/flagsLayer';
import { FlagsLivePanel } from '../flags/FlagsLivePanel';
import { ScorePanel } from '../flags/ScoreBoard';
import { useEscort } from '../escort/useEscort';
import { useMortars } from '../mortar/useMortars';
import { useMortarLayer } from '../map/mortarLayer';
import { treatingMarks, useMedicLayer } from '../map/medicLayer';
import { useMedic } from '../medic/useMedic';
import { EscortStatus } from '../escort/EscortEditor';
import { useEscortLayer } from '../map/escortLayer';
import { useRush } from '../rush/useRush';
import { RushStatus } from '../rush/RushPanels';
import { arrowNames, frontOf } from '../flags/model';
import { UnitFilterPanel } from '../live/UnitFilterPanel';
import { NO_FILTER, type UnitFilter } from '../live/features';
import { useRushLayer } from '../map/rushLayer';
import { useBr } from '../br/useBr';
import { BrStatus } from '../br/BrPanels';
import { useBrLayer } from '../map/brLayer';
import { useOverlaysLayer } from '../map/overlaysLayer';
import { useOverlays } from '../overlays/useOverlays';
import { OverlaysPanel } from '../overlays/OverlaysPanel';
import { StopGame } from './StopGame';
import { OrgaAlerts } from './OrgaAlerts';


const ORGA_OWNER = { membershipId: null, name: 'Orga', teamId: null, unitId: null };

/** Fenêtres à droite de la carte : icône et nom (le nom ne s'écrit que pour celle qui est ouverte). */
const SIDE_TABS = {
  players: ['group', 'live.players'],
  chat: ['mail', 'chat.title'],
  orders: ['whistle', 'orders.title'],
  zones: ['grid', 'zones.title'],
  images: ['image', 'overlays.title'],
  flags: ['flag', 'flags.title'],
  escort: ['pin', 'escort.title'],
  rush: ['ranks', 'rush.title'],
  br: ['ring', 'br.title'],
  journal: ['list', 'journal.title'],
  reports: ['alert', 'moderation.console.title'],
} as const satisfies Record<string, readonly [IconName, string]>;
type SideTab = keyof typeof SIDE_TABS;

/**
 * Vue live omnisciente de l'orga (§3.2) : toutes les équipes, dans leurs
 * vraies couleurs (§4.3). Le serveur n'envoie cette vue qu'aux orgas.
 */
export function LiveTab({ game, onChanged }: { game: Game; /** Statut changé d'ici : la page relit la partie. */ onChanged: () => void }) {
  const { t, i18n } = useTranslation();
  const token = useSession((s) => s.token);
  const basemap = useSettings((s) => s.basemap);
  const [map, setMap] = useState<MlMap | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const live = useLiveGame({ token, watchGameId: game.id });
  const [unitFilter, setUnitFilter] = useState<UnitFilter>(NO_FILTER);
  const viewer = useMemo(() => ({ teamId: null, omniscient: true, filter: unitFilter }), [unitFilter]);

  useLiveLayer(map, live.snapshot, viewer, live.clockSkew, (sym) => {
    if (sym.kind === 'member') setSelected(sym.id);
    else map?.easeTo({ center: [sym.lon, sym.lat], zoom: (live.snapshot?.aggregationZoom ?? 15) + 1 });
  });

  const objects = useMapObjects({ socket: live.socket, gameId: game.id, as: 'orga', owner: ORGA_OWNER });
  const labels = useMemo(() => ({ order: t('orders.incoming') }), [t]);
  const chat = useChat({ socket: live.socket, gameId: game.id, as: 'orga', me: ORGA_OWNER, labels });
  const reports = useReports(game.id, live.socket);
  const [sideTab, setSideTab] = useState<SideTab>('players');
  const zones = useZones({ socket: live.socket, gameId: game.id, as: 'orga' });
  const [zoneId, setZoneId] = useState<string | null>(null);
  const [drawing, setDrawing] = useState<ZoneShape | 'grid' | null>(null);
  const perks = usePerks({ socket: live.socket, gameId: game.id, as: 'orga' });
  const teamColors = useMemo(() => new Map((live.snapshot?.teams ?? []).map((tm) => [tm.id, tm.color])), [live.snapshot?.teams]);
  usePerksLayer(map, perks.activations, null, teamColors);
  // Drapeaux (D71) : vraies couleurs d'équipe ; un clic ouvre leur liste à côté.
  const flags = useFlags({ socket: live.socket, gameId: game.id, as: 'orga' });
  const [flagId, setFlagId] = useState<string | null>(null);
  const flagViewer = useMemo(() => ({ teamId: null, colors: teamColors, names: arrowNames(live.snapshot?.teams ?? [], t('flags.arrowAll')) }), [teamColors, live.snapshot?.teams, t]);
  const flagLocks = useMemo(() => new Set(perks.activations.filter((a) => a.perkId === 'flagLock' && !a.neutralizedAt && a.flagId).map((a) => a.flagId!)), [perks.activations]);
  useFlagsLayer(
    map,
    flags.flags,
    flagViewer,
    flagLocks,
    (id) => {
      setFlagId(id);
      setSideTab('flags');
    },
    { captures: flags.captures, zoneDiameter: flags.rules.captureDelay.enabled ? flags.rules.captureDelay.diameter : null, front: flags.rules.frontLine, ...frontOf(flags.rules, zones.zones) },
  );
  const showFlags = game.modes.includes('flags') || flags.flags.length > 0;
  const zone = zones.zones.find((z) => z.id === zoneId) ?? null;
  const zonesFrozen = game.status === 'ended' || game.status === 'archived';
  // BravoSierraMortar (D79) : tous les mortiers et tirs, vus par l'orga.
  const mortars = useMortars({ socket: live.socket, gameId: game.id, as: 'orga' });
  useMortarLayer(map, mortars.state, null);
  // BSE Médical (D103) : croix sur les joueurs en train de soigner, si l'option est choisie.
  const medic = useMedic({ socket: live.socket, gameId: game.id, as: 'orga' });
  useMedicLayer(map, useMemo(() => treatingMarks(live.snapshot?.members ?? [], live.snapshot?.teams ?? [], medic.treating), [live.snapshot, medic.treating]));
  // Escorte (D77) : avancement en direct et chemin imposé sur la carte.
  const escort = useEscort({ socket: live.socket, gameId: game.id, as: 'orga' });
  useEscortLayer(map, game.modes.includes('escort') ? escort.state : null, zones.zones);
  // Ruée (D87) : vraies couleurs d'équipe ; effectifs dans l'onglet.
  const rush = useRush({ socket: live.socket, gameId: game.id, as: 'orga' });
  const rushColors = useMemo(
    () => ({ attackers: teamColors.get(rush.state?.attackerTeamId ?? '') ?? '#4DA3FF', defenders: [...teamColors].find(([id]) => id !== rush.state?.attackerTeamId)?.[1] ?? '#FF4D4D' }),
    [teamColors, rush.state?.attackerTeamId],
  );
  useRushLayer(map, game.modes.includes('rush') ? rush.state : null, zones.zones, rushColors);
  // Battle Royale (D99).
  const br = useBr({ socket: live.socket, gameId: game.id, as: 'orga' });
  const overlays = useOverlays({ socket: live.socket, gameId: game.id, as: 'orga' });
  useOverlaysLayer(map, game.id, overlays.overlays, 'orga');
  useBrLayer(map, game.modes.includes('br') ? br.state : null);
  useZonesLayer(map, zones.zones, zoneId, (id) => {
    if (drawing || !id) return;
    setZoneId(id);
    setSideTab('zones');
  });
  const guard = async <T,>(fn: () => Promise<T>) => {
    setError(null);
    try {
      return await fn();
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
      return undefined;
    }
  };
  const writable = game.status !== 'archived';
  const now = Date.now() + live.clockSkew;
  const members = live.snapshot?.members ?? [];
  const teams = live.snapshot?.teams ?? [];
  const units = live.snapshot?.units ?? [];
  const orgaTeams = useMemo(() => teams.map((tm) => ({ id: tm.id, name: tm.name })), [teams]);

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
        <Terrain3dToggle />
        <MapObjectTools
          gameId={game.id}
          map={map}
          objects={objects.objects}
          create={objects.create}
          update={objects.update}
          remove={objects.remove}
          canEdit={() => game.status !== 'archived' && game.status !== 'ended'}
          // L'orga prépare sa carte (avant ou pendant la partie) : partage par équipe ou à tous.
          canCreate={game.status !== 'archived' && game.status !== 'ended'}
          orgaTeams={orgaTeams}
          defaultScope="all"
          myPosition={null}
          teammates={[]}
          hasUnit={false}
          paused={drawing !== null}
          onPressFeature={(p) => {
            const id = map ? flagAt(map, p) : null;
            if (id) {
              setFlagId(id);
              setSideTab('flags');
            }
            return id !== null;
          }}
        />
        {map && drawing && (
          <ZoneDrawer
            map={map}
            shape={drawing === 'grid' ? 'rectangle' : drawing}
            onCancel={() => setDrawing(null)}
            onDone={({ geometry, radius }) => {
              const kind = drawing;
              setDrawing(null);
              const base = { color: '#FFD24D', fillOpacity: 0.15, width: 2, dashed: false, pattern: 'none', fillPattern: 'solid', iconKey: null, radius, gridSize: null } as const;
              void guard(() =>
                zones.create(
                  kind === 'grid' && geometry.type === 'Polygon'
                    ? {
                        name: t('zones.gridDefaultName', { n: zones.zones.filter((z) => z.type === 'grid').length + 1 }),
                        shape: 'rectangle',
                        type: 'grid',
                        geometry,
                        style: { ...base, color: ZONE_TYPE_COLORS.grid, fillOpacity: 0, gridSize: autoGridSize(geometry.coordinates[0]!) },
                      }
                    : { name: t('zones.defaultName', { n: zones.zones.length + 1 }), shape: kind as ZoneShape, geometry, style: base },
                ),
              ).then((z) => {
                if (z) setZoneId(z.id);
              });
            }}
          />
        )}
        <div className="map-hud">
          <LiveBadge connection={live.connection} />
          <div className="dim" style={{ marginTop: 4 }}>
            {t('live.members', { count: members.length })} · {objects.objects.length} {t('objects.objects').toLowerCase()}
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
        <OrgaAlerts gameId={game.id} messages={chat.messages} onLocate={locate} />
        <StopGame gameId={game.id} status={live.snapshot?.gameStatus ?? game.status} orders={chat.orders} guard={guard} onChanged={onChanged} />
        <div className="chat-tabs live-tabs" role="tablist">
          {(Object.keys(SIDE_TABS) as SideTab[]).filter((x) => (x !== 'flags' || showFlags) && ((x !== 'escort' && x !== 'rush' && x !== 'br') || game.modes.includes(x))).map((x) => (
            <button key={x} role="tab" className="btn" aria-selected={sideTab === x} title={t(SIDE_TABS[x][1])} onClick={(e) => {
              setSideTab(x);
              // Sur téléphone, la ligne défile : la fenêtre choisie reste visible en entier.
              e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
            }}>
              <Icon name={SIDE_TABS[x][0]} /> <span className="tab-label">{t(SIDE_TABS[x][1])}</span>
              {x === 'chat' && sideTab !== 'chat' && chat.unread.total > 0 && <span className="count-badge">{chat.unread.total}</span>}
              {x === 'reports' && reports.open > 0 && <span className="count-badge" title={t('moderation.console.open', { n: reports.open })}>{reports.open}</span>}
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
          <OrdersPanel chat={chat} teams={teams} units={units} canWrite={writable} onLocate={locate} />
        )}
        {sideTab === 'zones' &&
          (zone ? (
            <ZoneForm
              key={`${zone.id}-${zone.updatedAt}`}
              zone={zone}
              teams={teams}
              members={members}
              readOnly={zonesFrozen}
              onSave={(patch) => guard(() => zones.update(zone.id, patch))}
              onDelete={() => guard(() => zones.remove(zone.id)).then(() => setZoneId(null))}
              onClose={() => setZoneId(null)}
            />
          ) : (
            <ZonesPanel
              zones={zones.zones}
              selected={zoneId}
              readOnly={zonesFrozen}
              onDraw={(s) => {
                setZoneId(null);
                setDrawing(s);
              }}
              onSelect={(z) => setZoneId(z.id)}
            />
          ))}
        {sideTab === 'escort' && (
          <section className="panel stack">
            <EscortStatus
              state={escort.state}
              zones={zones.zones}
              teams={teams}
              running={(live.snapshot?.gameStatus ?? game.status) === 'running'}
              now={perks.now}
              readOnly={game.status === 'archived'}
              onReset={() => void guard(() => escort.reset())}
            />
          </section>
        )}
        {sideTab === 'images' && (
          <section className="panel stack">
            <OverlaysPanel map={map} gameId={game.id} ov={overlays} teams={teams} readOnly={game.status === 'archived'} onError={(e) => setError(errorMessage(e, t, i18n.language))} />
          </section>
        )}
        {sideTab === 'br' && (
          <section className="panel stack">
            <BrStatus
              state={br.state}
              names={new Map(members.map((m) => [m.membershipId, m.callsign || m.nickname]))}
              teams={teams}
              readOnly={game.status === 'archived'}
              onEliminate={(id) => void guard(() => br.eliminate(id))}
              onRevive={(id) => void guard(() => br.revive(id))}
              onReset={() => void guard(() => br.reset())}
            />
          </section>
        )}
        {sideTab === 'rush' && (
          <section className="panel stack">
            <RushStatus state={rush.state} zones={zones.zones} teams={teams} readOnly={game.status === 'archived'} onReset={() => void guard(() => rush.reset())} onAssign={(z, side) => void guard(() => rush.assign(z, side))} />
          </section>
        )}
        {sideTab === 'flags' && game.flagRules.scoring.enabled && (
          <section className="panel stack">
            <ScorePanel
              score={flags.score}
              rules={game.flagRules.scoring}
              teams={teams}
              running={(live.snapshot?.gameStatus ?? game.status) === 'running'}
              now={perks.now}
              readOnly={game.status === 'archived'}
              onAdjust={(teamId, delta, reason) => guard(() => flags.adjustScore({ teamId, delta, reason })).then(() => undefined)}
              onReset={() => guard(() => flags.resetScore()).then(() => undefined)}
            />
          </section>
        )}
        {sideTab === 'flags' && (
          <FlagsLivePanel
            flags={flags.flags}
            teams={teams}
            selected={flagId}
            activations={perks.activations}
            captures={flags.captures}
            now={perks.now}
            readOnly={zonesFrozen}
            onPatch={(id, patch) => void guard(() => flags.update(id, patch))}
            onLocate={(f) => {
              setFlagId(f.id);
              locate(f.position[0], f.position[1]);
            }}
          />
        )}
        {sideTab === 'reports' && <ReportsPanel reports={reports.reports} resolve={reports.resolve} canAct={game.status !== 'archived'} />}
        {sideTab === 'journal' && <JournalPanel gameId={game.id} socket={live.socket} members={members} teams={teams} />}
        {sideTab === 'players' && (
          <details className="fold panel">
            <summary>{t('unitFilter.title')}{unitFilter.display !== 'auto' || unitFilter.hiddenUnits.size + unitFilter.hiddenTeams.size > 0 ? ` · ${t('unitFilter.active')}` : ''}</summary>
            <UnitFilterPanel teams={live.snapshot?.teams ?? []} units={live.snapshot?.units ?? []} filter={unitFilter} onChange={setUnitFilter} />
          </details>
        )}
        {sideTab === 'players' && perks.activations.length > 0 && (
          <section className="panel">
            <h3 style={{ margin: '0 0 0.5rem' }}>{t('perks.running')}</h3>
            <ul className="rows">
              {perks.activations.map((a) => {
                const phase = perkPhase(a, perks.now);
                return (
                  <li key={a.id} className="row">
                    <button className="link-button" onClick={() => locate(a.center[0], a.center[1])}>
                      <span className="swatch" style={{ background: teamColors.get(a.teamId) }} /> <strong>{t(`perks.ids.${a.perkId}`)}</strong>
                      <span className="dim">
                        {' · '}
                        {a.launchedBy} · {t(`perks.phase.${phase}`)} · {mmss(Date.parse(phase === 'inbound' ? a.startsAt : a.endsAt) - perks.now)}
                      </span>
                    </button>
                    {writable && (
                      <button className="btn" onClick={() => void guard(() => api(`/games/${game.id}/perks/activations/${a.id}`, { method: 'DELETE' }))}>
                        {t('perks.stop')}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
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
                    <button className="link-button player-line" aria-pressed={selected === m.membershipId} title={`${m.online ? t('live.connected') : t('live.disconnected')} · ${seen(m)}`} onClick={() => flyTo(m)}>
                      <strong style={{ opacity: m.online ? 1 : 0.55 }}>{m.callsign || m.nickname}</strong>
                      <span className="dim">
                        {[units.find((u) => u.id === m.unitId)?.name, t(`roles.${m.individualRole}`)].filter(Boolean).join(' · ')}
                        {/* Dernière position écrite seulement quand elle date : le reste du temps, c'est du bruit. */}
                        {(!m.online || !m.position || now - Date.parse(m.position.recordedAt) > 60_000) && ` · ${m.online ? '' : `${t('live.disconnected')} · `}${seen(m)}`}
                      </span>
                      {m.status === 'alive' ? <span className="online-dot" data-on={m.online || undefined} /> : <span className={`status-pill status-${m.status}`}>{t(`playerStatus.${m.status}`)}</span>}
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
