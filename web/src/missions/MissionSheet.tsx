import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  currentPhase,
  MISSION_MAX_ICONS,
  MISSION_MAX_OBJECTIVES,
  MISSION_MAX_PHOTOS,
  MISSION_TARGETS,
  type Flag,
  type Game,
  type Member,
  type Mission,
  type MissionIcon,
  type MissionLaunch,
  type Team,
  type Unit,
  type Zone,
} from '@bse/shared';
import { Icon } from '../ui/Icon';
import { iconLabel, iconUrl } from '../icons';
import { iconEntry, iconFile } from '../objects/render';
import { Choice, moveItem, useReorder } from '../console/mode-ui';
import { MissionPhoto } from './MissionCard';
import type { MissionsState } from './useMissions';
import type { Tool } from './MissionsTab';
import { editBlock, START, stageOf, type Draft } from './model';

export interface SheetProps {
  game: Game;
  teams: Team[];
  units: Unit[];
  members: Member[];
  zones: readonly Zone[];
  flags: readonly Flag[];
  missions: readonly Mission[];
  mission: Mission | null;
  draft: Draft;
  setDraft: (change: (d: Draft) => Draft) => void;
  editable: boolean;
  readOnly: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  api: MissionsState;
  tool: Tool | null;
  setTool: (t: Tool | null) => void;
  uploading: string | null;
  addPhotos: (files: FileList | null, block: string) => void;
  openPhoto: (id: string) => void;
  selectZone: (id: string | null) => void;
  now: number;
}

