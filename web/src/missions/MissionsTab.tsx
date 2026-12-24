import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import { MISSION_MAX_PHOTOS, missionIcons, type Flag, type Game, type Member, type Mission, type MissionIcon, type Team, type Unit } from '@bse/shared';
import { api } from '../api/client';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { useZonesLayer, zoneShape } from '../map/zonesLayer';
import { useZones } from '../zones/useZones';
import { useAsync } from '../ui/useAsync';
import { useClock } from '../ui/useClock';
import { Icon } from '../ui/Icon';
import { preparePhoto, uploadPhoto } from '../objects/photos';
import { IconPicker } from '../objects/IconPicker';
import type { IconCategory } from '../icons';
import { useMissions } from './useMissions';
import { useMissionIcons, useMissionMarkers } from './missionMarkers';
import { MissionPhotoViewer, MissionTimer } from './MissionCard';
import { BriefTab, FollowTab, SendTab, type SheetProps } from './MissionSheet';
import { duplicate, editBlock, emptyDraft, STAGES, stageOf, START, toDraft, toInput, type Draft } from './model';

type Run = (fn: () => Promise<unknown>) => Promise<void>;
/** Ce que fera le prochain toucher de la carte. */
export type Tool = { kind: 'point' } | { kind: 'pick'; block: string } | { kind: 'icon'; block: string; iconKey: string } | { kind: 'move'; block: string; id: string };
type SheetTab = 'brief' | 'send' | 'follow';

/** Symboles proposés pour une mission : tâches tactiques APP-6, puis les points (D120). */
const ICON_TABS: readonly IconCategory[] = ['missions', 'points'];
const DEFAULT_COLOR = '#FFD24D';

/**
 * Onglet « Missions » (D94, D120) : la liste par avancement, la carte, et la fiche de la
 * mission choisie en trois volets (briefing, attribution, suivi).
 */
