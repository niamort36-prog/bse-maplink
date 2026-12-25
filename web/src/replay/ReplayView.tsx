import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap } from 'maplibre-gl';
import {
  MEDIC_REPLAY_DURATIONS,
  drawBlufor,
  eventVisibleTo,
  frameAt,
  markerKind,
  objectsAt,
  objectVisibleTo,
  perksAt,
  flagsAt,
  perkVisibleTo,
  positionAt,
  replayTeamColors,
  trailAt,
  zonesAt,
  zoneVisibleTo,
  heatPoints,
  rushAt,
  brAt,
  type ReplayEvent,
  type ReplayMarkerKind,
  type ReplayMeta,
  type ReplayTrim,
  playedSpan,
  type TrackPoint, overlayVisibleTo } from '@bse/shared';
import { TacticalMap } from '../map/TacticalMap';
import { Terrain3dToggle } from '../map/Terrain3dToggle';
import { useLiveLayer } from '../map/liveLayer';
import { useZonesLayer } from '../map/zonesLayer';
import { usePerksLayer } from '../map/perksLayer';
import { useFlagsLayer } from '../map/flagsLayer';
import { useObjectsLayer } from '../map/objectsLayer';
import { useReplayLayer, type Flash, type Trail } from '../map/replayLayer';
import { useMedicLayer, type MedicMark } from '../map/medicLayer';
import { useHeatLayer } from '../map/heatLayer';
import { useRushLayer } from '../map/rushLayer';
import { useOverlaysLayer } from '../map/overlaysLayer';
import { useBrLayer } from '../map/brLayer';
import { ReportPanel } from './ReportPanel';
import { AarPanel } from './AarPanel';
import { captureMap } from '../map/capture';
import { useSettings } from '../state/settings';
import { describeEntry } from '../zones/JournalPanel';
import type { UnitDisplay, Viewer } from '../live/features';
import { arrowNames, frontOf } from '../flags/model';
import { UnitFilterPanel } from '../live/UnitFilterPanel';
import { elapsed, MARKER_COLORS, Timeline, type TimelineMarker } from './Timeline';

/** Cadence d'affichage pendant la lecture (≈ 10 images/s : assez fluide, léger pour la carte). */
const FRAME_MS = 100;
const TRAIL_CHOICES = [0, 1, 5, 15] as const;
const NO_SELECT = () => {};

interface Props {
  meta: ReplayMeta;
  tracks: ReadonlyMap<string, readonly TrackPoint[]>;
  /** Change quand de nouvelles positions arrivent. */
  version: number;
  loading: boolean;
  ensure: (t: number) => void;
  /** Charger toute la partie (bilan, carte de chaleur). */
  ensureAll: () => void;
  complete: boolean;
  /** Réglage de la découpe (D124), sur tout l'enregistrement. */
  trimming?: { onSave: (trim: ReplayTrim | null) => void; onCancel: () => void; busy: boolean };
  /** Ouvrir ce réglage (partie finie, vue par un orga). */
  onTrim?: () => void;
}

/**
 * Lecteur de replay (§3.8) : la carte reconstituée à l'instant du curseur,
 * avec les mêmes couches que la vue live. Tout est calculé ici à partir de
 * l'historique : rien n'est rejoué côté serveur.
 */
