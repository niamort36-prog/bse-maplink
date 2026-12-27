import { useBlocked } from '../moderation/blocks';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { BASEMAPS } from '../map/basemaps';
import { TacticalMap } from '../map/TacticalMap';
import { openLocationSettings, useGeolocation } from '../platform/geolocation';
import { useWakeLock } from '../platform/wakeLock';
import { useSettings } from '../state/settings';
import { ServerBadge } from '../ui/ServerBadge';
import { usePlayerProfile } from './usePlayerProfile';
import { PlayerMenu } from './PlayerMenu';
import { QuickGamePanel } from './QuickGamePanel';
import { SandboxPanel } from '../sandbox/SandboxPanel';
import { GameSandboxPanel, OrbatInvite } from '../sandbox/GameSandboxPanel';
import { ImportPanel } from '../sandbox/ImportPanel';
import { PrintPanel } from '../print/PrintPanel';
import { useWaitingGame } from '../sandbox/useWaitingGame';
import { useGhostLayer } from '../map/ghostLayer';
import { usePlayerSession } from '../state/playerSession';
import { useLiveGame } from '../live/useLiveGame';
import { usePositionSender } from '../live/usePositionSender';
import { memberAt, useLiveLayer } from '../map/liveLayer';
import { LiveBadge } from '../live/LiveBadge';
import { StatusStrip } from './StatusStrip';
import { HudBottom, HudButton, HudTop, useBars } from './HudBars';
import { OrgaAlertPanel } from './OrgaAlertPanel';
import { ChatBubbles } from '../chat/ChatBubbles';
import { objectiveOf, playerChannels, type ThreadKey } from '../chat/model';
import { EconomyPanel, type PerkOffer } from '../command/EconomyPanel';
import { useBattery } from '../platform/battery';
import { setLowPower } from '../map/power';
import { hasTypedText } from '../ui/typed';
import { useClock } from '../ui/useClock';
import { effectiveEconomy } from '../live/economy';
import { StatusPicker } from '../live/StatusPicker';
import { BLUFOR_COLOR, canEditObject, canLeadStance, channelOrderRecipients, FLAG_PERKS, LEVEL, missionIcons, missionOpen, REDFOR_SHADES, sandboxAllowedIn, sandboxCanEdit, stanceUnits, type PlayerStatus, type StanceInput } from '@bse/shared';
import { captureRatio, useFlags } from '../flags/useFlags';
import { flagAt, useFlagsLayer } from '../map/flagsLayer';
import { FlagPanel } from '../flags/FlagPanel';
import { useMapObjects } from '../objects/useMapObjects';
import { MapObjectTools } from '../objects/MapObjectTools';
import type { ShownObject } from '../objects/outbox';
import { useChat } from '../chat/useChat';
import { ChatPanel } from '../chat/ChatPanel';
import { orderGroups } from '../chat/model';
import { OrderAlert } from '../chat/OrderAlert';
import { StopAlert } from '../chat/StopAlert';
import { OrbatPanel } from '../orbat/OrbatPanel';
import { useGridLayer } from '../map/gridLayer';
import { Compass } from '../tools/Compass';
import { MeasureTool } from '../tools/MeasureTool';
import { LineOfSight } from '../tools/LineOfSight';
import { Bloodhound } from '../tools/Bloodhound';
import { useTrackLayer } from '../map/trackLayer';
import { COORD_FORMATS, formatCoords } from '../tools/coords';
import { anchorOf, bearing, formatDistance, type LonLat } from '../objects/geometry';
import { useZones } from '../zones/useZones';
import { useZonesLayer } from '../map/zonesLayer';
import { useZoneAlerts } from '../zones/useZoneAlerts';
import { ZoneAlerts } from '../zones/ZoneAlerts';
import { usePerks } from '../perks/usePerks';
import { usePerksLayer } from '../map/perksLayer';
import { PerkBar, mmss } from '../perks/PerkBar';
import { JamStatic } from '../perks/JamStatic';
import { OfflineMapPanel } from '../offline/OfflineMapPanel';
import { useDrones } from '../drones/useDrones';
import { LocationNotice, useLocationNotice } from './LocationNotice';
import { usePush } from './usePush';
import { isNative } from '../platform/native';
import { nativePost } from '../platform/nativeHttp';
import { ApiRequestError, apiBase } from '../api/client';
import { useDronesLayer } from '../map/dronesLayer';
import { DronesPanel } from '../drones/DronesPanel';
import { useMesh } from '../mesh/useMesh';
import { useMeshState } from '../mesh/meshSession';
import { MeshPanel } from '../mesh/MeshPanel';
import { DroneVideo } from '../drones/DroneVideo';
import { bboxOf, type Bbox } from '../offline/tiles';
import { errorMessage } from '../ui/errors';
import type { LiveSnapshot, MapGeometry, MissionAlertKind, Order, PositionInput, RefereeNote, ZoneAlert } from '@bse/shared';
import { notify, vibrate } from '../platform/notify';
import { beep } from '../platform/sound';
import { frontOf } from '../flags/model';
import { Icon, perkIcon } from '../ui/Icon';
import { MapSettingsPanel } from './MapSettingsPanel';
import { ScoreLine, victoryText } from '../flags/ScoreBoard';
import { useEscort } from '../escort/useEscort';
import { useMortars } from '../mortar/useMortars';
import { useMedic } from '../medic/useMedic';
import { useMortarLayer } from '../map/mortarLayer';
import { treatingMarks, useMedicLayer } from '../map/medicLayer';
import { EscortChip } from '../escort/EscortChip';
import { escortVictoryText } from '../escort/EscortEditor';
import { useEscortLayer } from '../map/escortLayer';
import { useRush } from '../rush/useRush';
import { RushChip } from '../rush/RushPanels';
import { useRushLayer } from '../map/rushLayer';
import { useBr } from '../br/useBr';
import { useOverlays } from '../overlays/useOverlays';
import { useOverlaysLayer } from '../map/overlaysLayer';
import { BrChip, BrWarningBanner } from '../br/BrPanels';
import { useBrLayer } from '../map/brLayer';

import { UnitFilterPanel } from '../live/UnitFilterPanel';
import { NO_FILTER, type UnitFilter } from '../live/features';
import { loadRoute, RouteTool } from '../tools/RouteTool';
import { RefereeAlerts, RefereePanel } from '../referee/RefereePanel';
import { missionsToAck, useMissions } from '../missions/useMissions';
import { useMissionIcons, useMissionMarkers } from '../missions/missionMarkers';
import { pointsOf, useCommand } from '../command/useCommand';
import { ReliefLegend } from '../map/ReliefLegend';
import { useStance } from '../stance/useStance';
import { placeSlots } from '../stance/ghosts';
import { PlayerWheel } from '../stance/PlayerWheel';
import { MemberCard } from '../stance/MemberCard';
import { StanceBar, StanceChip } from '../stance/StanceBar';
import { useVoice } from '../voice/useVoice';
import { useStanceLayer, type Ghost } from '../map/stanceLayer';

/** Le joueur ne connaît pas le nom des équipes adverses : « Nous » / « Adversaire » (D76). */
const NO_NAMES: ReadonlyMap<string, string> = new Map();

/** Carte brouillée : aucun marqueur ni dessin affiché (référence stable). */
const NO_OBJECTS: ShownObject[] = [];
const NO_GHOSTS: Ghost[] = [];
const NO_RIGHTS: string[] = [];

const pointsOfGeometry = (g: MapGeometry): LonLat[] => (g.type === 'Point' ? [g.coordinates] : g.type === 'LineString' ? g.coordinates : g.coordinates[0]!);

/** Cible du suivi « bloodhound » : un allié (position live) ou un objet de la carte. */
type Track = { kind: 'member' | 'object'; id: string; name: string };

/** Écran carte du joueur (§4.2). Sans session de partie, c'est un simple aperçu de carte. */
/** Durée du clignotement d'une zone signalée. */
const FLASH_MS = 12_000;

/**
 * Une carte par session : passer de la partie à son sandbox (D126), ou en revenir, repart d'un écran neuf,
 * sans rien garder de l'autre. Sandbox perdu et aucune partie en attente : retour à l'accueil.
 */
export function PlayerMapPage() {
  const profile = usePlayerSession((s) => s.profile);
  const navigate = useNavigate();
  const wasSandbox = useRef(false);
  useEffect(() => {
    if (wasSandbox.current && !profile) navigate('/', { replace: true });
    wasSandbox.current = !!profile?.game.sandbox;
  }, [profile, navigate]);
  return <PlayerMap key={profile?.game.sandbox ? profile.game.id : 'game'} />;
}

/** Vue quittée en passant de la partie à son sandbox, ou l'inverse : on reprend au même endroit. */
let leftView: { gameId: string; sandbox: boolean; view: { center: [number, number]; zoom: number } } | null = null;