const hm = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Briefing : ce qui est donné dès le départ, puis les phases avec leurs photos et leurs icônes. */
export function BriefTab(p: SheetProps) {
  const { t } = useTranslation();
  const { draft, editable, setTool, tool } = p;
  const set = (patch: Partial<Draft>) => p.setDraft((d) => ({ ...d, ...patch }));
  const order = useReorder(draft.phases, !editable, (phases) => set({ phases }));
  const done = (id: string) => p.mission?.phases.find((x) => x.id === id)?.doneAt;
  const addPhase = () => {
    const id = crypto.randomUUID();
    set({ phases: [...draft.phases, { id, text: '', photoIds: [], icons: [] }] });
    window.setTimeout(() => document.querySelector<HTMLInputElement>(`#mission-block-${CSS.escape(id)} input`)?.focus(), 50);
  };
  return (
    <>
      <label className="field">
        <span className="field-label">{t('missions.fieldTitle')}</span>
        <input value={draft.title} maxLength={80} disabled={!editable} onChange={(e) => set({ title: e.target.value })} />
      </label>
      <label className="field">
        <span className="field-label">{t('missions.fieldDescription')}</span>
        <textarea rows={3} maxLength={1000} value={draft.description} disabled={!editable} onChange={(e) => set({ description: e.target.value })} />
      </label>

      <div className="mission-block" id={`mission-block-${START}`}>
        <span className="field-title">{t('missions.fromStart')}</span>
        <div className="row-actions">
          <button className="btn" disabled={!editable} aria-pressed={tool?.kind === 'point'} onClick={() => setTool(tool?.kind === 'point' ? null : { kind: 'point' })}>
            <Icon name="pin" /> {draft.position ? t('missions.movePoint') : t('missions.placePoint')}
          </button>
          {draft.position && editable && <button className="btn" onClick={() => set({ position: null })}>{t('missions.clearPoint')}</button>}
        </div>
        {(p.zones.length > 0 || draft.zoneId) && (
          <label className="rule">
            <span>{t('missions.zone')}</span>
            <select value={draft.zoneId ?? ''} disabled={!editable} onChange={(e) => p.selectZone(e.target.value || null)}>
              <option value="">{t('missions.noZone')}</option>
              {p.zones.filter((z) => z.type !== 'grid').map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </label>
        )}
        {draft.zoneId && <p className="hint">{t('missions.zoneHint')}</p>}
        <Attachments {...p} block={START} photoIds={draft.photoIds} icons={draft.icons} />
      </div>

      <Choice
        label={`${t('missions.phases')} (${draft.phases.length})`}
        value={draft.progressive ? 'step' : 'all'}
        options={[{ value: 'step', text: t('missions.reveal.step') }, { value: 'all', text: t('missions.reveal.all') }]}
        disabled={!editable}
        onChange={(v) => set({ progressive: v === 'step' })}
      />
      <p className="hint">{t(draft.progressive ? 'missions.reveal.stepHint' : 'missions.reveal.allHint')}</p>
      <ol className="mode-steps">
        {draft.phases.map((ph, i) => (
          <li key={ph.id} id={`mission-block-${ph.id}`} {...order.target(i)}>
            <span className="step-no" data-done={!!done(ph.id)} {...order.handle(i)}>{done(ph.id) ? '✓' : i + 1}</span>
            <div className="step-head">
              <input className="grow" aria-label={t('missions.phaseText', { n: i + 1 })} placeholder={t('missions.phasePlaceholder')} maxLength={200} value={ph.text} disabled={!editable} onChange={(e) => { const text = e.target.value; p.setDraft((d) => ({ ...d, phases: d.phases.map((x) => (x.id === ph.id ? { ...x, text } : x)) })); }} />
              {editable && (
                <span className="step-actions">
                  <button className="btn btn-icon" disabled={i === 0} aria-label={t('missions.up')} onClick={() => set({ phases: moveItem(draft.phases, i, i - 1) })}>▲</button>
                  <button className="btn btn-icon" disabled={i === draft.phases.length - 1} aria-label={t('missions.down')} onClick={() => set({ phases: moveItem(draft.phases, i, i + 1) })}>▼</button>
                  <button className="btn btn-icon" aria-label={t('missions.removePhase')} onClick={() => set({ phases: draft.phases.filter((x) => x.id !== ph.id) })}>✕</button>
                </span>
              )}
            </div>
            <Attachments {...p} block={ph.id} photoIds={ph.photoIds} icons={ph.icons} />
          </li>
        ))}
      </ol>
      {editable && draft.phases.length < MISSION_MAX_OBJECTIVES && <button className="btn" onClick={addPhase}><Icon name="plus" /> {t('missions.addPhase')}</button>}
    </>
  );
}

/** Photos et icônes d'un bloc (le départ ou une phase) : elles arrivent chez les joueurs avec lui. */
function Attachments({ game, block, photoIds, icons, editable, uploading, addPhotos, openPhoto, setDraft, tool, setTool }: SheetProps & { block: string; photoIds: string[]; icons: MissionIcon[] }) {
  const { t } = useTranslation();
  const setIcon = (id: string, patch: Partial<MissionIcon>) => setDraft((d) => editBlock(d, block, (b) => ({ icons: b.icons.map((i) => (i.id === id ? { ...i, ...patch } : i)) })));
  return (
    <div className="mission-attach">
      {photoIds.length > 0 && (
        <div className="mission-photos">
          {photoIds.map((id) => (
            <span key={id} className="mission-photo-edit">
              <MissionPhoto gameId={game.id} photoId={id} onOpen={() => openPhoto(id)} />
              {editable && <button className="btn btn-icon" aria-label={t('missions.removePhoto')} onClick={() => setDraft((d) => editBlock(d, block, (b) => ({ photoIds: b.photoIds.filter((x) => x !== id) })))}>✕</button>}
            </span>
          ))}
        </div>
      )}
      {icons.map((i) => {
        const entry = iconEntry(i.iconKey);
        const file = entry && iconFile(entry, 'friend');
        const name = entry ? iconLabel(entry, t) : i.iconKey;
        const moving = tool?.kind === 'move' && tool.id === i.id;
        return (
          <div key={i.id} className="mission-icon-row">
            {file && <img src={iconUrl(file)} alt={name} title={name} />}
            <input className="grow" aria-label={t('missions.iconLabel')} placeholder={name} maxLength={40} value={i.label} disabled={!editable} onChange={(e) => setIcon(i.id, { label: e.target.value })} />
            <input type="color" aria-label={t('missions.iconColor')} value={i.color} disabled={!editable} onChange={(e) => setIcon(i.id, { color: e.target.value })} />
            {editable && (
              <>
                <button className="btn btn-icon" aria-pressed={moving} aria-label={t('missions.moveIcon')} onClick={() => setTool(moving ? null : { kind: 'move', block, id: i.id })}><Icon name="pin" /></button>
                <button className="btn btn-icon" aria-label={t('missions.removeIcon')} onClick={() => setDraft((d) => editBlock(d, block, (b) => ({ icons: b.icons.filter((x) => x.id !== i.id) })))}>✕</button>
              </>
            )}
          </div>
        );
      })}
      {editable && (
        <div className="row-actions">
          {photoIds.length < MISSION_MAX_PHOTOS && (
            <label className="btn">
              <Icon name="camera" /> {uploading === block ? t('common.loading') : t('missions.addPhotos')}
              <input type="file" accept="image/*" multiple hidden disabled={uploading !== null} onChange={(e) => { addPhotos(e.target.files, block); e.target.value = ''; }} />
            </label>
          )}
          {icons.length < MISSION_MAX_ICONS && <button className="btn" onClick={() => setTool({ kind: 'pick', block })}><Icon name="plus" /> {t('missions.addIcon')}</button>}
        </div>
      )}
    </div>
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
/** Date ISO → champ date et heure locale. */
const toLocal = (iso: string) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

/** Attribution : à qui, quand, combien de temps, pour quels points. */
export function SendTab({ draft, setDraft, editable, mission, teams, units, members, missions, flags, zones }: SheetProps) {
  const { t } = useTranslation();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const { to, when } = draft;
  const setTo = (patch: Partial<Draft['to']>) => set({ to: { ...to, unitId: null, membershipId: null, ...patch } });
  const others = missions.filter((m) => m.id !== mission?.id);
  const areas = zones.filter((z) => z.shape !== 'line' && z.type !== 'grid');
  const teamOptions = teams.map((tm) => ({ value: tm.id, text: tm.name, color: tm.color }));
  // Une condition sans rien à désigner n'est pas proposée.
  const kinds = ['manual', 'time', ...(others.length ? ['mission'] : []), ...(flags.length ? ['flag'] : []), ...(areas.length ? ['zone'] : [])] as Array<'manual' | MissionLaunch['when']['kind']>;
  const setKind = (kind: (typeof kinds)[number]) => {
    const teamId = to.teamId || teams[0]?.id || '';
    set({
      when:
        kind === 'manual' ? null
        : kind === 'time' ? { kind, at: new Date(Math.ceil((Date.now() + 30 * 60_000) / 300_000) * 300_000).toISOString() }
        : kind === 'mission' ? { kind, missionId: others[0]!.id, result: 'success' }
        : kind === 'flag' ? { kind, flagId: flags[0]!.id, teamId }
        : { kind, zoneId: areas[0]!.id, teamId },
    });
  };
  const draftOnly = !mission || mission.status === 'draft';
  return (
    <>
      <Choice label={t('missions.target')} value={to.target} options={MISSION_TARGETS.map((x) => ({ value: x, text: t(`missions.targets.${x}`) }))} disabled={!editable} onChange={(target) => setTo({ target })} />
      <Choice label={t('missions.team')} value={to.teamId} options={teamOptions} disabled={!editable} onChange={(teamId) => setTo({ teamId })} />
      {to.target === 'unit' && (
        <label className="field">
          <span className="field-label">{t('missions.unit')}</span>
          <select value={to.unitId ?? ''} disabled={!editable} onChange={(e) => setTo({ unitId: e.target.value || null })}>
            <option value="">—</option>
            {units.filter((u) => u.teamId === to.teamId).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      )}
      {to.target === 'member' && (
        <label className="field">
          <span className="field-label">{t('missions.member')}</span>
          <select value={to.membershipId ?? ''} disabled={!editable} onChange={(e) => setTo({ membershipId: e.target.value || null })}>
            <option value="">—</option>
            {members.filter((m) => m.teamId === to.teamId).map((m) => <option key={m.membershipId} value={m.membershipId}>{m.callsign || m.nickname}</option>)}
          </select>
        </label>
      )}

      {draftOnly && (
        <>
          <Choice label={t('missions.launch.title')} value={when?.kind ?? 'manual'} options={kinds.map((k) => ({ value: k, text: t(`missions.launch.${k}`) }))} disabled={!editable} onChange={setKind} />
          {when?.kind === 'time' && (
            <input type="datetime-local" aria-label={t('missions.launch.time')} value={toLocal(when.at)} disabled={!editable} onChange={(e) => e.target.value && set({ when: { kind: 'time', at: new Date(e.target.value).toISOString() } })} />
          )}
          {when?.kind === 'mission' && (
            <div className="grid-form">
              <select aria-label={t('missions.launch.mission')} value={when.missionId} disabled={!editable} onChange={(e) => set({ when: { ...when, missionId: e.target.value } })}>
                {others.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
              <select aria-label={t('missions.verdict')} value={when.result} disabled={!editable} onChange={(e) => set({ when: { ...when, result: e.target.value as typeof when.result } })}>
                {(['success', 'failure', 'any'] as const).map((r) => <option key={r} value={r}>{t(`missions.launch.result.${r}`)}</option>)}
              </select>
            </div>
          )}
          {when?.kind === 'flag' && (
            <select aria-label={t('missions.launch.flag')} value={when.flagId} disabled={!editable} onChange={(e) => set({ when: { ...when, flagId: e.target.value } })}>
              {flags.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          )}
          {when?.kind === 'zone' && (
            <select aria-label={t('missions.launch.zone')} value={when.zoneId} disabled={!editable} onChange={(e) => set({ when: { ...when, zoneId: e.target.value } })}>
              {areas.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          )}
          {(when?.kind === 'flag' || when?.kind === 'zone') && (
            <Choice label={t(`missions.launch.by.${when.kind}`)} value={when.teamId} options={teamOptions} disabled={!editable} onChange={(teamId) => set({ when: { ...when, teamId } })} />
          )}
          {when && <p className="hint">{t('missions.launch.hint')}</p>}
        </>
      )}

      <div className="rule">
        <label className="rule-switch">
          <input type="checkbox" className="switch" checked={draft.durationMin !== null} disabled={!editable} onChange={(e) => set({ durationMin: e.target.checked ? 30 : null })} />
          <strong>{t('missions.duration')}</strong>
        </label>
        {draft.durationMin !== null && (
          <span><input type="number" min={1} max={1440} aria-label={t('missions.duration')} value={draft.durationMin} disabled={!editable} onChange={(e) => set({ durationMin: Math.min(1440, Math.max(1, Math.trunc(Number(e.target.value) || 1))) })} /> min</span>
        )}
      </div>
      {draft.durationMin !== null && (
        <Choice label={t('missions.timeout.title')} value={draft.failOnTimeout ? 'fail' : 'judge'} options={[{ value: 'fail', text: t('missions.timeout.fail') }, { value: 'judge', text: t('missions.timeout.judge') }]} disabled={!editable} onChange={(v) => set({ failOnTimeout: v === 'fail' })} />
      )}

      <span className="field-title">{t('missions.reward')}</span>
      <Points score={draft.rewardScore} command={draft.rewardCommand} disabled={!editable} onChange={(rewardScore, rewardCommand) => set({ rewardScore, rewardCommand })} />
    </>
  );
}

function Points({ score, command, disabled, onChange }: { score: number; command: number; disabled: boolean; onChange: (score: number, command: number) => void }) {
  const { t } = useTranslation();
  const int = (v: string) => Math.trunc(Number(v) || 0);
  return (
    <div className="mission-points">
      <label className="field">
        <span className="field-label">{t('missions.scoreDelta')}</span>
        <input type="number" step={1} value={score} disabled={disabled} onChange={(e) => onChange(int(e.target.value), command)} />
      </label>
      <label className="field">
        <span className="field-label">{t('missions.commandDelta')}</span>
        <input type="number" step={1} value={command} disabled={disabled} onChange={(e) => onChange(score, int(e.target.value))} />
      </label>
    </div>
  );
}

/** Suivi : accusés, phases, compte rendu, verdict. */
export function FollowTab({ mission: m, game, readOnly, run, api, openPhoto }: SheetProps & { mission: Mission }) {
  const { t } = useTranslation();
  const [reminded, setReminded] = useState(false);
  const acks = m.recipients.filter((r) => r.ackAt).length;
  const live = m.status === 'assigned';
  const next = currentPhase(m);
  return (
    <>
      <p className="hint">{t(stageOf(m) === 'judge' ? (m.report ? 'missions.judgeReport' : 'missions.judgeTime') : `missions.statusHint.${m.status}`)}</p>
      <div className="rule">
        <strong>{m.targetName} · {t('missions.acks', { count: acks, total: m.recipients.length })}</strong>
        {live && acks < m.recipients.length && (
          <button className="btn" disabled={readOnly || reminded} onClick={() => void run(async () => { await api.remind(m.id); setReminded(true); })}><Icon name="alarm" /> {t(reminded ? 'missions.reminded' : 'missions.remind')}</button>
        )}
      </div>
      <details className="fold">
        <summary>{t('missions.recipients', { count: m.recipients.length })}</summary>
        <ul className="rows">
          {m.recipients.map((r) => (
            <li key={r.membershipId} className="row">
              <span>{r.name}{m.leaderIds.includes(r.membershipId) && <span className="dim"> · {t('missions.leader')}</span>}</span>
              <span className={r.ackAt ? '' : 'dim'}>{r.ackAt ? t('missions.ackedAt', { time: hm(r.ackAt) }) : t('missions.notAcked')}</span>
            </li>
          ))}
        </ul>
      </details>

      {m.phases.length > 0 && (
        <div className="stack-tight">
          <span className="field-title">{t('missions.phases')}</span>
          {m.phases.map((p, i) => (
            <label key={p.id} className="mission-check">
              <input type="checkbox" checked={!!p.doneAt} disabled={readOnly || !live} onChange={(e) => { const done = e.target.checked; void run(() => api.setPhase(m.id, p.id, done)); }} />
              <span>{i + 1}. {p.text}</span>
              <span className="dim">{p.doneAt ? hm(p.doneAt) : m.progressive && p.id !== next?.id ? t('missions.hidden') : ''}</span>
            </label>
          ))}
          {live && <p className="hint">{t('missions.phasesHint')}</p>}
        </div>
      )}

      {m.report && (
        <div className="mission-block">
          <span className="field-title">{t('missions.report')} · {m.report.name}, {hm(m.report.at)}</span>
          {m.report.text && <p className="mission-desc">« {m.report.text} »</p>}
          {m.report.photoIds.length > 0 && <div className="mission-photos">{m.report.photoIds.map((id) => <MissionPhoto key={id} gameId={game.id} photoId={id} onOpen={() => openPhoto(id)} />)}</div>}
        </div>
      )}
      {live && <ResolveForm key={m.id} mission={m} readOnly={readOnly} run={run} resolve={api.resolve} />}
    </>
  );
}

function ResolveForm({ mission, readOnly, run, resolve }: { mission: Mission; readOnly: boolean; run: SheetProps['run']; resolve: MissionsState['resolve'] }) {
  const { t } = useTranslation();
  const [points, setPoints] = useState<[number, number]>([mission.rewardScore, mission.rewardCommand]);
  const done = (result: 'success' | 'failure') => {
    // La récompense prévue vaut pour une réussite ; un échec n'en donne que si l'orga l'a changée.
    const [score, command] = result === 'failure' && points[0] === mission.rewardScore && points[1] === mission.rewardCommand ? [0, 0] : points;
    if (!window.confirm(t(result === 'success' ? 'missions.confirmSuccess' : 'missions.confirmFailure', { title: mission.title, score, command }))) return;
    void run(() => resolve(mission.id, { result, scoreDelta: score, commandDelta: command }));
  };
  return (
    <div className="mission-block">
      <span className="field-title">{t('missions.verdict')}</span>
      <Points score={points[0]} command={points[1]} disabled={readOnly} onChange={(s, c) => setPoints([s, c])} />
      <p className="hint">{t('missions.verdictHint')}</p>
      <div className="row-actions">
        <button className="btn btn-primary" disabled={readOnly} onClick={() => done('success')}><Icon name="check" /> {t('missions.success')}</button>
        <button className="btn btn-danger" disabled={readOnly} onClick={() => done('failure')}>{t('missions.failure')}</button>
      </div>
    </div>
  );
}