export function ReplayView({ meta, tracks, version, loading, ensure, ensureAll, complete, trimming, onTrim }: Props) {
  const { t: tr, i18n } = useTranslation();
  const hms = (iso: string) => new Date(iso).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const basemap = useSettings((s) => s.basemap);
  const from = Date.parse(meta.from);
  const to = Date.parse(meta.to);
  // Ce que la découpe garde (D124). Le journal d'avant le début ne sert plus qu'à l'état de la carte.
  const kept = useMemo<ReplayMeta>(() => {
    const inSpan = (at: string) => Date.parse(at) >= from && Date.parse(at) <= to;
    return { ...meta, events: meta.events.filter((e) => inSpan(e.occurredAt)), perks: meta.perks.filter((p) => inSpan(p.createdAt)) };
  }, [meta, from, to]);
  // Proposé d'emblée : la découpe déjà enregistrée, sinon le jeu lui-même (« en cours » → « terminée »).
  const [cut, setCut] = useState(() => (meta.trim ? { from: Math.max(from, Date.parse(meta.trim.from)), to: Math.min(to, Date.parse(meta.trim.to)) } : playedSpan(meta.events, from, to)));
  const moveCut = (edge: 'from' | 'to', at: number) => {
    // Au moins une seconde entre les deux.
    const next = edge === 'from' ? Math.min(at, cut.to - 1000) : Math.max(at, cut.from + 1000);
    setCut({ ...cut, [edge]: next });
    setT(next);
  };
  const dayTime = (ms: number) => new Date(ms).toLocaleString(i18n.language, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const [map, setMap] = useState<MlMap | null>(null);
  const [t, setT] = useState(from);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(10);
  const [view, setView] = useState<string | null>(null);
  const [blufor, setBlufor] = useState<string | null>(() => drawBlufor(meta.teams.map((x) => x.id), Math.random()));
  const [realColors, setRealColors] = useState(false);
  const [trailMin, setTrailMin] = useState<(typeof TRAIL_CHOICES)[number]>(5);
  const [hiddenKinds, setHiddenKinds] = useState<Set<ReplayMarkerKind>>(new Set(['status']));
  const [hiddenTeams, setHiddenTeams] = useState<Set<string>>(new Set());
  const [hiddenUnits, setHiddenUnits] = useState<Set<string>>(new Set());
  const [unitDisplay, setUnitDisplay] = useState<UnitDisplay>('auto');
  const [layers, setLayers] = useState({ markers: true, drawings: true, zones: true, flags: true, rush: true, perks: true, overlays: true, medic: true, heat: false });
  // Cartes BSE Médical (D103) : durée d'affichage de chaque tirage, en minutes (0 = jusqu'à la fin).
  const [medicMin, setMedicMin] = useState<(typeof MEDIC_REPLAY_DURATIONS)[number]>(5);
  const [side, setSide] = useState<'journal' | 'chat' | 'filters' | 'report' | 'pdf'>('journal');
  // Bilan et carte de chaleur portent sur toute la partie : on charge tout (D85).
  useEffect(() => {
    if (side === 'report' || side === 'pdf' || layers.heat) ensureAll();
  }, [side, layers.heat, ensureAll]);

  // Partie sans emprise (sortie rapide…) : la carte s'ouvre sur les premiers déplacements chargés.
  const placed = useRef(false);
  useEffect(() => {
    if (!map || meta.game.bounds || placed.current) return;
    const pts = [...tracks.values()].flat();
    if (!pts.length) return;
    placed.current = true;
    let [w, s, e, n] = [180, 90, -180, -90];
    for (const [, lon, lat] of pts) [w, s, e, n] = [Math.min(w, lon), Math.min(s, lat), Math.max(e, lon), Math.max(n, lat)];
    map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 17, animate: false });
    // `version` : des positions viennent d'arriver.
  }, [map, meta.game.bounds, tracks, version]);

  // Lecture : le curseur avance de FRAME_MS × vitesse à chaque image.
  useEffect(() => {
    if (!playing) return;
    const id = window.setInterval(() => setT((cur) => Math.min(to, cur + FRAME_MS * speed)), FRAME_MS);
    return () => window.clearInterval(id);
  }, [playing, speed, to]);
  useEffect(() => {
    if (t >= to) setPlaying(false);
    ensure(t);
  }, [t, to, ensure]);

  const seek = useCallback((next: number) => setT(Math.min(to, Math.max(from, next))), [from, to]);

  // Raccourcis : espace = lecture/pause, flèches = ±10 s (±1 min avec Maj).
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, select, textarea')) return;
      if (e.key === ' ') {
        e.preventDefault();
        setPlaying((p) => !p);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const ms = (e.shiftKey ? 60_000 : 10_000) * (e.key === 'ArrowLeft' ? -1 : 1);
        setT((cur) => Math.min(to, Math.max(from, cur + ms)));
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [from, to]);

  const teamIds = useMemo(() => meta.teams.map((x) => x.id), [meta.teams]);
  // Vue d'une équipe : c'est elle qui est BLUFOR (§4.3).
  const effectiveBlufor = view ?? blufor;
  const colors = useMemo(() => replayTeamColors(meta.teams, effectiveBlufor, realColors && view === null), [meta.teams, effectiveBlufor, realColors, view]);
  const viewer = useMemo<Viewer>(
    () => {
      const filter = { display: unitDisplay, hiddenUnits, hiddenTeams };
      return realColors && view === null ? { teamId: null, omniscient: true, filter } : { teamId: effectiveBlufor, omniscient: false, fills: colors, filter };
    },
    [realColors, view, effectiveBlufor, colors, unitDisplay, hiddenUnits, hiddenTeams],
  );

  const activePerks = useMemo(() => perksAt(meta.perks, t), [meta.perks, t]);
  const snapshot = useMemo(
    () => frameAt({ meta, tracks, t, view, perks: activePerks, hiddenTeams, hiddenUnits }),
    // `version` : de nouvelles positions sont arrivées dans `tracks` (même objet, contenu enrichi).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [meta, tracks, t, view, activePerks, hiddenTeams, hiddenUnits, version],
  );
  useLiveLayer(map, snapshot, viewer, t - Date.now(), (sym) => {
    if (sym.kind === 'unit') map?.easeTo({ center: [sym.lon, sym.lat], zoom: meta.game.aggregationZoom + 1 });
  });

  const zones = useMemo(() => (layers.zones ? zonesAt(meta.zones, t).filter((z) => zoneVisibleTo(view, z)) : []), [meta.zones, t, view, layers.zones]);
  useZonesLayer(map, zones);

  const objects = useMemo(
    () =>
      objectsAt(meta.objects, t).filter(
        (o) => objectVisibleTo(view, o) && (o.teamId === null || !hiddenTeams.has(o.teamId)) && (o.kind === 'marker' ? layers.markers : layers.drawings),
      ),
    [meta.objects, t, view, hiddenTeams, layers.markers, layers.drawings],
  );
  useObjectsLayer(map, objects, null, NO_SELECT);

  const shownPerks = useMemo(
    () => (layers.perks ? activePerks.filter((a) => perkVisibleTo(view, a, teamIds) && !hiddenTeams.has(a.teamId)) : []),
    [activePerks, view, teamIds, hiddenTeams, layers.perks],
  );
  const clock = useRef(t);
  clock.current = t;
  const replayClock = useCallback(() => clock.current, []);
  usePerksLayer(map, shownPerks, effectiveBlufor, colors, replayClock);

  // Drapeaux (D71) : leur camp à l'instant t, verrous de perk compris.
  const flags = useMemo(() => (layers.flags ? flagsAt(meta.flags ?? [], t) : []), [meta.flags, t, layers.flags]);
  const flagViewer = useMemo(
    () => ({ teamId: view, colors, names: arrowNames(meta.teams, tr('flags.arrowAll')) }),
    [view, colors, meta.teams, tr],
  );
  const flagLocks = useMemo(() => new Set(activePerks.filter((a) => a.perkId === 'flagLock' && a.flagId && !(a.neutralizedAt && Date.parse(a.neutralizedAt) <= t)).map((a) => a.flagId!)), [activePerks, t]);
  const frontZone = useMemo(() => frontOf(meta.flagFrontZone, meta.flagFrontZone?.frontZoneId ? zonesAt(meta.zones, t) : []), [meta.flagFrontZone, meta.zones, t]);
  useFlagsLayer(map, flags, flagViewer, flagLocks, undefined, { captures: [], zoneDiameter: null, front: meta.flagFront, ...frontZone });
  // Ruée (D87) : secteurs pris et ligne de front à l'instant affiché, d'après le journal.
  const rush = useMemo(() => (layers.rush ? rushAt(meta.rush?.rules ?? null, meta.events, t) : null), [meta.rush, meta.events, t, layers.rush]);
  const rushZones = useMemo(() => (rush ? zonesAt(meta.zones, t) : []), [rush, meta.zones, t]);
  const rushColors = useMemo(() => {
    const att = rush?.attackerTeamId ?? '';
    return { attackers: colors.get(att) ?? '#4DA3FF', defenders: [...colors].find(([id]) => id !== att)?.[1] ?? '#FF4D4D' };
  }, [colors, rush?.attackerTeamId]);
  useRushLayer(map, rush, rushZones, rushColors);
  // Battle Royale (D99) : la zone à l'instant affiché (graine et temps de jeu d'après le journal).
  const br = useMemo(() => (layers.rush ? brAt(meta.br ?? null, meta.events, t) : null), [meta.br, meta.events, t, layers.rush]);
  useBrLayer(map, br, t);
  // Images superposées (D100) : dans leur dernier état, selon la vue choisie.
  const overlays = useMemo(
    () => (layers.overlays ? (meta.overlays ?? []).filter((o) => overlayVisibleTo(o, view === null ? { orga: true } : { orga: false, teamId: view })) : []),
    [meta.overlays, view, layers.overlays],
  );
  useOverlaysLayer(map, meta.game.id, overlays, 'orga');

  // Traînées des joueurs affichés.
  const trails = useMemo<Trail[]>(() => {
    if (trailMin === 0) return [];
    return snapshot.members.map((m) => ({
      id: m.membershipId,
      color: (m.teamId && colors.get(m.teamId)) || '#FFD24D',
      coords: trailAt(tracks.get(m.membershipId) ?? [], t, trailMin * 60_000),
    }));
  }, [snapshot.members, tracks, t, trailMin, colors]);

  const teamNameOf = useCallback((id: string) => meta.teams.find((x) => x.id === id)?.name ?? '', [meta.teams]);
  const nameOf = useCallback(
    (id: string) => {
      const m = meta.members.find((x) => x.membershipId === id);
      return m ? m.callsign || m.nickname : '?';
    },
    [meta.members],
  );

  // Événements visibles dans cette vue, et repères de la frise.
  const events = useMemo(() => kept.events.filter((e) => eventVisibleTo(view, e)), [kept.events, view]);
  const markers = useMemo<TimelineMarker[]>(
    () =>
      events.flatMap((e) => {
        const kind = markerKind(e);
        return kind ? [{ id: e.id, at: Date.parse(e.occurredAt), kind, label: describeEntry(e, nameOf, tr, teamNameOf) }] : [];
      }),
    [events, nameOf, tr],
  );

  // Éclairs : les événements des dernières secondes (au moins 3 s réelles, quelle que soit la vitesse).
  const flashes = useMemo<Flash[]>(() => {
    const window = Math.max(20_000, 3_000 * speed);
    const out: Flash[] = [];
    for (const e of events) {
      const at = Date.parse(e.occurredAt);
      if (at > t) break;
      if (t - at > window) continue;
      const kind = markerKind(e);
      if (!kind || hiddenKinds.has(kind)) continue;
      const where = eventPlace(e, tracks, meta);
      if (where) out.push({ id: e.id, lon: where[0], lat: where[1], color: MARKER_COLORS[kind], fade: 1 - (t - at) / window });
    }
    return out;
  }, [events, t, speed, hiddenKinds, tracks, meta]);
  useReplayLayer(map, trails, flashes);

  // Cartes BSE Médical tirées (D103) : à la position du joueur, couleur de son équipe.
  const hasMedic = useMemo(() => meta.events.some((e) => e.type === 'medic_draw'), [meta.events]);
  const medicMarks = useMemo<MedicMark[]>(() => {
    if (!layers.medic) return [];
    const span = medicMin * 60_000;
    const out: MedicMark[] = [];
    for (const e of events) {
      if (e.type !== 'medic_draw') continue;
      const at = Date.parse(e.occurredAt);
      if (at > t) break;
      if (span && t - at > span) continue;
      const p = e.payload as { position?: [number, number] | null; teamId?: string | null };
      if (!p.position || (p.teamId && hiddenTeams.has(p.teamId))) continue;
      out.push({ id: e.id, lon: p.position[0], lat: p.position[1], color: (p.teamId && colors.get(p.teamId)) || '#E8E8E8', fade: span ? 1 - (t - at) / span : 1 });
    }
    return out;
  }, [events, t, layers.medic, medicMin, hiddenTeams, colors]);
  useMedicLayer(map, medicMarks);

  // Carte de chaleur (D85) : passages jusqu'au curseur, joueurs affichés seulement (équipe de la vue, filtres).
  const heatT = Math.floor(t / 30_000);
  const heat = useMemo(() => {
    if (!layers.heat) return null;
    const until = (heatT + 1) * 30_000;
    const shown = new Map(meta.members.map((m) => [m.membershipId, m]));
    const keep = (id: string) => {
      const m = shown.get(id);
      return !!m && !!m.teamId && (view === null || m.teamId === view) && !hiddenTeams.has(m.teamId) && !(m.unitId && hiddenUnits.has(m.unitId));
    };
    return heatPoints([...tracks].map(([id, pts]) => [id, pts.filter((p) => p[0] <= until)] as [string, TrackPoint[]]), keep);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layers.heat, heatT, meta.members, view, hiddenTeams, hiddenUnits, tracks, version]);
  useHeatLayer(map, heat);

  // Bilan PDF (D97) : carte de chaleur de toute la partie, puis la vue revient où elle était.
  const captureHeat = useCallback(async () => {
    if (!map) return null;
    const before = { t, heat: layers.heat };
    setPlaying(false);
    setLayers((l) => ({ ...l, heat: true }));
    setT(to);
    await new Promise((r) => window.setTimeout(r, 1200));
    const img = await captureMap(map);
    setT(before.t);
    if (!before.heat) setLayers((l) => ({ ...l, heat: false }));
    return img;
  }, [map, t, layers.heat, to]);

  const toggle = <T,>(set: Set<T>, value: T) => {
    const next = new Set(set);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    return next;
  };

  const past = useMemo(
    () =>
      events
        .filter((e) => Date.parse(e.occurredAt) <= t && !hiddenKinds.has(markerKind(e) ?? 'alert'))
        .slice(-150)
        .reverse(),
    [events, t, hiddenKinds],
  );
  const chat = useMemo(
    () => meta.messages.filter((m) => Date.parse(m.createdAt) <= t && (view === null || m.teamId === view)).slice(-150).reverse(),
    [meta.messages, t, view],
  );

  return (
    <div className="stack replay-view">
      <div className="replay-bar">
        <label className="field-inline">
          {tr('replay.view')}
          <select value={view ?? ''} onChange={(e) => setView(e.target.value || null)}>
            <option value="">{tr('replay.viewAll')}</option>
            {meta.teams.map((x) => (
              <option key={x.id} value={x.id}>{tr('replay.viewTeam', { name: x.name })}</option>
            ))}
          </select>
        </label>
        {view === null && (
          <label className="field-inline">
            {tr('replay.colors')}
            <select
              value={realColors ? '__real' : (blufor ?? '')}
              onChange={(e) => {
                if (e.target.value === '__real') setRealColors(true);
                else {
                  setRealColors(false);
                  setBlufor(e.target.value);
                }
              }}
            >
              {meta.teams.map((x) => (
                <option key={x.id} value={x.id}>{tr('replay.bluforIs', { name: x.name })}</option>
              ))}
              <option value="__real">{tr('replay.realColors')}</option>
            </select>
          </label>
        )}
        {view === null && !realColors && meta.teams.length > 1 && (
          <button className="btn" onClick={() => setBlufor(drawBlufor(teamIds, Math.random()))}>{tr('replay.redraw')}</button>
        )}
        <label className="field-inline">
          {tr('replay.trails')}
          <select value={trailMin} onChange={(e) => setTrailMin(Number(e.target.value) as (typeof TRAIL_CHOICES)[number])}>
            {TRAIL_CHOICES.map((m) => (
              <option key={m} value={m}>{m === 0 ? tr('replay.trailsOff') : tr('replay.trailsMin', { count: m })}</option>
            ))}
          </select>
        </label>
        <span className="replay-legend">
          {meta.teams.map((x) => (
            <span key={x.id} className="small">
              <span className="swatch" style={{ background: colors.get(x.id) }} />
              {x.name}
            </span>
          ))}
        </span>
        {onTrim && <button className="btn" onClick={onTrim}>{tr('replay.trim.open')}</button>}
        {onTrim && meta.trim && <span className="dim small">{tr('replay.trim.active')}</span>}
      </div>

      <div className="live-console">
        <div className="panel live-map">
          <TacticalMap basemap={basemap} bounds={meta.game.bounds} fitToBounds onReady={setMap} />
          <Terrain3dToggle />
          {loading && <span className="replay-loading small">{tr('replay.loading')}</span>}
        </div>
        <div className="live-side">
          <div className="tabs" role="tablist">
            {(['journal', 'chat', 'filters', 'report', 'pdf'] as const).map((id) => (
              <button key={id} role="tab" className="btn" aria-selected={side === id} onClick={() => setSide(id)}>
                {tr(`replay.side.${id}`)}
              </button>
            ))}
          </div>
          {side === 'journal' && (
            <ul className="rows replay-journal">
              {past.length === 0 && <li className="dim">{tr('journal.empty')}</li>}
              {past.map((e) => {
                const kind = markerKind(e);
                return (
                  <li key={e.id} className="row">
                    <button className="link-button" onClick={() => seek(Date.parse(e.occurredAt))}>
                      <span className="data dim">{hms(e.occurredAt)}</span>{' '}
                      {kind && <span className="replay-dot" style={{ background: MARKER_COLORS[kind] }} />} {describeEntry(e, nameOf, tr, teamNameOf)}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {side === 'chat' && (
            <ul className="rows replay-journal">
              {chat.length === 0 && <li className="dim">{tr('journal.empty')}</li>}
              {chat.map((m) => (
                <li key={m.id} className="row">
                  <button className="link-button" onClick={() => seek(Date.parse(m.createdAt))}>
                    <span className="data dim">{hms(m.createdAt)}</span> <span className="dim small">[{tr(`chat.channel.${m.channel}`)}]</span>{' '}
                    <strong>{m.senderName}</strong> : {m.body}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {side === 'report' && (
            <ReportPanel meta={kept} tracks={tracks} version={version} complete={complete} colors={colors} nameOf={nameOf} teamNameOf={teamNameOf} onSeek={seek} />
          )}
          {side === 'pdf' && (
            <AarPanel
              meta={kept}
              tracks={tracks}
              version={version}
              complete={complete}
              colors={colors}
              nameOf={nameOf}
              teamNameOf={teamNameOf}
              map={map}
              t={t}
              captureHeat={captureHeat}
            />
          )}
          {side === 'filters' && (
            <div className="panel stack">
              <fieldset className="field">
                <legend>{tr('replay.layers')}</legend>
                {(['markers', 'drawings', 'zones', 'flags', ...(meta.rush || meta.br ? (['rush'] as const) : []), 'perks', ...(meta.overlays?.length ? (['overlays'] as const) : []), ...(hasMedic ? (['medic'] as const) : []), 'heat'] as const).map((k) => (
                  <label key={k} className="check">
                    <input type="checkbox" checked={layers[k]} onChange={() => setLayers((l) => ({ ...l, [k]: !l[k] }))} /> {tr(`replay.layer.${k}`)}
                  </label>
                ))}
                {hasMedic && layers.medic && (
                  <label className="field-row">
                    {tr('replay.medicFor')}{' '}
                    <select value={medicMin} onChange={(e) => setMedicMin(Number(e.target.value) as (typeof MEDIC_REPLAY_DURATIONS)[number])}>
                      {MEDIC_REPLAY_DURATIONS.map((m) => (
                        <option key={m} value={m}>{m ? tr('replay.medicMin', { count: m }) : tr('replay.medicAll')}</option>
                      ))}
                    </select>
                  </label>
                )}
              </fieldset>
              <fieldset className="field">
                <legend>{tr('unitFilter.title')}</legend>
                <UnitFilterPanel
                  teams={meta.teams.map((tm) => ({ ...tm, color: colors.get(tm.id) ?? tm.color }))}
                  units={meta.units}
                  filter={{ display: unitDisplay, hiddenUnits, hiddenTeams }}
                  onChange={(f) => {
                    setUnitDisplay(f.display);
                    setHiddenUnits(new Set(f.hiddenUnits));
                    setHiddenTeams(new Set(f.hiddenTeams));
                  }}
                />
              </fieldset>
            </div>
          )}
        </div>
      </div>

      {trimming && (
        <div className="panel replay-trim">
          <p>
            {tr('replay.trim.keep')} <strong className="data">{dayTime(cut.from)}</strong> → <strong className="data">{dayTime(cut.to)}</strong>{' '}
            <span className="dim data">({elapsed(cut.to - cut.from)})</span>
          </p>
          <div className="row-actions">
            <button className="btn" onClick={() => moveCut('from', t)}>{tr('replay.trim.startHere')}</button>
            <button className="btn" onClick={() => moveCut('to', t)}>{tr('replay.trim.endHere')}</button>
            <button className="btn btn-primary" disabled={trimming.busy} onClick={() => trimming.onSave({ from: new Date(cut.from).toISOString(), to: new Date(cut.to).toISOString() })}>
              {tr('replay.trim.save')}
            </button>
            {meta.trim && <button className="btn" disabled={trimming.busy} onClick={() => trimming.onSave(null)}>{tr('replay.trim.keepAll')}</button>}
            <button className="btn" onClick={trimming.onCancel}>{tr('common.cancel')}</button>
          </div>
          <p className="dim small">{tr('replay.trim.hint')}</p>
        </div>
      )}
      <Timeline
        trim={trimming && { ...cut, onMove: moveCut }}
        from={from}
        to={to}
        t={t}
        playing={playing}
        speed={speed}
        markers={markers}
        hiddenKinds={hiddenKinds}
        onSeek={seek}
        onPlay={(p) => {
          if (p && t >= to) setT(from);
          setPlaying(p);
        }}
        onSpeed={setSpeed}
        onToggleKind={(k) => setHiddenKinds((s) => toggle(s, k))}
      />
    </div>
  );
}

/** Où dessiner l'éclair d'un événement : position du joueur à cet instant, ou centre du perk. */
function eventPlace(e: ReplayEvent, tracks: ReadonlyMap<string, readonly TrackPoint[]>, meta: ReplayMeta): [number, number] | null {
  const p = e.payload;
  if (Array.isArray(p.center)) return p.center as [number, number];
  if (typeof p.activationId === 'string') {
    const a = meta.perks.find((x) => x.id === p.activationId);
    if (a) return a.center as [number, number];
  }
  if (typeof p.membershipId === 'string') {
    const pos = positionAt(tracks.get(p.membershipId) ?? [], Date.parse(e.occurredAt));
    if (pos) return [pos.lon, pos.lat];
  }
  return null;
}