function PlayerMap() {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  const battery = useBattery();
  const economy = effectiveEconomy(settings, battery);
  // Économie : la carte arrête ses clignotements décoratifs (map/power.ts).
  useEffect(() => setLowPower(economy.on), [economy.on]);
  const locationNotice = useLocationNotice();
  const [layersOpen, setLayersOpen] = useState(false);
  const [followHeading, setFollowHeading] = useState(false);
  const [recenter, setRecenter] = useState(0);
  // Suivi GPS : le bouton de position recentre et suit ; un geste sur la carte l'arrête.
  const [follow, setFollow] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [panel, setPanel] = useState<'chat' | 'orbat' | 'offline' | 'quick' | 'drones' | 'mesh' | 'settings' | 'units' | 'referee' | 'member' | 'sandbox' | 'import' | 'print' | 'economy' | 'perks' | 'alert' | null>(null);
  /** Bandeaux (D163) : derniers messages posés sur la carte, et fil où ouvrir la fenêtre complète. */
  const [bubbles, setBubbles] = useState(false);
  const [thread, setThread] = useState<ThreadKey | undefined>();
  /** Alerte à l'orga partie, pas encore confirmée par le serveur. */
  const [alertId, setAlertId] = useState<string | null>(null);
  /** Drone dont la vidéo occupe la moitié de l'écran (D65). */
  const [watching, setWatching] = useState<string | null>(null);
  // Juste après une sortie rapide (D59) : le menu s'ouvre directement sur l'invitation.
  const [inviteFirst, setInviteFirst] = useState(false);
  const { profile, offline, refresh: refreshProfile } = usePlayerProfile();
  // Sandbox (D125) : un plan à plusieurs, hors partie. Aucune position ne part, ni par le réseau ni par radio.
  const sandbox = !!profile?.game.sandbox;
  const sandboxHost = sandbox && profile!.level <= LEVEL.commander;
  // Sandbox ouvert depuis une partie (D126) : elle reste reliée, en transparence, et reçoit toujours ma position.
  const waiting = useWaitingGame(profile?.game.parentId ?? null);
  const token = usePlayerSession((st) => st.token);
  /** La partie qui suit ma position : l'active, celle qui attend derrière son sandbox, ou aucune. */
  const tracked = sandbox ? waiting.slot : profile && token ? { token, profile } : null;
  // App Android (D66) : pendant une partie, la position continue écran éteint (notification visible).
  const geo = useGeolocation(
    !locationNotice.pending,
    economy.on,
    tracked ? { title: t('native.trackingTitle', { game: tracked.profile.game.name }), message: t('native.trackingMessage') } : undefined,
  );
  const sendDirect = useMemo(
    () => (isNative && tracked ? (p: PositionInput) => nativePost(`${apiBase()}/api/v1/me/position`, tracked.token, p) : undefined),
    [tracked?.token], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const endedReason = usePlayerSession((st) => st.endedReason);
  const [map, setMap] = useState<MlMap | null>(null);
  const viewOf = profile?.game.parentId ?? profile?.game.id;
  const [startView] = useState(() => (leftView && leftView.gameId === viewOf && leftView.sandbox !== sandbox ? leftView.view : null));
  useEffect(() => {
    if (!map || !viewOf) return;
    const keep = () => {
      if (map.getZoom() < 7) return; // carte jamais placée : on laissera l'emprise ou ma position décider
      const { lng, lat } = map.getCenter();
      leftView = { gameId: viewOf, sandbox, view: { center: [lng, lat], zoom: map.getZoom() } };
    };
    keep();
    map.on('moveend', keep);
    return () => {
      map.off('moveend', keep);
    };
  }, [map, viewOf, sandbox]);
  const [measureFrom, setMeasureFrom] = useState<LonLat | null>(null);
  /** Perk choisi dans le bandeau (D167) : le prochain toucher de la carte le lance là. */
  const [aiming, setAiming] = useState<string | null>(null);
  // Cheminement par points de passage : repris à l'ouverture s'il en reste un pour cette partie.
  const [route, setRoute] = useState<{ start: LonLat | null } | null>(() => (profile && loadRoute(profile.game.id) ? { start: null } : null));
  const [routePlanning, setRoutePlanning] = useState(false);
  const [track, setTrack] = useState<Track | null>(null);
  /** Ligne de vue (D86) : depuis un point, un objet ou un allié. */
  const [sight, setSight] = useState<{ at: LonLat; name: string } | null>(null);
  useWakeLock(settings.keepAwake);

  const fix = geo.kind === 'fix' ? geo.fix : null;
  const live = useLiveGame({ token: profile ? token : null, cacheId: profile?.membershipId ?? null });
  // Un sandbox ne prévient personne (D125).
  usePush(token, profile && !profile.game.sandbox ? profile.game.id : null, live.connection === 'online');
  const trackedLive = sandbox ? waiting.live : live;
  const liveStatus = trackedLive.snapshot?.gameStatus ?? tracked?.profile.game.status;
  usePositionSender(tracked ? fix : null, trackedLive.connection, economy.on, trackedLive.sendPosition, tracked ? {
    membershipId: tracked.profile.membershipId,
    enabled: liveStatus === 'running' || liveStatus === 'paused',
    clockSkew: trackedLive.clockSkew,
    sendBacklog: trackedLive.sendBacklog,
  } : undefined, sendDirect);

  // Profil lu en cache faute de réseau : on le relit dès que le lien revient.
  useEffect(() => {
    if (offline && live.connection === 'online') refreshProfile();
  }, [offline, live.connection, refreshProfile]);
  const me = live.snapshot?.members.find((m) => m.membershipId === profile?.membershipId);
  // L'ORBAT a changé mon unité ou mon grade : on recharge le profil (droits, HUD).
  useEffect(() => {
    if (me && profile && (me.unitId !== (profile.unit?.id ?? null) || me.level !== profile.level)) refreshProfile();
  }, [me?.unitId, me?.level, profile?.unit?.id, profile?.level, refreshProfile]); // eslint-disable-line react-hooks/exhaustive-deps
  // Statut gardé avec le profil : « Mes parties » (D128) sait hors réseau que celle-ci est finie.
  const seenStatus = live.snapshot?.gameStatus;
  useEffect(() => {
    if (seenStatus && profile && seenStatus !== profile.game.status) refreshProfile();
  }, [seenStatus]); // eslint-disable-line react-hooks/exhaustive-deps
  // Filtre d'affichage des unités (local à l'appareil, affichage seulement).
  const [unitFilter, setUnitFilter] = useState<UnitFilter>(NO_FILTER);
  // Marshall (arbitre, D93) : vue omnisciente, comme l'orga, mais sans la console.
  const marshal = Boolean(profile?.marshal);
  // Profils d'options (D95) : outils retirés par l'orga (jamais au Marshall).
  const disabledList = live.snapshot?.disabledFeatures;
  const off = useMemo(() => new Set([...(marshal || sandboxHost ? [] : (disabledList ?? [])), ...waiting.toolsOff]), [marshal, sandboxHost, disabledList, waiting.toolsOff]);
  useGhostLayer(map, waiting.ghosts, waiting.live.clockSkew);
  useGridLayer(map, settings.mgrsGrid && !off.has('grid'), settings.gridFormat);
  useEffect(() => {
    if (off.has('bloodhound')) setTrack(null);
    if (off.has('lineOfSight')) setSight(null);
    if (off.has('measure')) setMeasureFrom(null);
    if (off.has('route')) setRoute(null);
  }, [off]);
  const viewer = useMemo(
    () => ({ teamId: profile?.team?.id ?? null, omniscient: marshal, selfId: profile?.membershipId ?? null, filter: unitFilter }),
    [profile?.team?.id, profile?.membershipId, unitFilter, marshal],
  );
  const setProfile = usePlayerSession((st) => st.setProfile);
  // Missions reçues (D94) : épinglées dans le chat, point sur la carte.
  const missions = useMissions({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  const openMissions = useMemo(() => missions.missions.filter(missionOpen), [missions.missions]);
  const shownMissionIcons = useMemo(() => openMissions.flatMap(missionIcons), [openMissions]);
  const missionAcks = missionsToAck(missions.missions, profile?.membershipId ?? null).length;
  // Bons points et avertissements d'un Marshall, reçus par le joueur noté (ou son unité).
  const [refNotes, setRefNotes] = useState<Array<RefereeNote & { key: string }>>([]);
  useEffect(() => {
    const socket = live.socket;
    if (!socket) return;
    const onNote = (n: RefereeNote) => {
      vibrate(n.kind === 'warning' ? [300, 100, 300, 100, 300] : [150]);
      setRefNotes((list) => [{ ...n, key: n.id }, ...list.filter((x) => x.id !== n.id)].slice(0, 3));
    };
    socket.on('referee:note', onNote);
    return () => {
      socket.off('referee:note', onNote);
    };
  }, [live.socket]);
  const zoneAlerts = useZoneAlerts();
  // Mission reçue, phase suivante, relance ou verdict (D120) : vibration, notification et bandeau.
  const pushAlert = zoneAlerts.push;
  useEffect(() => {
    const socket = trackedLive.socket;
    if (!socket) return;
    const onAlert = (a: { id: string; title: string; kind: MissionAlertKind }) => pushAlert({ zoneId: `mission-${a.id}`, zoneName: a.title, event: 'enter', message: t(`missions.alert.${a.kind}`), at: new Date().toISOString() });
    socket.on('mission:alert', onAlert);
    return () => {
      socket.off('mission:alert', onAlert);
    };
  }, [trackedLive.socket, pushAlert, t]);
  // Invité dans un sandbox de la partie (D126), et, depuis un sandbox, ce que la partie demande : ordre reçu, zone.
  const [invited, setInvited] = useState(0);
  const waitingId = sandbox ? waiting.slot?.profile.membershipId : null;
  useEffect(() => {
    const socket = trackedLive.socket;
    if (!socket) return;
    const onInvited = (s: { id: string; name: string; hostName: string }) => {
      setInvited((n) => n + 1);
      pushAlert({ zoneId: `sandbox-${s.id}`, zoneName: t('sandbox.title'), event: 'enter', message: t('sandbox.invited', { name: s.name, host: s.hostName }), at: new Date().toISOString() });
    };
    const onOrder = (o: Order) => {
      if (o.recipients.some((r) => r.membershipId === waitingId)) pushAlert({ zoneId: `order-${o.id}`, zoneName: t('orders.incoming'), event: 'enter', message: o.kind === 'stop' ? t('stop.waiting', { body: o.body }) : t('sandbox.orderWaiting', { name: o.senderName, body: o.body }), at: o.createdAt });
    };
    socket.on('sandbox:invited', onInvited);
    if (waitingId) {
      socket.on('order:new', onOrder);
      socket.on('zone:alert', pushAlert);
    }
    return () => {
      socket.off('sandbox:invited', onInvited);
      socket.off('order:new', onOrder);
      socket.off('zone:alert', pushAlert);
    };
  }, [trackedLive.socket, waitingId, pushAlert, t]);
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), 6000);
    return () => window.clearTimeout(id);
  }, [notice]);
  const flash = (text: string) => {
    setNotice(text);
    window.setTimeout(() => setNotice((cur) => (cur === text ? null : cur)), 5000);
  };
  const perks = usePerks({
    socket: live.socket,
    gameId: profile?.game.id ?? null,
    as: 'player',
    onJammed: (activationId) =>
      zoneAlerts.push({ zoneId: activationId, zoneName: t('perks.ids.drone'), event: 'exit', message: t('perks.signalLost'), at: new Date().toISOString() }),
    // Interception radio (D84) : le message adverse capté s'affiche comme une alerte.
    onIntercept: (m) => zoneAlerts.push({ zoneId: `${m.activationId}-${m.at}`, zoneName: t('perks.ids.radioIntercept'), event: 'enter', message: t('perks.intercepted', { body: m.body }), at: m.at }),
  });
  usePerksLayer(map, profile ? perks.activations : [], profile?.team?.id ?? null);
  // Carte brouillée par un brouilleur adverse (D61, décidé par le serveur) : plus que soi-même sur la carte.
  const jammed = !!perks.mapJammedUntil;
  // Ennemis révélés par nos drones et satellites (§5.1) : ajoutés à la photo pour être dessinés en REDFOR.
  const mapSnapshot = useMemo((): LiveSnapshot | null => {
    const snap = live.snapshot;
    if (snap && jammed) return { ...snap, members: snap.members.filter((m) => m.membershipId === profile?.membershipId) };
    if (!snap || perks.revealed.length === 0) return snap;
    const known = new Set(snap.members.map((m) => m.membershipId));
    const extra = perks.revealed
      .filter((r) => !known.has(r.membershipId))
      .map((r) => ({
        membershipId: r.membershipId,
        nickname: '',
        callsign: null,
        individualRole: r.individualRole,
        level: 5,
        teamId: r.teamId,
        unitId: null,
        status: 'alive' as const,
        online: true,
        position: { lon: r.lon, lat: r.lat, accuracy: null, heading: null, recordedAt: r.recordedAt },
      }));
    return { ...snap, members: [...snap.members, ...extra] };
  }, [live.snapshot, perks.revealed, jammed, profile?.membershipId]);
  useMissionMarkers(map, openMissions);
  useMissionIcons(map, shownMissionIcons);
  useLiveLayer(map, mapSnapshot, viewer, live.clockSkew);
  // Toucher un joueur, ou soi-même → sa roue (D121). Un drapeau garde la priorité ; pas pendant un tracé ou une mesure.
  const [wheel, setWheel] = useState<{ id: string; x: number; y: number } | null>(null);
  const [card, setCard] = useState<string | null>(null);
  const toolsBusy = useRef(false);
  const onToolsBusy = useCallback((busy: boolean) => void (toolsBusy.current = busy), []);
  const pickMember = (p: { x: number; y: number }) =>
    map && profile && !flagAt(map, p) ? memberAt(map, p, fix ? { id: profile.membershipId, at: [fix.lon, fix.lat] } : null) : null;
  type Tap = { point: { x: number; y: number }; lngLat: { lng: number; lat: number } };
  const tapRef = useRef<(e: Tap) => void>(() => {});
  tapRef.current = ({ point: p, lngLat }) => {
    if (aimed) {
      setAiming(null);
      return launchPerk(aimed.id, [lngLat.lng, lngLat.lat]);
    }
    if (toolsBusy.current || measureFrom || routePlanning) return;
    // Toucher la carte ferme la fenêtre ouverte (D169).
    if (!hasTypedText()) closeWindows();
    const id = pickMember(p);
    const rect = map?.getContainer().getBoundingClientRect();
    if (id && rect) setWheel({ id, x: p.x + rect.left, y: p.y + rect.top });
  };
  useEffect(() => {
    if (!map) return;
    const click = (e: Tap) => tapRef.current(e);
    map.on('click', click);
    return () => {
      map.off('click', click);
    };
  }, [map]);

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
  // Joueurs bloqués sur cet appareil (D108) : leurs marqueurs, dessins et photos ne s'affichent plus.
  const blocked = useBlocked(profile?.game.id ?? null);
  const shownObjects = useMemo(
    () => (blocked.length ? objects.objects.filter((o) => !o.ownerMembershipId || !blocked.includes(o.ownerMembershipId)) : objects.objects),
    [objects.objects, blocked],
  );
  const chat = useChat({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player', me: owner, labels: useMemo(() => ({ order: t('orders.incoming'), stop: t('stop.title') }), [t]) });
  useEffect(() => {
    if (!alertId || !chat.messages.some((m) => m.id === alertId && !m.pending)) return;
    setAlertId(null);
    setNotice(t('orgaAlert.sent'));
  }, [alertId, chat.messages, t]);
  // Refus du serveur : dit dans la fenêtre des messages ; fenêtre fermée (bulles, alerte), il se dit ici.
  useEffect(() => {
    if (chat.refused === null || panel === 'chat') return;
    setAlertId(null);
    setNotice(errorMessage(chat.refused, t, i18n.language));
  }, [chat.refused]); // eslint-disable-line react-hooks/exhaustive-deps
  // Alerte d'une zone que le joueur voit (géofence, escorte) : son contour clignote un moment.
  const [flashing, setFlashing] = useState<string[]>([]);
  const onZoneAlert = useCallback(
    (a: ZoneAlert) => {
      zoneAlerts.push(a);
      setFlashing((l) => [...l.filter((x) => x !== a.zoneId), a.zoneId]);
      window.setTimeout(() => setFlashing((l) => l.filter((x) => x !== a.zoneId)), FLASH_MS);
    },
    [zoneAlerts],
  );
  const zones = useZones({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player', onAlert: onZoneAlert });
  // Zone d'une mission reçue (D120) : montrée même si l'orga la cache d'habitude.
  const shownZones = useMemo(() => {
    const known = new Set(zones.zones.map((z) => z.id));
    return [...zones.zones, ...new Map(openMissions.flatMap((m) => (m.area && !known.has(m.area.id) ? [[m.area.id, m.area] as const] : []))).values()];
  }, [zones.zones, openMissions]);
  useZonesLayer(map, profile ? shownZones : [], null, undefined, flashing);
  const showZone = (zoneId: string) => {
    const z = zones.zones.find((x) => x.id === zoneId);
    if (!z || !map) return;
    setPanel(null);
    const pts = z.geometry.type === 'Point' ? [z.geometry.coordinates] : z.geometry.type === 'LineString' ? z.geometry.coordinates : z.geometry.coordinates[0]!;
    const pad = z.shape === 'circle' ? (z.style.radius ?? 50) / 80_000 : 0; // ~ mètres → degrés
    const lons = pts.map((p) => p[0]);
    const lats = pts.map((p) => p[1]);
    map.fitBounds([[Math.min(...lons) - pad, Math.min(...lats) - pad], [Math.max(...lons) + pad, Math.max(...lats) + pad]], { padding: 80, maxZoom: 17, duration: 800 });
    setFlashing((l) => (l.includes(zoneId) ? l : [...l, zoneId]));
    window.setTimeout(() => setFlashing((l) => l.filter((x) => x !== zoneId)), FLASH_MS);
  };
  // BravoSierraMortar (D79) : mortier de l'équipe, tirs en vol, impacts ; l'alerte « touché » arrive comme une alerte de zone.
  const mortars = useMortars({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  // BSE Médical (D103) : bouton si l'équipe est rattachée ; tirage rapporté au retour.
  const medic = useMedic({
    socket: live.socket,
    gameId: profile?.game.id ?? null,
    name: profile ? profile.callsign || profile.nickname : '',
    onSent: (card, queued) => setNotice(queued ? t('medic.pending') : t('medic.sent', { card: card || '—' })),
  });
  useMortarLayer(map, mortars.state, profile?.team?.id ?? null);
  // Croix sur les joueurs en train de soigner, si l'orga l'a choisi (D103).
  useMedicLayer(map, useMemo(() => treatingMarks(live.snapshot?.members ?? [], live.snapshot?.teams ?? [], medic.treating), [live.snapshot, medic.treating]));
  // Escorte (D77) : état filtré par le serveur (l'équipe qui escorte voit l'avancement), chemin imposé.
  const escort = useEscort({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  useEscortLayer(map, profile && escort.state?.enabled ? escort.state : null, zones.zones);
  // Ruée (D87) : secteurs et ligne de front, mon camp en BLUFOR.
  const rush = useRush({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  const iAttack = !!profile?.team && profile.team.id === rush.state?.attackerTeamId;
  const rushColors = useMemo(() => ({ attackers: iAttack ? BLUFOR_COLOR : REDFOR_SHADES[0]!, defenders: iAttack ? REDFOR_SHADES[0]! : BLUFOR_COLOR }), [iAttack]);
  useRushLayer(map, profile && rush.state?.enabled ? rush.state : null, zones.zones, rushColors);
  // Battle Royale (D99) : zone qui se réduit, avertissement hors zone à moi seul.
  const br = useBr({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  useBrLayer(map, profile && br.state?.enabled ? br.state : null);
  // Images superposées par l'orga (D100) : celles que l'équipe a le droit de voir.
  const overlays = useOverlays({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  useOverlaysLayer(map, profile?.game.id ?? null, profile ? overlays.overlays : [], 'player');
  // Économie de perks (D88) : solde de mon équipe et prix des perks.
  const command = useCommand({ socket: live.socket, gameId: profile?.game.id ?? null, as: 'player' });
  const myPoints = pointsOf(command.state, profile?.team?.id);
  const escortAnnounced = useRef<string | null>(null);
  useEffect(() => {
    const v = escort.state?.victory;
    if (!v || escortAnnounced.current === v.at) return;
    const known = escortAnnounced.current === null && escort.state!.localAt === 0;
    escortAnnounced.current = v.at;
    if (known) return;
    zoneAlerts.push({ zoneId: `escort-victory-${v.at}`, zoneName: t('escort.title'), event: 'enter', message: escortVictoryText(t, escort.state!, profile?.team?.id ?? null, []) ?? '', at: v.at });
  }, [escort.state, profile?.team?.id, t, zoneAlerts]);
  // Capture de drapeaux (D71) : objectifs communs, visibles même carte brouillée.
  const flags = useFlags({
    socket: live.socket,
    gameId: profile?.game.id ?? null,
    as: 'player',
    onAlarm: (a) => zoneAlerts.push({ zoneId: a.flagId ?? a.activationId, zoneName: a.flagName, event: 'enter', message: t('flags.alarmMessage', { name: a.flagName, count: a.count }), at: a.at }),
    // Fin d'une capture de mon équipe : prise, ou annulée (sortie de zone…) — on prévient fort.
    onCaptureEnded: (e) => {
      if (e.teamId !== profile?.team?.id) return;
      const name = flagNames.current.get(e.flagId) ?? '';
      if (e.result === 'captured') flash(t('flags.captured', { name }));
      else zoneAlerts.push({ zoneId: e.flagId, zoneName: name, event: 'exit', message: t(`flags.cancelled.${e.reason ?? 'flag'}`, { name }), at: new Date().toISOString() });
    },
  });
  // Victoire (D76) : alerte forte une fois, à tout le monde.
  const announced = useRef<string | null>(null);
  useEffect(() => {
    const v = flags.score?.victory;
    if (!v || announced.current === v.at) return;
    const first = announced.current === null && flags.score!.localAt === 0;
    announced.current = v.at;
    if (first) return; // déjà connue (lue dans le cache) : pas de nouvelle alerte
    zoneAlerts.push({ zoneId: `victory-${v.at}`, zoneName: t('flags.score.title'), event: 'enter', message: victoryText(t, flags.score!, profile?.team?.id ?? null, NO_NAMES) ?? '', at: v.at });
  }, [flags.score, profile?.team?.id, t, zoneAlerts]);
  const flagNames = useRef(new Map<string, string>());
  flagNames.current = new Map(flags.flags.map((f) => [f.id, f.name]));
  // Un de nos drapeaux commence à être capturé : alerte (une fois par capture).
  const warned = useRef(new Set<string>());
  useEffect(() => {
    const teamId = profile?.team?.id;
    for (const c of flags.captures) {
      const key = `${c.flagId}|${c.startedAt}`;
      const flag = flags.flags.find((f) => f.id === c.flagId);
      if (!teamId || warned.current.has(key) || !flag || flag.ownerTeamId !== teamId || c.teamId === teamId) continue;
      warned.current.add(key);
      zoneAlerts.push({ zoneId: c.flagId, zoneName: flag.name, event: 'enter', message: t('flags.beingCaptured', { name: flag.name }), at: c.startedAt });
    }
  }, [flags.captures, flags.flags, profile?.team?.id, t, zoneAlerts.push]);
  const [flagId, setFlagId] = useState<string | null>(null);
  const flagLocks = useMemo(() => new Set(perks.activations.filter((a) => a.perkId === 'flagLock' && !a.neutralizedAt && a.flagId).map((a) => a.flagId!)), [perks.activations]);
  // Flèches des drapeaux : le chemin de l'équipe du joueur, à son nom.
  const flagViewer = useMemo(
    () => ({ teamId: profile?.team?.id ?? null, names: profile?.team ? new Map([[profile.team.id, profile.team.name]]) : undefined }),
    [profile?.team?.id, profile?.team?.name],
  );
  const selectFlag = (id: string) => {
    if (aimed) return;
    setMenuOpen(false);
    setPanel(null);
    setFlagId(id);
  };
  const closeWindows = () => {
    setPanel(null);
    setMenuOpen(false);
    setInviteFirst(false);
    setLayersOpen(false);
    // Un autre drapeau touché au même instant garde sa fenêtre.
    setFlagId((cur) => (cur === flagId ? null : cur));
  };
  const closeRef = useRef(closeWindows);
  closeRef.current = closeWindows;
  // Clavier (ordinateur, D83) : Échap ferme la fenêtre ouverte. Pas pendant une saisie : le champ garde Échap.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')) return;
      closeRef.current();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useFlagsLayer(map, profile ? flags.flags : [], flagViewer, flagLocks, selectFlag, {
    captures: flags.captures,
    zoneDiameter: flags.rules.captureDelay.enabled ? flags.rules.captureDelay.diameter : null,
    front: flags.rules.frontLine,
    ...frontOf(flags.rules, zones.zones),
  });
  const openFlag = flags.flags.find((f) => f.id === flagId) ?? null;
  const members = live.snapshot?.members ?? [];
  const units = live.snapshot?.units ?? [];
  // Même règle que le serveur, pour ne proposer que ce qui sera accepté (le serveur tranche).
  const canEdit = (o: ShownObject) => {
    if (!profile) return false;
    if (sandbox) return sandboxCanEdit(profile, o, [...off]);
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
  // Annonces vocales (D170), au choix du joueur ; rien dans un sandbox, où rien n'est réel.
  useVoice({
    enabled: !!profile && !sandbox,
    running: gameStatus === 'running',
    me: profile?.membershipId ?? null,
    messages: chat.messages,
    orders: chat.orders,
    objects: shownObjects,
    zones: zones.zones,
    blocked,
    jammed,
    fix,
    bearings: !off.has('bloodhound'),
    clockSkew: live.clockSkew,
  });
  // Arrêt de jeu (D142) : l'alerte passe avant tout ; à la reprise, chacun est prévenu.
  const stopped = chat.toAck.filter((o) => o.kind === 'stop').at(-1);
  const wasStatus = useRef(gameStatus);
  useEffect(() => {
    if (wasStatus.current === 'paused' && gameStatus === 'running') {
      setNotice(t('stop.resumed'));
      beep();
      vibrate([200, 100, 200]);
      void notify(t('stop.resumed'), profile?.game.name ?? '', 'game-resumed');
    }
    wasStatus.current = gameStatus;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameStatus]);
  // Horloge de l'écran : seulement quand un temps s'y écoule (escorte, score au temps, capture, fenêtre de
  // drapeau) ; les perks ont la leur (usePerks). Sinon l'écran ne se recalcule pas chaque seconde.
  const needClock =
    gameStatus === 'running' &&
    (!!escort.state?.enabled || (!!flags.score?.enabled && flags.flags.length > 0) || flags.captures.some((c) => c.paused === null) || !!openFlag);
  const clockNow = useClock(needClock);
  const now = Math.max(perks.now, clockNow);
  // Perks de carte de mon équipe : roue, bandeau (D167) et économie.
  const offers: PerkOffer[] = !profile || profile.game.quick ? [] : perks.grants.filter((g) => !FLAG_PERKS.includes(g.perkId)).map((g) => {
    const left = g.uses === null ? null : g.uses - g.used;
    const wait = g.readyAt ? Math.max(0, Date.parse(g.readyAt) - now) : 0;
    const cost = myPoints !== null ? (command.state?.costs[g.perkId] ?? 0) : null;
    const allowed = g.allowedLevels.includes(profile.level);
    return { id: g.perkId, left, wait, cost, allowed, ready: allowed && left !== 0 && wait === 0 && gameStatus === 'running' && (cost === null || myPoints! >= cost) };
  });
  const aimed = offers.find((o) => o.id === aiming && o.ready) ?? null;
  const launchPerk = (id: string, at: LonLat) =>
    void perks.launch(id, at).then(
      () => flash(t('perks.launched', { name: t(`perks.ids.${id}`) })),
      (err: unknown) => flash(errorMessage(err, t, i18n.language)),
    );
  const banner =
    gameStatus === 'paused' ? t('live.paused') : gameStatus === 'ended' || gameStatus === 'archived' ? t(sandbox ? 'sandbox.closed' : 'live.ended') : gameStatus === 'open' || gameStatus === 'draft' ? t('live.notRunning') : null;

  const locate = (lon: number, lat: number) => {
    setPanel(null);
    map?.easeTo({ center: [lon, lat], zoom: Math.max(map.getZoom(), 17) });
  };
  const showPlan = useCallback(
    (objs: ReadonlyArray<{ geometry?: unknown }>, duration = 800) => {
      const pts = objs.flatMap((o) => pointsOfGeometry(o.geometry as MapGeometry));
      if (!map || !pts.length) return;
      const [w, s, e, n] = bboxOf(pts);
      map.fitBounds([[w, s], [e, n]], { padding: 80, maxZoom: 17, duration });
    },
    [map],
  );
  // Invité qui arrive sur la France entière : on l'amène au plan, une fois.
  const planSeen = useRef(false);
  useEffect(() => {
    if (!sandbox || !map || planSeen.current || !objects.objects.length) return;
    planSeen.current = true;
    if (map.getZoom() < 9) showPlan(objects.objects, 0);
  }, [sandbox, map, objects.objects, showPlan]);
  const actor = useMemo(
    () => ({ kind: 'member' as const, membershipId: profile?.membershipId ?? '', teamId: profile?.team?.id ?? null, unitId: profile?.unit?.id ?? null, level: profile?.level ?? 99 }),
    [profile?.membershipId, profile?.team?.id, profile?.unit?.id, profile?.level],
  );
  const myTeam = live.snapshot?.teams.filter((x) => x.id === profile?.team?.id) ?? [];
  const canWrite = gameStatus !== 'archived';
  const toggle = (p: NonNullable<typeof panel>) => {
    setMenuOpen(false);
    setLayersOpen(false);
    setThread(undefined);
    setPanel((cur) => (cur === p ? null : p));
  };

  const myPosition: LonLat | null = fix ? [fix.lon, fix.lat] : null;
  let trackTarget: LonLat | null = null;
  if (track?.kind === 'member') {
    // Dans la photo affichée : un ennemi révélé par un drone s'y trouve aussi.
    const m = mapSnapshot?.members.find((x) => x.membershipId === track.id);
    trackTarget = m?.position ? [m.position.lon, m.position.lat] : null;
  } else if (track) {
    const o = objects.objects.find((x) => x.id === track.id);
    const g = o?.geometry;
    trackTarget = !g ? null : g.type === 'Point' ? g.coordinates : g.type === 'LineString' ? anchorOf(g.coordinates) : anchorOf(g.coordinates[0]!);
  }
  // Suivi : trait pointillé et distance / azimut sur la carte (masqué pendant une mesure).
  const showTrack = !!track && !measureFrom && !jammed;
  useTrackLayer(map, showTrack ? myPosition : null, showTrack ? trackTarget : null);
  // Dispositif du groupe (D121) : fantômes de mes hommes si je commande, ma place sinon.
  const stance = useStance({
    socket: live.socket,
    gameId: profile?.game.id ?? null,
    onAlert: (a) => {
      const d = formatDistance(a.spacing, settings.distanceUnit);
      zoneAlerts.push({ zoneId: 'stance', zoneName: t('stance.alertTitle'), event: 'enter', message: a.shape ? t('stance.alertFormation', { shape: t(`stance.shape.${a.shape}`).replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLowerCase()), d }) : t('stance.alertSector', { d }), at: new Date().toISOString() });
    },
  });
  const ghostMemory = useRef(new Map<string, boolean>());
  const { lead, mine } = stance.state;
  const spotOf = (id: string): LonLat | null => {
    if (id === profile?.membershipId) return myPosition;
    const p = members.find((m) => m.membershipId === id)?.position;
    return p ? [p.lon, p.lat] : null;
  };
  const leadSlots = lead ? placeSlots(lead, spotOf, ghostMemory.current) : [];
  const mySlot = mine ? (placeSlots(mine, spotOf, ghostMemory.current)[0] ?? null) : null;
  const ghosts: Ghost[] = [...leadSlots, ...(mySlot ? [mySlot] : [])].filter((s) => s.shown).map((s) => {
    const m = members.find((x) => x.membershipId === s.membershipId);
    return { id: s.membershipId, symbol: { role: m?.individualRole ?? 'rifleman', name: m?.callsign || m?.nickname || '' }, at: s.position, facing: s.facing, arc: s.arc };
  });
  if (lead?.leader && myPosition) ghosts.push({ id: 'me', symbol: null, at: myPosition, ...lead.leader });
  // Même contenu, même référence : la couche ne se redessine que si un fantôme bouge.
  const ghostKey = JSON.stringify(ghosts);
  const shownGhosts = useMemo<Ghost[]>(() => JSON.parse(ghostKey), [ghostKey]);
  useStanceLayer(map, jammed ? NO_GHOSTS : shownGhosts, Math.max(10, (lead ?? mine)?.spacing ?? 10), !jammed && mySlot?.shown && myPosition ? [myPosition, mySlot.position] : null);
  const startStance = (body: StanceInput) => {
    setPanel(null);
    setMenuOpen(false);
    void stance.start(body).catch((err: unknown) => flash(err instanceof ApiRequestError && err.status === 404 ? t('stance.unsupported') : errorMessage(err, t, i18n.language)));
  };
  const myUnits = profile?.unit ? stanceUnits(units, profile.unit.id) : [];
  const leadsGroup = !!profile?.unit && !marshal && !(br.state?.enabled && br.state.rules.solo) && (gameStatus === 'open' || gameStatus === 'running' || gameStatus === 'paused') && canLeadStance(profile, units.find((u) => u.id === profile.unit!.id));
  const hasTeammate = members.some((m) => m.membershipId !== profile?.membershipId && m.status !== 'out' && m.unitId !== null && myUnits.includes(m.unitId));
  const wheelMember = wheel ? mapSnapshot?.members.find((m) => m.membershipId === wheel.id) : undefined;
  const cardMember = panel === 'member' ? members.find((m) => m.membershipId === card) : undefined;
  // Drones de l'équipe (D65) : cachés aussi quand la carte est brouillée.
  const drones = useDrones(live.socket, profile?.game.id ?? null, 'player');
  // Relais Meshtastic (D73) : positions et statuts de l'équipe par radio quand le réseau manque.
  const mesh = useMesh({
    gameId: sandbox ? null : (profile?.game.id ?? null),
    teamId: profile?.team?.id ?? null,
    membershipId: profile?.membershipId ?? null,
    socket: live.socket,
    online: live.connection === 'online',
    fix,
    clockSkew: live.clockSkew,
    snapshot: live.snapshot,
    dispatch: live.dispatch,
    onMessage: chat.receive,
    onObject: objects.receive,
  });
  // Messages d'équipe et objets partagés à l'équipe : aussi par radio quand un module est relié.
  const meshChat = useMemo(
    () => ({
      ...chat,
      send: (body: Parameters<typeof chat.send>[0]) => {
        const id = chat.send(body);
        if (id && body.channel === 'team') mesh.sendMessage(id, body.body, body.position ?? null);
        return id;
      },
    }),
    [chat, mesh],
  );
  const createObject = useCallback(
    (body: Parameters<typeof objects.create>[0]) => {
      const id = objects.create(body);
      if (id) mesh.sendObject({ ...body, id });
      return id;
    },
    [objects, mesh],
  );
  const meshOn = useMeshState((s) => s.status === 'on');
  const shownDrones = jammed ? [] : drones.drones;
  useDronesLayer(map, shownDrones, { stale: t('drones.lostShort'), live: t('drones.liveShort') }, (id) => !aimed && setWatching(id));
  const wantBars = useBars();
  const watched = watching ? (shownDrones.find((d) => d.id === watching) ?? null) : null;
  // Vidéo de drone : la moitié de l'écran ne suffit pas aux bandeaux.
  const bars = wantBars && !watched;
  const toRead = chat.unread.total + missionAcks + chat.toAck.length;
  const chatMe = profile && { membershipId: profile.membershipId, level: profile.level, hasUnit: profile.unit !== null, noOrga: profile.game.quick };
  const objective = bars && chatMe && !marshal ? objectiveOf(missions.missions, chat.orders, chatMe.membershipId, playerChannels(chatMe)) : null;
  /** Messages posés sur la carte (D163), si le joueur ne les a pas désactivés ; l'arbitre a toujours la fenêtre complète. */
  const onMap = settings.mapMessages && !marshal && !watched;
  const shownOnMap = onMap && bubbles && !panel && !menuOpen;
  const toggleMessages = () => {
    if (!onMap) return toggle('chat');
    setBubbles(!shownOnMap && panel !== 'chat');
    setPanel(null);
    setMenuOpen(false);
  };
  const canAlert = !!profile?.team && !profile.game.quick && !marshal && canWrite;
  const openThread = (key: ThreadKey) => {
    setMenuOpen(false);
    setLayersOpen(false);
    setThread(key);
    setPanel('chat');
  };
  const toggleMenu = () => {
    setPanel(null);
    setMenuOpen((o) => !o);
  };
  const toggleFollow = () => {
    if (!follow) setRecenter((n) => n + 1);
    setFollow((f) => !f);
  };
  const changeStatus = (status: PlayerStatus) => {
    live.sendStatus(status);
    mesh.sendStatus(status);
    // Affichage immédiat, même hors ligne : le serveur confirmera (ou corrigera) à la reconnexion.
    if (me) live.dispatch({ type: 'status', membershipId: me.membershipId, status });
  };
  const coords = fix && !off.has('coords') ? formatCoords(fix.lon, fix.lat, settings.coordFormat) : null;
  const openSandbox = !sandbox && profile?.team && sandboxAllowedIn(gameStatus!) ? () => {
    setInvited(0);
    toggle('sandbox');
  } : undefined;
  const cycleCoords = () => settings.set({ coordFormat: COORD_FORMATS[(COORD_FORMATS.indexOf(settings.coordFormat) + 1) % COORD_FORMATS.length]! });

  return (
    <div className={`player-split${watched ? ' with-video' : ''}${bars ? ' bars' : ''}`}>
    <div className="map-pane">
      <TacticalMap
        basemap={settings.basemap}
        fix={fix}
        followHeading={followHeading}
        recenterSignal={recenter}
        follow={follow && !!fix}
        onFollowStop={() => setFollow(false)}
        bounds={profile?.game.bounds ?? null}
        fitToBounds
        startView={startView}
        onReady={setMap}
      />

      {profile && (
        <MapObjectTools
          gameId={profile.game.id}
          map={map}
          objects={jammed ? NO_OBJECTS : shownObjects}
          reportAs={marshal ? undefined : { membershipId: profile.membershipId }}
          create={createObject}
          update={objects.update}
          remove={objects.remove}
          canEdit={canEdit}
          canCreate={gameStatus !== 'ended' && gameStatus !== 'archived'}
          myPosition={myPosition}
          teammates={teammates}
          hasUnit={profile.unit !== null}
          paused={aimed !== null || measureFrom !== null || (route !== null && routePlanning)}
          onPressFeature={(p) => {
            const id = map && profile ? flagAt(map, p) : null;
            if (id) selectFlag(id);
            return id !== null;
          }}
          memberAt={(p) => pickMember(p) !== null}
          onBusy={onToolsBusy}
          hidden={[...off]}
          onMeasure={(at) => {
            setPanel(null);
            setMenuOpen(false);
            setMeasureFrom(at);
          }}
          onRoute={off.has('route') ? undefined : (at) => {
            setPanel(null);
            setMenuOpen(false);
            setMeasureFrom(null);
            setRoute({ start: at });
          }}
          perks={profile.game.quick ? undefined : offers.map(({ id, left, wait, cost, ready }) => ({
              id,
              icon: <Icon name={perkIcon(id)} />,
              label: `${t(`perks.ids.${id}`)}${wait > 0 ? ` ${mmss(wait)}` : left !== null ? ` (${left})` : ''}${cost !== null ? ` · ${t('command.cost', { n: cost })}` : ''}`,
              disabled: !ready,
              onLaunch: (at) => launchPerk(id, at),
            }))}
          onTrack={off.has('bloodhound') ? undefined : (o) => setTrack({ kind: 'object', id: o.id, name: o.label || t(`objects.kind.${o.kind}`) })}
          onSight={off.has('lineOfSight') ? undefined : (at, name) => {
            setPanel(null);
            setSight({ at, name });
          }}
        />
      )}
      {profile && wheel && wheelMember && (() => {
        const self = wheel.id === profile.membershipId;
        const name = wheelMember.callsign || wheelMember.nickname || '?';
        const at: LonLat | null = self ? myPosition : wheelMember.position ? [wheelMember.position.lon, wheelMember.position.lat] : null;
        const known = members.some((m) => m.membershipId === wheel.id);
        return (
          <PlayerWheel
            key={`${wheel.id}-${wheel.x}-${wheel.y}`}
            x={wheel.x}
            y={wheel.y}
            onClose={() => setWheel(null)}
            onSight={off.has('lineOfSight') || !at ? undefined : () => {
              setPanel(null);
              setSight({ at, name });
            }}
            onDistance={self || off.has('bloodhound') ? undefined : () => setTrack({ kind: 'member', id: wheel.id, name })}
            onDetails={!known ? undefined : () => {
              setMenuOpen(false);
              setCard(wheel.id);
              setPanel('member');
            }}
            stance={self && leadsGroup ? { ready: hasTeammate, start: startStance } : undefined}
          />
        );
      })()}
      {profile && cardMember && (
        <MemberCard
          key={cardMember.membershipId}
          gameId={profile.game.id}
          member={cardMember}
          units={units}
          actor={actor}
          self={cardMember.membershipId === profile.membershipId}
          readOnly={gameStatus === 'ended' || gameStatus === 'archived'}
          myPosition={myPosition}
          onProfile={setProfile}
          onClose={() => setPanel(null)}
        />
      )}
      {lead && !panel && !menuOpen && (
        <StanceBar
          stance={lead}
          placed={leadSlots}
          onTurn={(axis) => startStance({ kind: lead.kind, shape: lead.shape, spacing: lead.spacing, axis })}
          onQuit={() => void stance.stop().catch((err: unknown) => flash(errorMessage(err, t, i18n.language)))}
        />
      )}
      {settings.compass && <Compass map={map} />}
      {map && profile && route && !measureFrom && (
        <RouteTool
          key={route.start?.join() ?? 'saved'}
          map={map}
          scope={profile.game.id}
          start={route.start}
          myPosition={myPosition}
          onPlanning={setRoutePlanning}
          onClose={() => {
            setRoute(null);
            setRoutePlanning(false);
          }}
        />
      )}
      {map && measureFrom && <MeasureTool key={measureFrom.join()} map={map} start={measureFrom} myPosition={myPosition} onClose={() => setMeasureFrom(null)} />}
      {profile && perks.mapJammedUntil && <JamStatic until={perks.mapJammedUntil} now={now} />}
      {showTrack && (
        <Bloodhound
          name={track.name}
          target={trackTarget}
          me={myPosition}
          onClose={() => setTrack(null)}
          onSight={off.has('lineOfSight') ? undefined : () => {
            if (!trackTarget) return;
            setPanel(null);
            setSight({ at: trackTarget, name: track.name });
          }}
        />
      )}
      {map && sight && <LineOfSight key={`${sight.at.join()}-${sight.name}`} map={map} at={sight.at} name={sight.name} myPosition={myPosition} onClose={() => setSight(null)} />}
      {profile && (
        <PerkBar activations={perks.activations} teamId={profile.team?.id ?? null} now={now} onLocate={(a) => locate(a.center[0], a.center[1])}>
          {mySlot && <StanceChip slot={mySlot} bearingTo={myPosition ? bearing(myPosition, mySlot.position) : null} onLocate={() => locate(...mySlot.position)} />}
          {myPoints !== null && (
            <span className="perk-chip score-chip" role="status" title={t('command.title')}>
              <Icon name="perks" /> <strong className="data">{myPoints} {t('command.short')}</strong>
            </span>
          )}
          {br.state?.enabled && <BrChip state={br.state} me={{ membershipId: profile.membershipId, teamId: profile.team?.id ?? null }} />}
          {rush.state?.enabled && <RushChip state={rush.state} zones={zones.zones} teamId={profile.team?.id ?? null} />}
          {escort.state?.enabled && (
            <EscortChip state={escort.state} zones={zones.zones} teamId={profile.team?.id ?? null} me={profile.membershipId} running={gameStatus === 'running'} now={now} />
          )}
          {flags.score?.enabled && flags.flags.length > 0 && (
            <span className={`perk-chip score-chip${flags.score.victory ? ' score-final' : ''}`} role="status">
              {flags.score.victory ? <strong>{victoryText(t, flags.score, profile.team?.id ?? null, NO_NAMES)}</strong> : null}
              <ScoreLine score={flags.score} rules={flags.rules.scoring} viewer={{ teamId: profile.team?.id ?? null }} names={NO_NAMES} running={gameStatus === 'running'} now={now} />
            </span>
          )}
          {flags.captures.map((c) => {
            const flag = flags.flags.find((f) => f.id === c.flagId);
            const ours = c.teamId === profile.team?.id;
            if (!flag || (!ours && flag.ownerTeamId !== profile.team?.id)) return null;
            return (
              <button key={c.flagId} className={`perk-chip capture-chip${ours ? '' : ' capture-threat'}`} onClick={() => selectFlag(c.flagId)}>
                <Icon name="flag" /> {flag.name} <span className="data">{c.paused ? t('flags.pausedShort') : `${Math.floor(captureRatio(c, now) * 100)} %`}</span>
              </button>
            );
          })}
        </PerkBar>
      )}
      {notice && <div className="map-toast" role="status" onClick={() => setNotice(null)}>{notice}</div>}
      {profile && br.state?.enabled && <BrWarningBanner warning={br.warning} />}
      {profile && <ZoneAlerts alerts={zoneAlerts.alerts} onDismiss={zoneAlerts.dismiss} canShow={(id) => zones.zones.some((z) => z.id === id)} onShow={showZone} />}
      {profile && banner && <div className="game-banner" role="status">{banner}</div>}
      {!profile && endedReason === 'revoked' && <div className="game-banner" role="alert">{t('live.revoked')}</div>}
      {profile && stopped && <StopAlert order={stopped} onAck={() => void chat.ack(stopped.id)} />}
      {profile && !stopped && chat.toAck[0] && panel !== 'chat' && (
        <OrderAlert order={chat.toAck[0]} more={chat.toAck.length - 1} onAck={() => void chat.ack(chat.toAck[0]!.id)} onLocate={locate} />
      )}
      {profile && marshal && panel === 'referee' && (
        <RefereePanel profile={profile} snapshot={live.snapshot} onVisibility={setProfile} onLocate={locate} onClose={() => setPanel(null)} />
      )}
      {profile && <RefereeAlerts notes={refNotes} onDismiss={(key) => setRefNotes((list) => list.filter((n) => n.key !== key))} />}
      {!bars && profile && !marshal && !sandbox && !panel && !menuOpen && <StatusPicker status={me?.status ?? 'alive'} onChange={changeStatus} />}

      {bars && (
        <HudTop
          map={map}
          geo={geo}
          economy={economy.on}
          connection={profile ? live.connection : null}
          waiting={objects.pendingCount + chat.pendingCount}
          mesh={profile?.team && !sandbox ? { on: meshOn, open: () => toggle('mesh') } : null}
          coords={coords}
          onCoords={cycleCoords}
          onSay={setNotice}
        >
          <HudButton icon="pin" label={follow ? t('map.followStop') : t('map.follow')} pressed={follow} disabled={!fix} onClick={toggleFollow} />
          <HudButton icon={followHeading ? 'chevrons' : 'north'} label={followHeading ? t('map.followHeading') : t('map.northUp')} pressed={followHeading} onClick={() => setFollowHeading((f) => !f)} />
          <HudButton icon="compass" label={t('tools.compass')} pressed={settings.compass} onClick={() => settings.set({ compass: !settings.compass })} />
          <HudButton icon="grid" label={t('map.layers')} open={layersOpen} onClick={() => setLayersOpen((o) => !o)} />
          <HudButton icon="gear" label={t('mapSettings.title')} open={panel === 'settings'} onClick={() => toggle('settings')} />
        </HudTop>
      )}
      {bars && (
        <HudBottom
          left={profile ? (
            <>
              {!marshal && !sandbox && <StatusPicker compact status={me?.status ?? 'alive'} onChange={changeStatus} />}
              <button className="hud-name" aria-label={`${t('player.menu')} : ${profile.nickname}`} title={t('player.menu')} aria-expanded={menuOpen} onClick={toggleMenu}>
                <span aria-hidden>☰</span> <span className="hud-name-text">{profile.nickname}{profile.callsign && ` - ${profile.callsign}`}</span>
                {invited > 0 && !sandbox && <span className="count-badge">{invited}</span>}
              </button>
            </>
          ) : (
            <Link className="hud-name" to="/">← {t('common.back')}</Link>
          )}
          objective={objective?.text ?? null}
          onObjective={() => objective && openThread(objective.thread)}
        >
          {!profile && <HudButton icon="group" label={t('quick.open')} open={panel === 'quick'} onClick={() => toggle('quick')} />}
          {profile && marshal && <HudButton icon="whistle" label={t('referee.title')} open={panel === 'referee'} onClick={() => toggle('referee')} />}
          {profile && medic.enabled && <HudButton icon="medic" label={t('medic.button')} onClick={() => void medic.open()} />}
          {profile && (
            <HudButton
              icon="chat"
              label={t(onMap ? 'bubbles.toggle' : 'chat.open')}
              open={panel === 'chat' || shownOnMap}
              badge={toRead}
              onClick={toggleMessages}
            />
          )}
          {profile?.team && !profile.game.parentId && <HudButton icon="orbat" label={t('orbat.open')} open={panel === 'orbat'} onClick={() => toggle('orbat')} />}
          {sandbox && <HudButton icon="pencil" className="hud-sandbox" label={t('sandbox.open')} open={panel === 'sandbox'} onClick={() => toggle('sandbox')} />}
          {openSandbox && <HudButton icon="tactics" label={t('sandbox.title')} open={panel === 'sandbox'} onClick={openSandbox} />}
          {offers.length > 0 && <HudButton icon="perks" label={t('perks.title')} open={panel === 'perks' || aimed !== null} onClick={() => { setAiming(null); toggle('perks'); }} />}
          {myPoints !== null && <HudButton icon="coin" label={t('economy.title')} open={panel === 'economy'} onClick={() => toggle('economy')} />}
          {canAlert && <HudButton icon="alert" className="hud-alert" label={t('orgaAlert.title')} open={panel === 'alert'} onClick={() => toggle('alert')} />}
        </HudBottom>
      )}
      {shownOnMap && profile && chatMe && (
        <ChatBubbles chat={meshChat} gameId={profile.game.id} me={chatMe} canWrite={canWrite} onOpen={openThread} onLocate={locate} />
      )}
      {panel === 'economy' && profile && <EconomyPanel points={myPoints} perks={offers} running={gameStatus === 'running'} onClose={() => setPanel(null)} />}
      {panel === 'perks' && profile && (
        <EconomyPanel
          points={myPoints}
          perks={offers}
          running={gameStatus === 'running'}
          onPick={(id) => {
            setPanel(null);
            // Le même toucher poserait aussi un point du tracé.
            if (toolsBusy.current || measureFrom || routePlanning) return flash(t('perks.busy'));
            setAiming(id);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {aimed && (
        <div className="draw-bar aim-bar" role="status">
          <span className="hint"><Icon name={perkIcon(aimed.id)} /> {t('perks.aim', { name: t(`perks.ids.${aimed.id}`) })}</span>
          <button className="btn" onClick={() => setAiming(null)}>{t('common.cancel')}</button>
        </div>
      )}
      {panel === 'alert' && profile && (
        <OrgaAlertPanel
          hasPosition={!!myPosition}
          onSend={(body, withPosition) => {
            setPanel(null);
            setAlertId(chat.send({ channel: 'orga', body, recipientMembershipId: null, teamId: null, position: withPosition && myPosition ? { lon: myPosition[0], lat: myPosition[1] } : null }));
            if (live.connection !== 'online') setNotice(t('orgaAlert.waiting'));
          }}
          onClose={() => setPanel(null)}
        />
      )}

      {!bars && <StatusStrip
        battery={battery}
        economy={economy.on}
        geo={geo}
        connection={profile ? live.connection : null}
        waiting={objects.pendingCount + chat.pendingCount}
        meshOn={meshOn}
        coords={coords}
        onCoords={cycleCoords}
        onSay={setNotice}
      />}
      <div className="map-hud">
        {profile ? <LiveBadge connection={live.connection} /> : <ServerBadge />}
        {profile && (
          <div style={{ marginTop: 6 }}>
            <strong style={{ color: 'var(--gold)' }}>{profile.callsign || profile.nickname}</strong>
            <span className="dim"> · {sandbox ? t('sandbox.title') : profile.rankLabel}{profile.unit ? ` · ${profile.unit.name}` : ''}</span>
            {offline && <div className="hint">{t('player.offlineProfile')}</div>}
            {economy.auto && <div className="hint"><Icon name="battery" /> {t('live.economyAuto')}</div>}
            {objects.pendingCount + chat.pendingCount > 0 && (
              <div className="hint">⟳ {t('objects.pendingCount', { count: objects.pendingCount + chat.pendingCount })}</div>
            )}
          </div>
        )}
        <div className="data" style={{ marginTop: 6 }}>
          {fix ? (
            <>
              {!off.has('coords') && <><button className="link-button data coords-button" onClick={cycleCoords} aria-label={t('tools.coords')} title={t(`tools.formats.${settings.coordFormat}`)}>
                {formatCoords(fix.lon, fix.lat, settings.coordFormat)}
              </button>
              <br /></>}
              <span className="dim">{t('map.accuracy', { d: formatDistance(fix.accuracy, settings.distanceUnit) })}</span>
            </>
          ) : (
            <span className="dim">
              {geo.kind === 'denied' ? t('map.geoDenied') : geo.kind === 'locating' ? t('map.locating') : t('map.noFix')}
              {geo.kind === 'denied' && isNative && (
                <>
                  {' · '}
                  <button className="link-button" onClick={openLocationSettings}>
                    {t('native.openSettings')}
                  </button>
                </>
              )}
            </span>
          )}
        </div>
      </div>

      {!bars && <div className="map-controls">
        {profile ? (
          <button className="btn btn-icon" aria-label={t('player.menu')} aria-expanded={menuOpen} onClick={toggleMenu}>☰{invited > 0 && !sandbox && <span className="count-badge">{invited}</span>}</button>
        ) : (
          <Link className="btn btn-icon" to="/" aria-label={t('common.back')}>←</Link>
        )}
        {!profile && (
          <button className="btn btn-icon btn-primary" aria-label={t('quick.open')} title={t('quick.open')} aria-expanded={panel === 'quick'} onClick={() => setPanel((p) => (p === 'quick' ? null : 'quick'))}>
            <Icon name="group" />
          </button>
        )}
        {profile && (
          <button className="btn btn-icon" aria-label={t(onMap ? 'bubbles.toggle' : 'chat.open')} aria-expanded={panel === 'chat' || shownOnMap} onClick={toggleMessages}>
            <Icon name="mail" />{toRead > 0 && <span className="count-badge">{toRead}</span>}
          </button>
        )}
        {sandbox && (
          <button className="btn btn-icon btn-primary" aria-label={t('sandbox.open')} title={t('sandbox.open')} aria-expanded={panel === 'sandbox'} onClick={() => { setMenuOpen(false); setPanel((p) => (p === 'sandbox' ? null : 'sandbox')); }}>
            <Icon name="pencil" />
          </button>
        )}
        {profile && marshal && (
          <button className="btn btn-icon btn-primary" aria-label={t('referee.title')} title={t('referee.title')} aria-expanded={panel === 'referee'} onClick={() => toggle('referee')}>
            <Icon name="whistle" />
          </button>
        )}
        {profile && medic.enabled && (
          <button className="btn btn-icon medic-btn" aria-label={t('medic.button')} title={t('medic.button')} onClick={() => void medic.open()}>
            <Icon name="medic" />
          </button>
        )}
        <button className="btn btn-icon" aria-label={t('map.layers')} aria-expanded={layersOpen} onClick={() => setLayersOpen((o) => !o)}>
          ▦
        </button>
        <button
          className="btn btn-icon"
          aria-label={follow ? t('map.followStop') : t('map.follow')}
          title={follow ? t('map.followStop') : t('map.follow')}
          aria-pressed={follow}
          disabled={!fix}
          onClick={toggleFollow}
        >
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
        <button
          className="btn btn-icon"
          aria-label={t('mapSettings.title')}
          aria-expanded={panel === 'settings'}
          onClick={() => {
            setMenuOpen(false);
            setLayersOpen(false);
            setPanel((p) => (p === 'settings' ? null : 'settings'));
          }}
        >
          <Icon name="gear" />
        </button>
        {canAlert && (
          <button className="btn btn-icon hud-alert" aria-label={t('orgaAlert.title')} title={t('orgaAlert.title')} aria-expanded={panel === 'alert'} onClick={() => toggle('alert')}>
            <Icon name="alert" />
          </button>
        )}
      </div>}

      {menuOpen && profile && (
        <PlayerMenu
          profile={profile}
          startInviting={inviteFirst}
          onClose={() => {
            setMenuOpen(false);
            setInviteFirst(false);
          }}
          onOpenOrbat={() => {
            setMenuOpen(false);
            setPanel('orbat');
          }}
          onOpenSandbox={openSandbox}
          onReturn={waiting.slot ? () => {
            setMenuOpen(false);
            setPanel('import');
          } : undefined}
          onOpenDrones={sandbox ? undefined : () => {
            setMenuOpen(false);
            setPanel('drones');
          }}
          droneCount={drones.drones.length}
          onOpenMesh={sandbox ? undefined : () => {
            setMenuOpen(false);
            setPanel('mesh');
          }}
          meshOn={meshOn}
        />
      )}
      {panel === 'quick' && !profile && (
        <QuickGamePanel
          onClose={() => setPanel(null)}
          onCreated={() => {
            setPanel(null);
            setInviteFirst(true);
            setMenuOpen(true);
          }}
        />
      )}
      {panel === 'sandbox' && profile && sandbox && (
        <SandboxPanel
          name={profile.game.name}
          host={sandboxHost}
          blocked={disabledList ?? NO_RIGHTS}
          members={members}
          objects={objects.objects}
          onInvite={profile.game.parentId ? undefined : () => {
            setPanel(null);
            setInviteFirst(true);
            setMenuOpen(true);
          }}
          picker={waiting.slot && gameStatus === 'running' ? <OrbatInvite sandboxId={profile.game.id} me={waiting.slot.profile} snapshot={waiting.live.snapshot} /> : undefined}
          onReturn={waiting.slot ? () => setPanel('import') : undefined}
          onPrint={map ? () => setPanel('print') : undefined}
          onShow={(p) => {
            // Téléphone : la fenêtre couvre la carte.
            if (window.innerWidth < 760) setPanel(null);
            showPlan(p.objects);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'sandbox' && profile && !sandbox && <GameSandboxPanel key={invited} profile={profile} snapshot={live.snapshot} onClose={() => setPanel(null)} />}
      {panel === 'print' && profile && sandbox && map && (
        <PrintPanel map={map} name={profile.game.name} objects={objects.objects} ghosts={waiting.ghosts} noGrid={off.has('grid')} onClose={() => setPanel(null)} />
      )}
      {panel === 'import' && waiting.slot && (
        <ImportPanel
          objects={off.has('plans') ? NO_OBJECTS : objects.objects}
          game={waiting}
          onShow={(o) => {
            if (window.innerWidth < 760) setPanel(null);
            showPlan([o]);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {panel === 'mesh' && profile && <MeshPanel hasKey={mesh.hasKey} onClose={() => setPanel(null)} />}
      {panel === 'drones' && profile && (
        <DronesPanel
          gameId={profile.game.id}
          myMembershipId={profile.membershipId}
          drones={shownDrones}
          canAdd={profile.team !== null && gameStatus !== 'ended' && gameStatus !== 'archived'}
          onWatch={(id) => {
            setWatching(id);
            setPanel(null);
          }}
          onCenter={(d) => {
            if (d.position) map?.flyTo({ center: [d.position.lon, d.position.lat], zoom: Math.max(map.getZoom(), 16) });
            setPanel(null);
          }}
          onClose={() => setPanel(null)}
        />
      )}
      {openFlag && profile && !panel && !menuOpen && (
        <FlagPanel
          flag={openFlag}
          flags={flags.flags}
          teamId={profile.team?.id ?? null}
          canPlay={gameStatus === 'running'}
          grants={perks.grants}
          activations={perks.activations}
          level={profile.level}
          now={now}
          rules={flags.rules}
          capture={flags.captures.find((c) => c.flagId === openFlag.id) ?? null}
          onCapture={async (code) => {
            try {
              const res = await flags.capture(openFlag.id, code);
              flash(
                res.capture
                  ? t('flags.captureStarted', { name: openFlag.name, d: flags.rules.captureDelay.diameter })
                  : t('flags.captured', { name: openFlag.name }),
              );
            } catch (err) {
              flash(errorMessage(err, t, i18n.language));
              throw err;
            }
          }}
          onLaunch={(perkId) =>
            void perks.launch(perkId, openFlag.position, openFlag.id).then(
              () => flash(t('perks.launched', { name: t(`perks.ids.${perkId}`) })),
              (err: unknown) => flash(errorMessage(err, t, i18n.language)),
            )
          }
          onClose={() => setFlagId(null)}
        />
      )}
      {panel === 'orbat' && profile && <OrbatPanel profile={profile} snapshot={live.snapshot} onClose={() => setPanel(null)} />}
      {panel === 'chat' && profile && (
        <ChatPanel
          chat={meshChat}
          gameId={profile.game.id}
          mode={marshal ? 'marshal' : 'player'}
          me={chatMe!}
          initialThread={thread}
          teammates={teammates}
          teams={marshal ? (live.snapshot?.teams ?? []) : myTeam}
          quickMessages={marshal ? [] : (live.snapshot?.quickMessages ?? [])}
          myPosition={myPosition}
          canWrite={canWrite}
          onLocate={locate}
          onClose={() => setPanel(null)}
          missions={marshal ? [] : missions.missions}
          canPhoto={!off.has('photos')}
          orderGroupsIn={(channel, peer) => {
            const ids = channelOrderRecipients({ ...actor, marshal }, channel, peer, members, units);
            return orderGroups(members.filter((m) => ids.includes(m.membershipId)), units);
          }}
          missionActions={{
            ack: (id) => void missions.ack(id).catch(() => setNotice(t('missions.ackFailed'))),
            phaseDone: (id, phaseId) => void missions.setPhase(id, phaseId, true).catch(() => setNotice(t('missions.sendFailed'))),
            report: (id, body) => missions.report(id, body).then(() => true, () => false),
          }}
        />
      )}

      {panel === 'settings' && <MapSettingsPanel position={myPosition} onClose={() => setPanel(null)} />}
      {panel === 'units' && (
        <div className="player-panel" role="dialog" aria-label={t('unitFilter.title')}>
          <div className="topbar" style={{ marginBottom: '0.5rem' }}>
            <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('unitFilter.title')}</h2>
            <button className="btn btn-icon" aria-label={t('common.close')} onClick={() => setPanel(null)}>✕</button>
          </div>
          <UnitFilterPanel teams={live.snapshot?.teams ?? []} units={live.snapshot?.units ?? []} filter={unitFilter} onChange={setUnitFilter} showTeams={false} />
        </div>
      )}

      {panel === 'offline' && (
        <OfflineMapPanel
          basemap={settings.basemap}
          gameBbox={profile?.game.bounds ? bboxOf(profile.game.bounds.coordinates[0]!) : null}
          viewBbox={((): Bbox | null => {
            const b = map?.getBounds();
            return b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : null;
          })()}
          onClose={() => setPanel(null)}
        />
      )}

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
          <hr className="layer-sep" />
          {profile && (
            <button
              role="menuitem"
              className="btn"
              aria-pressed={unitFilter !== NO_FILTER && (unitFilter.display !== 'auto' || unitFilter.hiddenUnits.size > 0)}
              onClick={() => {
                setLayersOpen(false);
                setPanel('units');
              }}
            >
              ⛉ {t('unitFilter.title')}
            </button>
          )}
          <button role="menuitemcheckbox" aria-checked={settings.compass} aria-pressed={settings.compass} className="btn" onClick={() => settings.set({ compass: !settings.compass })}>
            ✣ {t('tools.compass')}
          </button>
          {!off.has('grid') && <button role="menuitemcheckbox" aria-checked={settings.mgrsGrid} aria-pressed={settings.mgrsGrid} className="btn" onClick={() => settings.set({ mgrsGrid: !settings.mgrsGrid })}>
            # {t(`tools.grids.${settings.gridFormat}`)}
          </button>}
          <button
            role="menuitemcheckbox"
            aria-checked={settings.terrain3d}
            aria-pressed={settings.terrain3d}
            className="btn"
            title={t('map.terrain3dHint')}
            onClick={() => settings.set({ terrain3d: !settings.terrain3d })}
          >
            △ {t('map.terrain3d')}
          </button>
          <button
            role="menuitemcheckbox"
            aria-checked={settings.colorRelief}
            aria-pressed={settings.colorRelief}
            className="btn"
            title={t('map.colorReliefHint')}
            onClick={() => settings.set({ colorRelief: !settings.colorRelief })}
          >
            ◭ {t('map.colorRelief')}
          </button>
          {settings.colorRelief && <ReliefLegend />}
          <hr className="layer-sep" />
          <button
            role="menuitem"
            className="btn"
            onClick={() => {
              setPanel('offline');
              setLayersOpen(false);
            }}
          >
            ⤓ {t('offline.title')}
          </button>
        </div>
      )}
    </div>
    {sandbox && <div className="sandbox-frame" aria-hidden />}
    {locationNotice.pending && <LocationNotice onAccept={locationNotice.accept} />}
    {watched && profile && <DroneVideo gameId={profile.game.id} drone={watched} as="player" onClose={() => setWatching(null)} />}
    </div>
  );
}
