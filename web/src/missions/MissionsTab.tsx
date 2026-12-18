import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap, MapMouseEvent } from 'maplibre-gl';
import {
  MISSION_MAX_OBJECTIVES,
  MISSION_MAX_PHOTOS,
  MISSION_TARGETS,
  type Game,
  type Member,
  type Mission,
  type MissionTarget,
  type Team,
  type Unit,
} from '@bse/shared';
import { api } from '../api/client';
import { useSettings } from '../state/settings';
import { TacticalMap } from '../map/TacticalMap';
import { useAsync } from '../ui/useAsync';
import { Icon } from '../ui/Icon';
import { preparePhoto, uploadPhoto } from '../objects/photos';
import { useMissions } from './useMissions';
import { useMissionMarkers } from './missionMarkers';
import { MissionPhoto, MissionPhotoViewer } from './MissionCard';

type Run = (fn: () => Promise<unknown>) => Promise<void>;

interface Draft {
  title: string;
  description: string;
  objectives: string;
  photoIds: string[];
  position: [number, number] | null;
}
const EMPTY: Draft = { title: '', description: '', objectives: '', photoIds: [], position: null };
const toDraft = (m: Mission): Draft => ({ title: m.title, description: m.description, objectives: m.objectives.join('\n'), photoIds: m.photoIds, position: m.position });

/**
 * Onglet « Missions » (D94) : l'orga prépare ses missions (texte, objectifs, 2 photos,
 * point sur la carte), les attribue à une équipe, à son commandement, à une unité ou à
 * un joueur, suit les accusés de réception, puis rend son verdict avec des points.
 */
