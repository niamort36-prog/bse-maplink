import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { EscortRules, EscortStep, Member, Team, Zone, ZoneShape } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Choice, ModePanel, moveItem, useReorder } from '../console/mode-ui';
import { stepProgress, type LiveEscort } from './useEscort';

/**
 * Réglages de l'escorte (D77), console : l'escorté, les zones d'étape (tracées
 * avec l'outil de zones ou choisies parmi celles de la partie), l'ordre, le
 * temps à tenir dans chaque zone, les alertes aux adversaires et la fin.
 */
export function EscortEditor({
  rules,
  members,
  teams,
  zones,
  disabled,
  drawing,
  onChange,
  onDraw,
  children,
}: {
  rules: EscortRules;
  members: readonly Member[];
  teams: readonly Team[];
  zones: readonly Zone[];
  disabled: boolean;
  drawing: boolean;
  onChange: (r: EscortRules) => void;
  /** Tracer une nouvelle zone sur la carte ; elle s'ajoute en étape. */
  onDraw: (shape: ZoneShape) => void;
  /** Avancement, sous les réglages de la dernière colonne. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<EscortRules>) => onChange({ ...rules, ...patch });
  const setStep = (i: number, patch: Partial<EscortStep>) => set({ steps: rules.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)) });
  const order = useReorder(rules.steps, disabled, (steps) => set({ steps }));
  const move = (i: number, d: -1 | 1) => set({ steps: moveItem(rules.steps, i, i + d) });
  const usable = zones.filter((z) => z.shape !== 'line' && z.type !== 'grid');
  const free = usable.filter((z) => !rules.steps.some((s) => s.zoneId === z.id));
  const teamName = (id: string | null) => teams.find((tm) => tm.id === id)?.name ?? '—';
  const vip = members.find((m) => m.membershipId === rules.vipMembershipId);
  const num = (value: number | null, min: number, max: number, onSet: (v: number | null) => void, optional: boolean, label: string, width = '5rem') => (
    <input
      key={String(value)}
      type="number"
      min={min}
      max={max}
      defaultValue={value ?? ''}
      placeholder={optional ? t('escort.none') : undefined}
      disabled={disabled}
      aria-label={label}
      style={{ width }}
      onBlur={(e) => {
        const raw = e.target.value.trim();
        const v = raw === '' && optional ? null : Math.min(max, Math.max(min, Math.round(Number(raw) || 0)));
        if (v !== value) onSet(v);
        else e.target.value = v === null ? '' : String(v);
      }}
    />
  );

  return (
    <div className="mode-cols">
      <div className="stack">
        <ModePanel icon="pin" title={t('escort.route')}>
          <label className="field">
            <span>{t('escort.vip')}</span>
            <select value={rules.vipMembershipId ?? ''} disabled={disabled} onChange={(e) => set({ vipMembershipId: e.target.value || null })}>
              <option value="">{t('escort.noVip')}</option>
              {members
                .filter((m) => m.teamId)
                .map((m) => (
                  <option key={m.membershipId} value={m.membershipId}>
                    {m.callsign || m.nickname} · {teamName(m.teamId)}
                  </option>
                ))}
            </select>
          </label>
          {vip && <p className="hint">{t('escort.vipHint', { team: teamName(vip.teamId) })}</p>}
          <p className="hint">{t(rules.steps.length ? 'escort.stepsHint' : 'escort.noSteps')}</p>
          <ol className="mode-steps">
            {rules.steps.map((s, i) => {
              const z = zones.find((x) => x.id === s.zoneId);
              const final = i === rules.steps.length - 1;
              return (
                <li key={s.zoneId} {...order.target(i)}>
                  <span className="step-no" title={t('escort.drag')} {...order.handle(i)}>{i + 1}</span>
                  <div className="step-head">
                    <strong style={{ color: z?.style.color }}>{z?.name ?? t('escort.missingZone')}</strong>
                    {final && <span className="badge">{t('escort.final')}</span>}
                    <span className="step-actions">
                      <button className="btn" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={t('escort.up')}>▲</button>
                      <button className="btn" disabled={disabled || final} onClick={() => move(i, 1)} aria-label={t('escort.down')}>▼</button>
                      <button className="btn btn-danger" disabled={disabled} onClick={() => set({ steps: rules.steps.filter((_, j) => j !== i) })} aria-label={t('common.delete')}>✕</button>
                    </span>
                  </div>
                  <div className="field-row">
                    <label>
                      {t('escort.hold')} {num(s.holdSec, 0, 3600, (v) => setStep(i, { holdSec: v ?? 0 }), false, t('escort.hold'))} s
                    </label>
                    <label title={t('escort.alertHint')}>
                      <input type="checkbox" checked={s.alertEnemies} disabled={disabled} onChange={(e) => setStep(i, { alertEnemies: e.target.checked })} /> {t('escort.alert')}
                    </label>
                    {s.holdSec > 0 && !final && (
                      <label title={t('escort.alertDoneHint')}>
                        <input type="checkbox" checked={s.alertDone} disabled={disabled} onChange={(e) => setStep(i, { alertDone: e.target.checked })} /> {t('escort.alertDone')}
                      </label>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          <div className="field-row">
            <select
              value=""
              disabled={disabled || free.length === 0 || rules.steps.length >= 10}
              onChange={(e) => e.target.value && set({ steps: [...rules.steps, { zoneId: e.target.value, holdSec: 0, alertEnemies: true, alertDone: false }] })}
              aria-label={t('escort.addZone')}
            >
              <option value="">{t('escort.addZone')}</option>
              {free.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
            <span className="dim">{t('escort.orDraw')}</span>
            {(['polygon', 'rectangle', 'circle'] as const).map((shape) => (
              <button key={shape} className="btn" disabled={disabled || drawing || rules.steps.length >= 10} onClick={() => onDraw(shape)}>
                {t(`zones.shape.${shape}`)}
              </button>
            ))}
          </div>
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="gear" title={t('escort.rulesTitle')}>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.ordered} disabled={disabled} onChange={(e) => set({ ordered: e.target.checked })} /> {t('escort.ordered')}
          </label>
          <p className="hint">{t(rules.ordered ? 'escort.orderedHint' : 'escort.freeHint')}</p>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.pauseWhenHit} disabled={disabled} onChange={(e) => set({ pauseWhenHit: e.target.checked })} /> {t('escort.pauseWhenHit')}
          </label>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.vipOutLoses} disabled={disabled} onChange={(e) => set({ vipOutLoses: e.target.checked })} /> {t('escort.vipOutLoses')}
          </label>
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="flag" title={t('flags.modesVictory')}>
          <label className="rule">
            {t('escort.timeLimit')} <span>{num(rules.timeLimitMin, 1, 1440, (v) => set({ timeLimitMin: v }), true, t('escort.timeLimit'))}</span>
          </label>
          <Choice
            label={t('escort.onVictory')}
            value={rules.onVictory}
            disabled={disabled}
            options={[{ value: 'notify', text: t('br.victoryNotify') }, { value: 'end', text: t('br.victoryEnd') }]}
            onChange={(onVictory) => set({ onVictory })}
          />
          <p className="hint">{t('escort.endHint')}</p>
        </ModePanel>
        {children}
      </div>
    </div>
  );
}

/** Avancement de l'escorte (console : onglet « Modes de jeu » et vue live). */
export function EscortStatus({
  state,
  zones,
  teams,
  running,
  now,
  readOnly,
  onReset,
}: {
  state: LiveEscort | null;
  zones: readonly Zone[];
  teams: readonly { id: string; name: string }[];
  running: boolean;
  now: number;
  readOnly: boolean;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  if (!state) return null;
  if (!state.enabled) return <p className="hint">{t('escort.notReady')}</p>;
  const zoneName = (id: string) => zones.find((z) => z.id === id)?.name ?? '?';
  const played = state.playedMs + (running && state.localAt > 0 && !state.victory ? Math.max(0, now - state.localAt) : 0);
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        {state.vip ? t('escort.vipIs', { name: state.vip.name, team: teams.find((tm) => tm.id === state.attackerTeamId)?.name ?? '—' }) : null}
      </p>
      <ol className="rows mode-progress">
        {state.steps.map((s, i) => {
          const p = stepProgress(state, s.zoneId, running, now);
          const here = state.current === s.zoneId;
          return (
            <li key={s.zoneId}>
              <div className="field-row">
                <span>{s.done ? '✓' : `${i + 1}.`}</span> <strong>{zoneName(s.zoneId)}</strong>
                {i === state.steps.length - 1 && <span className="badge">{t('escort.final')}</span>}
                {s.holdMs > 0 && <span className="data dim">{mmss(p)} / {mmss(s.holdMs)}</span>}
                {here && !s.done && <span className="dim">{state.paused ? `⏸ ${t(`escort.paused.${state.paused}`)}` : `▶ ${t('escort.counting')}`}</span>}
              </div>
              {s.holdMs > 0 && <progress max={s.holdMs} value={s.done ? s.holdMs : p} style={{ width: '100%' }} />}
            </li>
          );
        })}
      </ol>
      {!state.current && state.paused && !state.victory && <p className="hint">⏸ {t(`escort.paused.${state.paused}`)}</p>}
      <p className="hint" style={{ margin: 0 }}>
        {t('flags.score.played', { t: mmss(played) })}
        {state.timeLimitMin !== null && ` / ${mmss(state.timeLimitMin * 60_000)}`}
      </p>
      {state.victory && (
        <p role="status">
          <strong>{escortVictoryText(t, state, null, teams)}</strong>
        </p>
      )}
      {!readOnly && (
        <button className="btn btn-danger" onClick={() => confirm(t('escort.resetConfirm')) && onReset()}>
          {t('escort.reset')}
        </button>
      )}
    </div>
  );
}

/** Texte de la victoire, du point de vue de l'équipe qui regarde (ou neutre pour l'orga). */
export function escortVictoryText(
  t: TFunction,
  state: Pick<LiveEscort, 'victory' | 'attackerTeamId'>,
  viewerTeamId: string | null,
  teams: readonly { id: string; name: string }[],
): string | null {
  const v = state.victory;
  if (!v) return null;
  const why = t(`escort.reasons.${v.reason}`);
  if (viewerTeamId) {
    const attacker = viewerTeamId === state.attackerTeamId;
    const won = (v.side === 'attackers') === attacker;
    return `${t(won ? 'flags.score.won' : 'flags.score.lost')} · ${why}`;
  }
  const side = t(v.side === 'attackers' ? 'escort.attackers' : 'escort.defenders');
  const team = teams.find((tm) => tm.id === v.teamId)?.name;
  return `${t('flags.score.winner', { team: team ? `${team} (${side})` : side })} · ${why}`;
}