export function MissionsTab({ game, teams, units, readOnly, run }: { game: Game; teams: Team[]; units: Unit[]; readOnly: boolean; run: Run }) {
  const { t } = useTranslation();
  const basemap = useSettings((s) => s.basemap);
  const [map, setMap] = useState<MlMap | null>(null);
  const missions = useMissions({ socket: null, gameId: game.id, as: 'orga' });
  const members = useAsync(() => api<Member[]>(`/games/${game.id}/members`), [game.id]);
  const flags = useAsync(() => api<Flag[]>(`/games/${game.id}/flags`), [game.id]);
  const zones = useZones({ socket: null, gameId: game.id, as: 'orga' });
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(''));
  const [tab, setTab] = useState<SheetTab>('brief');
  const [tool, setTool] = useState<Tool | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const mapBox = useRef<HTMLDivElement>(null);
  const firstTeam = teams[0]?.id ?? '';
  const current = missions.missions.find((m) => m.id === selected) ?? null;
  const editable = !readOnly && (!current || current.status === 'draft' || current.status === 'assigned');
  const dirty = selected !== null && editable && JSON.stringify(toInput(draft)) !== JSON.stringify(toInput(current ? toDraft(current, firstTeam) : emptyDraft(firstTeam)));

  // Accusés, phases et comptes rendus arrivent sans socket ici : relecture régulière tant que l'onglet est ouvert.
  const { refresh } = missions;
  useEffect(() => {
    const id = window.setInterval(() => void refresh(), 10_000);
    return () => window.clearInterval(id);
  }, [refresh]);
  const refreshZones = zones.refresh;
  useEffect(() => {
    void refreshZones();
  }, [refreshZones]);

  const open = useCallback((id: string | 'new' | null, next: Draft, to: SheetTab = 'brief') => {
    setSelected(id);
    setDraft(next);
    setTab(to);
    setTool(null);
  }, []);
  const leaveOk = () => !dirty || window.confirm(t('missions.discard'));
  const pick = (m: Mission | null) => {
    if (m?.id === 'preview' || m?.id === selected || !leaveOk()) return;
    if (m) open(m.id, toDraft(m, firstTeam), m.status === 'draft' ? 'brief' : 'follow');
    else open(null, emptyDraft(firstTeam));
  };
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const onPick = useCallback((m: Mission) => pickRef.current(m), []);

  // La fiche ouverte vient en vue (téléphone et tablette : elle est sous la carte).
  useEffect(() => {
    if (selected) void document.getElementById('mission-sheet')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [selected]);

  // Le point et les icônes affichés suivent le brouillon en cours, avant d'enregistrer.
  const { title, position } = draft;
  const shown = useMemo(() => {
    const list = missions.missions.map((m) => (m.id === selected ? { ...m, position } : m));
    return selected === 'new' ? [...list, { id: 'preview', title: title || '…', status: 'draft', position } as Mission] : list;
  }, [missions.missions, selected, title, position]);
  useMissionMarkers(map, shown, onPick, selected === 'new' ? 'preview' : selected);
  const { icons, phases } = draft;
  const shownIcons = useMemo(() => (selected ? missionIcons({ icons, phases } as unknown as Mission) : []), [selected, icons, phases]);
  useMissionIcons(map, shownIcons);
  useZonesLayer(map, zones.zones, selected ? draft.zoneId : null);

  const waiting = tool !== null && tool.kind !== 'pick';
  const useTool = (next: Tool | null) => {
    setTool(next);
    if (next) void mapBox.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  useEffect(() => {
    if (!map || !tool || tool.kind === 'pick') return;
    const click = (e: MapMouseEvent) => {
      const at: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      const id = crypto.randomUUID();
      setDraft((d) => {
        if (tool.kind === 'point') return { ...d, position: at };
        if (tool.kind === 'move') return editBlock(d, tool.block, (b) => ({ icons: b.icons.map((i) => (i.id === tool.id ? { ...i, position: at } : i)) }));
        const icon: MissionIcon = { id, iconKey: tool.iconKey, color: DEFAULT_COLOR, label: '', position: at };
        return editBlock(d, tool.block, (b) => ({ icons: [...b.icons, icon] }));
      });
      setTool(null);
      if (tool.kind !== 'point') window.setTimeout(() => void document.getElementById(`mission-block-${tool.block}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 50);
    };
    map.once('click', click);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
  }, [map, tool]);

  const saveDraft = () => (current ? missions.update(current.id, toInput(draft)) : missions.create(toInput(draft)));
  const save = () =>
    run(async () => {
      const m = await saveDraft();
      open(m.id, toDraft(m, firstTeam), tab);
    });
  /** Envoyer (ou renvoyer) : ce qui est écrit d'abord, puis l'attribution. */
  const send = () => {
    if (current?.status === 'assigned' && !window.confirm(t('missions.confirmResend', { title: current.title }))) return;
    void run(async () => {
      const saved = dirty || !current ? await saveDraft() : current;
      setSelected(saved.id);
      const m = await missions.assign(saved.id, draft.to);
      open(m.id, toDraft(m, firstTeam), 'follow');
    });
  };

  const addPhotos = (files: FileList | null, block: string) => {
    if (!files?.length) return;
    const have = (block === START ? draft : draft.phases.find((p) => p.id === block))?.photoIds.length ?? 0;
    const list = [...files].slice(0, MISSION_MAX_PHOTOS - have);
    setUploading(block);
    void run(async () => {
      for (const file of list) {
        const id = crypto.randomUUID();
        await uploadPhoto(game.id, id, await preparePhoto(file));
        setDraft((d) => editBlock(d, block, (b) => ({ photoIds: [...b.photoIds, id] })));
      }
    }).finally(() => setUploading(null));
  };

  const selectZone = (zoneId: string | null) => {
    const zone = zones.zones.find((z) => z.id === zoneId);
    setDraft((d) => ({ ...d, zoneId, position: d.position ?? (zone ? zoneShape(zone).anchor : null) }));
  };

  const groups = STAGES.map((stage) => ({ stage, list: missions.missions.filter((m) => stageOf(m) === stage) })).filter((g) => g.list.length);
  const now = useClock(missions.missions.some((m) => m.dueAt));
  const sheet: SheetProps = {
    game, teams, units, mission: current, draft, setDraft, editable, readOnly, run, api: missions, tool, setTool: useTool, uploading, addPhotos, openPhoto: setPhoto,
    zones: zones.zones, selectZone, flags: flags.data ?? [], members: members.data ?? [], missions: missions.missions, now,
  };
  const tabs: SheetTab[] = current && current.status !== 'draft' ? ['brief', 'send', 'follow'] : ['brief', 'send'];
  const canSave = draft.title.trim() !== '';

  return (
    <div className="missions-grid">
      <section className="panel stack missions-list">
        <h2>
          <Icon name="pin" /> {t('missions.title')} ({missions.missions.length})
          <button className="btn btn-primary" disabled={readOnly} onClick={() => leaveOk() && open('new', emptyDraft(firstTeam))}>
            <Icon name="plus" /> {t('missions.newShort')}
          </button>
        </h2>
        {missions.missions.length === 0 && <p className="hint">{t('missions.empty')}</p>}
        {groups.map((g) => (
          <div key={g.stage}>
            <h3 className="mission-group" data-stage={g.stage}>{t(`missions.stage.${g.stage}`)} <span>{g.list.length}</span></h3>
            <ul className="mission-lines">
              {g.list.map((m) => (
                <li key={m.id}><MissionLine mission={m} color={teams.find((tm) => tm.id === (m.teamId ?? m.launch?.to.teamId))?.color} open={m.id === selected} now={now} missions={missions.missions} onOpen={() => pick(m)} /></li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <div className="live-map panel missions-map" ref={mapBox}>
        <TacticalMap basemap={basemap} bounds={game.bounds} fitToBounds onReady={setMap} />
        {waiting && (
          <div className="map-toast" role="status">
            {t(tool.kind === 'point' ? 'missions.placeHint' : 'missions.placeIconHint')} <button className="link-button" onClick={() => setTool(null)}>{t('common.cancel')}</button>
          </div>
        )}
        {tool?.kind === 'pick' && <IconPicker only={ICON_TABS} onCancel={() => setTool(null)} onPick={(iconKey) => setTool({ kind: 'icon', block: tool.block, iconKey })} />}
      </div>

      {selected && (
        <section className="panel stack mission-sheet" id="mission-sheet" aria-label={t('missions.editor')}>
          <h2>
            {current ? current.title : t('missions.new')}
            {current && <MissionTimer mission={current} now={now} />}
            <button className="btn btn-icon" onClick={() => pick(null)} aria-label={t('common.close')}>✕</button>
          </h2>
          <div className="chat-tabs" role="tablist">
            {tabs.map((k) => (
              <button key={k} role="tab" className="btn" aria-selected={tab === k} onClick={() => setTab(k)}>{t(`missions.tabs.${k}`)}</button>
            ))}
          </div>
          {tab === 'brief' && <BriefTab {...sheet} />}
          {tab === 'send' && <SendTab {...sheet} />}
          {tab === 'follow' && current && <FollowTab {...sheet} mission={current} />}
          {tab !== 'follow' && editable && (
            <div className="mission-actions">
              {tab === 'send' && !draft.when ? (
                <button className="btn btn-primary" disabled={!canSave || !sheetReady(draft)} onClick={send}><Icon name="mail" /> {t(current?.status === 'assigned' ? 'missions.resend' : 'missions.send')}</button>
              ) : null}
              {(dirty || !current) && (
                <button className={tab === 'send' && !draft.when ? 'btn' : 'btn btn-primary'} disabled={!canSave || (draft.when !== null && !sheetReady(draft))} onClick={() => void save()}>
                  {t(draft.when && tab === 'send' ? 'missions.schedule' : 'common.save')}
                </button>
              )}
            </div>
          )}
          {current && !readOnly && (
            <div className="row-actions">
              <button className="btn" onClick={() => leaveOk() && open('new', duplicate(toDraft(current, firstTeam), t('missions.copyOf', { title: current.title })))}><Icon name="copy" /> {t('missions.duplicate')}</button>
              <button
                className="btn btn-danger"
                onClick={() => {
                  if (!window.confirm(t('missions.confirmDelete', { title: current.title }))) return;
                  void run(async () => {
                    await missions.remove(current.id);
                    open(null, emptyDraft(firstTeam));
                  });
                }}
              >
                <Icon name="trash" /> {t('missions.delete')}
              </button>
            </div>
          )}
        </section>
      )}
      {photo && <MissionPhotoViewer gameId={game.id} photoId={photo} title={draft.title} onClose={() => setPhoto(null)} />}
    </div>
  );
}

const sheetReady = (d: Draft) => toInput({ ...d, when: d.when ?? { kind: 'time', at: '' } }).launch !== null;

/** Une mission de la liste : équipe, temps restant, phases faites, et ce qu'elle attend. */
function MissionLine({ mission: m, color, open, now, missions, onOpen }: { mission: Mission; color?: string; open: boolean; now: number; missions: readonly Mission[]; onOpen: () => void }) {
  const { t } = useTranslation();
  const stage = stageOf(m);
  const when = m.launch?.when;
  const detail =
    stage === 'run'
      ? t('missions.acks', { count: m.recipients.filter((r) => r.ackAt).length, total: m.recipients.length })
      : stage === 'judge'
        ? t(m.report ? 'missions.reportIn' : 'missions.timeUp')
        : stage === 'done'
          ? `${t(`missions.status.${m.status}`)}${m.scoreDelta ? ` · ${m.scoreDelta > 0 ? '+' : ''}${m.scoreDelta} pts` : ''}`
          : when?.kind === 'time'
            ? t('missions.line.time', { time: new Date(when.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })
            : when?.kind === 'mission'
              ? t('missions.line.mission', { title: missions.find((x) => x.id === when.missionId)?.title ?? '?' })
              : when
                ? t(`missions.line.${when.kind}`)
                : t('missions.line.manual');
  return (
    <button className="mission-line" aria-pressed={open} data-stage={stage} data-result={m.status} onClick={onOpen}>
      <span className="mission-line-head">
        <span className="swatch" style={{ background: color ?? 'transparent' }} /><strong>{m.title}</strong><MissionTimer mission={m} now={now} />
      </span>
      <span className="mission-line-detail">
        <span>{[m.targetName, detail].filter(Boolean).join(' · ')}</span>
        {m.phases.length > 0 && <span className="mission-dots" role="img" aria-label={t('missions.phasesDone', { count: m.phases.filter((p) => p.doneAt).length, total: m.phases.length })}>{m.phases.map((p) => <i key={p.id} data-on={!!p.doneAt} />)}</span>}
      </span>
    </button>
  );
}