export function MissionsTab({ game, teams, units, readOnly, run }: { game: Game; teams: Team[]; units: Unit[]; readOnly: boolean; run: Run }) {
  const { t } = useTranslation();
  const basemap = useSettings((s) => s.basemap);
  const [map, setMap] = useState<MlMap | null>(null);
  const missions = useMissions({ socket: null, gameId: game.id, as: 'orga' });
  const members = useAsync(() => api<Member[]>(`/games/${game.id}/members`), [game.id]);
  const [selected, setSelected] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [placing, setPlacing] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const current = missions.missions.find((m) => m.id === selected) ?? null;
  const editable = !readOnly && (!current || current.status === 'draft' || current.status === 'assigned');

  // Les accusés arrivent sans socket ici : relecture régulière tant que l'onglet est ouvert.
  const { refresh } = missions;
  useEffect(() => {
    const id = window.setInterval(() => void refresh(), 15_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  const pick = useCallback((m: Mission | null) => {
    if (m?.id === 'preview') return;
    setSelected(m ? m.id : null);
    setDraft(m ? toDraft(m) : EMPTY);
    setPlacing(false);
  }, []);
  // Le point affiché suit le brouillon en cours (déplacé avant d'enregistrer).
  const shown = useMemo(() => {
    if (selected === 'new') return draft.position ? [...missions.missions, previewOf(draft, game.id)] : missions.missions;
    return missions.missions.map((m) => (m.id === selected ? { ...m, position: draft.position } : m));
  }, [missions.missions, selected, draft, game.id]);
  useMissionMarkers(map, shown, pick, selected === 'new' ? 'preview' : selected);

  useEffect(() => {
    if (!map || !placing) return;
    const click = (e: MapMouseEvent) => {
      setDraft((d) => ({ ...d, position: [e.lngLat.lng, e.lngLat.lat] }));
      setPlacing(false);
    };
    map.on('click', click);
    map.getCanvas().style.cursor = 'crosshair';
    return () => {
      map.off('click', click);
      map.getCanvas().style.cursor = '';
    };
  }, [map, placing]);

  const body = () => ({
    title: draft.title.trim(),
    description: draft.description.trim(),
    objectives: draft.objectives.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, MISSION_MAX_OBJECTIVES),
    photoIds: draft.photoIds,
    position: draft.position,
  });
  const save = () =>
    run(async () => {
      const m = current ? await missions.update(current.id, body()) : await missions.create(body());
      pick(m);
    });

  const addPhoto = (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    void run(async () => {
      const id = crypto.randomUUID();
      await uploadPhoto(game.id, id, await preparePhoto(file));
      setDraft((d) => ({ ...d, photoIds: [...d.photoIds, id].slice(0, MISSION_MAX_PHOTOS) }));
    }).finally(() => setUploading(false));
  };

  const groups = useMemo(() => {
    const order = ['assigned', 'draft', 'success', 'failure'] as const;
    return order.map((s) => ({ status: s, list: missions.missions.filter((m) => m.status === s) })).filter((g) => g.list.length);
  }, [missions.missions]);

  return (
    <div className="live-console">
      <div className="live-map panel" style={{ padding: 0 }}>
        <TacticalMap basemap={basemap} bounds={game.bounds} fitToBounds onReady={setMap} />
        {placing && <div className="map-toast" role="status">{t('missions.placeHint')}</div>}
      </div>
      <div className="live-side">
        <section className="panel stack">
          <div className="topbar">
            <h3 style={{ margin: 0 }}>{t('missions.title')} ({missions.missions.length})</h3>
            <button className="btn btn-primary" disabled={readOnly} onClick={() => { pick(null); setSelected('new'); }}>
              + {t('missions.new')}
            </button>
          </div>
          {missions.missions.length === 0 && <p className="hint">{t('missions.empty')}</p>}
          {groups.map((g) => (
            <div key={g.status}>
              <h4 className="mission-group">{t(`missions.status.${g.status}`)}</h4>
              <ul className="rows">
                {g.list.map((m) => (
                  <li key={m.id} className="row">
                    <button className="link-button" aria-pressed={m.id === selected} onClick={() => pick(m)}>
                      <strong>{m.title}</strong>
                    </button>
                    <span className="dim">
                      {m.targetName ?? ''}
                      {m.status === 'assigned' && ` · ${t('missions.acks', { count: m.recipients.filter((r) => r.ackAt).length, total: m.recipients.length })}`}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>

        {selected && (
          <section className="panel stack" aria-label={t('missions.editor')}>
            <div className="topbar">
              <h3 style={{ margin: 0 }}>{current ? current.title : t('missions.new')}</h3>
              <button className="btn btn-icon" onClick={() => pick(null)} aria-label={t('common.close')}>✕</button>
            </div>
            {current && <p className="hint">{t(`missions.statusHint.${current.status}`)}</p>}
            <label className="field">
              <span className="field-label">{t('missions.fieldTitle')}</span>
              <input value={draft.title} maxLength={80} disabled={!editable} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">{t('missions.fieldDescription')}</span>
              <textarea rows={3} maxLength={1000} value={draft.description} disabled={!editable} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
            </label>
            <label className="field">
              <span className="field-label">{t('missions.fieldObjectives')}</span>
              <textarea rows={3} value={draft.objectives} disabled={!editable} placeholder={t('missions.objectivesHint')} onChange={(e) => setDraft({ ...draft, objectives: e.target.value })} />
            </label>
            <div className="field">
              <span className="field-label">{t('missions.fieldPhotos', { max: MISSION_MAX_PHOTOS })}</span>
              <div className="mission-photos">
                {draft.photoIds.map((id) => (
                  <span key={id} className="mission-photo-edit">
                    <MissionPhoto gameId={game.id} photoId={id} onOpen={() => setPhoto(id)} />
                    {editable && (
                      <button className="link-button" onClick={() => setDraft({ ...draft, photoIds: draft.photoIds.filter((x) => x !== id) })}>{t('missions.removePhoto')}</button>
                    )}
                  </span>
                ))}
                {editable && draft.photoIds.length < MISSION_MAX_PHOTOS && (
                  <label className="btn">
                    <Icon name="camera" /> {uploading ? t('common.loading') : t('missions.addPhoto')}
                    <input type="file" accept="image/*" hidden disabled={uploading} onChange={(e) => addPhoto(e.target.files?.[0])} />
                  </label>
                )}
              </div>
            </div>
            <div className="field">
              <span className="field-label">{t('missions.fieldPoint')}</span>
              <div className="row-actions">
                <button className="btn" disabled={!editable} aria-pressed={placing} onClick={() => setPlacing((p) => !p)}>
                  <Icon name="pin" /> {draft.position ? t('missions.movePoint') : t('missions.placePoint')}
                </button>
                {draft.position && editable && <button className="btn" onClick={() => setDraft({ ...draft, position: null })}>{t('missions.clearPoint')}</button>}
              </div>
              <span className="hint">{t('missions.pointHint')}</span>
            </div>
            {editable && (
              <button className="btn btn-primary" disabled={!draft.title.trim()} onClick={() => void save()}>{t('common.save')}</button>
            )}
            {current && <AssignForm key={current.id} mission={current} teams={teams} units={units} members={members.data ?? []} readOnly={readOnly} run={run} assign={missions.assign} />}
            {current?.status === 'assigned' && <ResolveForm mission={current} readOnly={readOnly} run={run} resolve={missions.resolve} />}
            {current && current.recipients.length > 0 && (
              <details className="fold">
                <summary>{t('missions.recipients', { count: current.recipients.length })}</summary>
                <ul className="rows">
                  {current.recipients.map((r) => (
                    <li key={r.membershipId} className="row">
                      <span>{r.name}</span>
                      <span className={r.ackAt ? '' : 'dim'}>{r.ackAt ? t('missions.ackedAt', { time: new Date(r.ackAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }) : t('missions.notAcked')}</span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {current && !readOnly && (
              <button
                className="btn btn-danger"
                onClick={() => {
                  if (!window.confirm(t('missions.confirmDelete', { title: current.title }))) return;
                  void run(async () => {
                    await missions.remove(current.id);
                    pick(null);
                  });
                }}
              >
                {t('missions.delete')}
              </button>
            )}
          </section>
        )}
      </div>
      {photo && <MissionPhotoViewer gameId={game.id} photoId={photo} title={draft.title} onClose={() => setPhoto(null)} />}
    </div>
  );
}

/** Aperçu du point d'une mission pas encore enregistrée. */
function previewOf(d: Draft, gameId: string): Mission {
  const now = new Date().toISOString();
  return {
    id: 'preview',
    gameId,
    title: d.title || '…',
    description: '',
    objectives: [],
    photoIds: [],
    position: d.position,
    status: 'draft',
    target: null,
    teamId: null,
    unitId: null,
    membershipId: null,
    targetName: null,
    recipients: [],
    assignedAt: null,
    resolvedAt: null,
    scoreDelta: 0,
    commandDelta: 0,
    createdAt: now,
    updatedAt: now,
  };
}

function AssignForm({
  mission,
  teams,
  units,
  members,
  readOnly,
  run,
  assign,
}: {
  mission: Mission;
  teams: Team[];
  units: Unit[];
  members: Member[];
  readOnly: boolean;
  run: Run;
  assign: ReturnType<typeof useMissions>['assign'];
}) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<MissionTarget>(mission.target ?? 'team');
  const [teamId, setTeamId] = useState(mission.teamId ?? teams[0]?.id ?? '');
  const [unitId, setUnitId] = useState(mission.unitId ?? '');
  const [memberId, setMemberId] = useState(mission.membershipId ?? '');
  if (mission.status === 'success' || mission.status === 'failure') {
    return <p className="hint">{t('missions.assignedTo', { name: mission.targetName ?? '' })}</p>;
  }
  const teamUnits = units.filter((u) => u.teamId === teamId);
  const teamMembers = members.filter((m) => m.teamId === teamId);
  const ok = teamId && (target !== 'unit' || unitId) && (target !== 'member' || memberId);
  return (
    <fieldset className="mission-assign">
      <legend>{mission.status === 'draft' ? t('missions.assign') : t('missions.reassign')}</legend>
      <div className="choice-row" role="radiogroup" aria-label={t('missions.target')}>
        {MISSION_TARGETS.map((x) => (
          <button key={x} type="button" role="radio" className="btn choice" aria-checked={target === x} disabled={readOnly} onClick={() => setTarget(x)}>
            {t(`missions.targets.${x}`)}
          </button>
        ))}
      </div>
      <label className="field">
        <span className="field-label">{t('missions.team')}</span>
        <select value={teamId} disabled={readOnly} onChange={(e) => { setTeamId(e.target.value); setUnitId(''); setMemberId(''); }}>
          {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
        </select>
      </label>
      {target === 'unit' && (
        <label className="field">
          <span className="field-label">{t('missions.unit')}</span>
          <select value={unitId} disabled={readOnly} onChange={(e) => setUnitId(e.target.value)}>
            <option value="">—</option>
            {teamUnits.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      )}
      {target === 'member' && (
        <label className="field">
          <span className="field-label">{t('missions.member')}</span>
          <select value={memberId} disabled={readOnly} onChange={(e) => setMemberId(e.target.value)}>
            <option value="">—</option>
            {teamMembers.map((m) => <option key={m.membershipId} value={m.membershipId}>{m.callsign || m.nickname}</option>)}
          </select>
        </label>
      )}
      <button
        className="btn btn-primary"
        disabled={readOnly || !ok}
        onClick={() =>
          void run(() => assign(mission.id, { target, teamId, unitId: target === 'unit' ? unitId : null, membershipId: target === 'member' ? memberId : null }))
        }
      >
        {mission.status === 'draft' ? t('missions.send') : t('missions.resend')}
      </button>
    </fieldset>
  );
}

function ResolveForm({ mission, readOnly, run, resolve }: { mission: Mission; readOnly: boolean; run: Run; resolve: ReturnType<typeof useMissions>['resolve'] }) {
  const { t } = useTranslation();
  const [score, setScore] = useState(0);
  const [command, setCommand] = useState(0);
  const done = (result: 'success' | 'failure') => {
    if (!window.confirm(t(result === 'success' ? 'missions.confirmSuccess' : 'missions.confirmFailure', { title: mission.title }))) return;
    void run(() => resolve(mission.id, { result, scoreDelta: score, commandDelta: command }));
  };
  return (
    <fieldset className="mission-assign">
      <legend>{t('missions.verdict')}</legend>
      <p className="hint">{t('missions.verdictHint')}</p>
      <div className="grid-form">
        <label className="field">
          <span className="field-label">{t('missions.scoreDelta')}</span>
          <input type="number" step={1} value={score} disabled={readOnly} onChange={(e) => setScore(Math.trunc(Number(e.target.value) || 0))} />
        </label>
        <label className="field">
          <span className="field-label">{t('missions.commandDelta')}</span>
          <input type="number" step={1} value={command} disabled={readOnly} onChange={(e) => setCommand(Math.trunc(Number(e.target.value) || 0))} />
        </label>
      </div>
      <div className="row-actions">
        <button className="btn btn-primary" disabled={readOnly} onClick={() => done('success')}>{t('missions.success')}</button>
        <button className="btn btn-danger" disabled={readOnly} onClick={() => done('failure')}>{t('missions.failure')}</button>
      </div>
    </fieldset>
  );
}
