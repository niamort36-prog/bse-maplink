import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { brPlayedNow, brZoneAt, type BrRules, type BrState, type BrWarning, type Zone } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Choice, ModePanel } from '../console/mode-ui';
import { Icon } from '../ui/Icon';
import { beep } from '../platform/sound';
import { notify, vibrate } from '../platform/notify';

/** Champ numérique validé à la sortie (bornes, pas). */
function Num({ value, min, max, step = 1, disabled, label, onSet }: { value: number; min: number; max: number; step?: number; disabled: boolean; label: string; onSet: (v: number) => void }) {
  return (
    <input
      key={String(value)}
      type="number"
      min={min}
      max={max}
      step={step}
      defaultValue={value}
      disabled={disabled}
      aria-label={label}
      style={{ width: '5.5rem' }}
      onBlur={(e) => {
        const raw = Number(e.target.value.replace(',', '.'));
        const v = Math.min(max, Math.max(min, Number.isFinite(raw) ? Math.round(raw / step) * step : value));
        if (v !== value) onSet(v);
        else e.target.value = String(v);
      }}
    />
  );
}

/**
 * Réglages du Battle Royale (D99), console : solo ou équipes, cercle ou
 * quadrillage et leur rythme, tolérance hors zone, fin.
 */
export function BrEditor({
  rules,
  zones,
  disabled,
  placingCenter,
  onChange,
  onPlaceCenter,
  onDrawGrid,
  children,
}: {
  rules: BrRules;
  zones: readonly Zone[];
  disabled: boolean;
  placingCenter: boolean;
  onChange: (r: BrRules) => void;
  onPlaceCenter: () => void;
  onDrawGrid: (size: number) => void;
  /** Avancement, sous les réglages de la dernière colonne. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<BrRules>) => onChange({ ...rules, ...patch });
  const grids = zones.filter((z) => z.type === 'grid');
  const [gridSize, setGridSize] = useState(100);
  const row = (label: string, input: ReactNode, unit?: string) => (
    <label className="rule">
      {label} <span>{input} {unit}</span>
    </label>
  );
  // Déroulé du cercle : attente, resserrement, pause, resserrement… (minutes de jeu)
  const plan = Array.from({ length: rules.phases }, (_, i) => [{ min: i ? rules.holdMin : rules.startDelayMin, moving: false }, { min: rules.shrinkMin, moving: true }]).flat().filter((s) => s.min > 0);
  return (
    <div className="mode-cols">
      <div className="stack">
        <ModePanel icon="ring" title={t('br.zone')}>
          <Choice
            label={t('br.shape')}
            value={rules.shape}
            disabled={disabled}
            options={(['circle', 'grid'] as const).map((s) => ({ value: s, text: t(`br.shapes.${s}`) }))}
            onChange={(shape) => set({ shape })}
          />
          {rules.shape === 'circle' && (
            <div>
              <span className="field-title">{t('br.plan', { n: Math.round(plan.reduce((a, s) => a + s.min, 0) * 10) / 10 })}</span>
              <div className="br-plan" aria-hidden="true">
                {plan.map((s, i) => <span key={i} style={{ flexGrow: s.min }} data-moving={s.moving || undefined}>{s.min}</span>)}
              </div>
              <p className="hint">{t('br.planHint')}</p>
            </div>
          )}
          {row(t('br.startDelay'), <Num value={rules.startDelayMin} min={0} max={240} step={0.5} disabled={disabled} label={t('br.startDelay')} onSet={(v) => set({ startDelayMin: v })} />, 'min')}
          {rules.shape === 'circle' ? (
            <>
              {row(t('br.phases'), <Num value={rules.phases} min={1} max={10} disabled={disabled} label={t('br.phases')} onSet={(v) => set({ phases: v })} />)}
              {row(t('br.shrink'), <Num value={rules.shrinkMin} min={0.5} max={120} step={0.5} disabled={disabled} label={t('br.shrink')} onSet={(v) => set({ shrinkMin: v })} />, 'min')}
              {row(t('br.hold'), <Num value={rules.holdMin} min={0} max={120} step={0.5} disabled={disabled} label={t('br.hold')} onSet={(v) => set({ holdMin: v })} />, 'min')}
              {row(t('br.startRadius'), <Num value={rules.startRadiusM} min={20} max={20000} disabled={disabled} label={t('br.startRadius')} onSet={(v) => set({ startRadiusM: v, endRadiusM: Math.min(rules.endRadiusM, v) })} />, 'm')}
              {row(t('br.endRadius'), <Num value={rules.endRadiusM} min={0} max={Math.min(10000, rules.startRadiusM)} disabled={disabled} label={t('br.endRadius')} onSet={(v) => set({ endRadiusM: v })} />, 'm')}
              <div className="field-row">
                <span>{t('br.center')}</span>{' '}
                <span className="dim small">{rules.center ? `${rules.center[1].toFixed(5)}, ${rules.center[0].toFixed(5)}` : t('br.centerDefault')}</span>
                <button className="btn" disabled={disabled} aria-pressed={placingCenter} onClick={onPlaceCenter}>
                  <Icon name="pin" /> {t('br.placeCenter')}
                </button>
                {rules.center && (
                  <button className="btn" disabled={disabled} onClick={() => set({ center: null })}>
                    {t('br.centerReset')}
                  </button>
                )}
              </div>
              <label className="rule-switch">
                <input type="checkbox" className="switch" checked={rules.drift} disabled={disabled} onChange={(e) => set({ drift: e.target.checked })} /> {t('br.drift')}
              </label>
            </>
          ) : (
            <>
              <label className="rule">
                {t('br.grid')}{' '}
                <select value={rules.gridZoneId ?? ''} disabled={disabled} onChange={(e) => set({ gridZoneId: e.target.value || null })}>
                  <option value="">{t('br.noGrid')}</option>
                  {grids.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
                </select>
              </label>
              <div className="field-row">
                {t('br.cellSize')} <Num value={gridSize} min={10} max={5000} disabled={disabled} label={t('br.cellSize')} onSet={setGridSize} /> <span className="dim">m</span>
                <button className="btn" disabled={disabled} onClick={() => onDrawGrid(gridSize)}>
                  {t('br.drawGrid')}
                </button>
              </div>
              <p className="hint">{t('br.gridHint')}</p>
              {row(t('br.lockEvery'), <Num value={rules.lockEveryMin} min={0.5} max={120} step={0.5} disabled={disabled} label={t('br.lockEvery')} onSet={(v) => set({ lockEveryMin: v })} />, 'min')}
              {row(t('br.cellsPerLock'), <Num value={rules.cellsPerLock} min={1} max={50} disabled={disabled} label={t('br.cellsPerLock')} onSet={(v) => set({ cellsPerLock: v })} />)}
              {row(t('br.keepCells'), <Num value={rules.keepCells} min={1} max={50} disabled={disabled} label={t('br.keepCells')} onSet={(v) => set({ keepCells: v })} />)}
              <Choice
                label={t('br.lockOrder')}
                value={rules.lockOrder}
                disabled={disabled}
                options={(['edges', 'random'] as const).map((o) => ({ value: o, text: t(`br.orders.${o}`) }))}
                onChange={(lockOrder) => set({ lockOrder })}
              />
            </>
          )}
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="alarm" title={t('br.outsideTitle')}>
          {row(t('br.grace'), <Num value={rules.graceSec} min={0} max={900} disabled={disabled} label={t('br.grace')} onSet={(v) => set({ graceSec: v })} />, 's')}
          <p className="hint">{t('br.graceHint')}</p>
          {row(t('br.warn'), <Num value={rules.warnSec} min={0} max={900} disabled={disabled} label={t('br.warn')} onSet={(v) => set({ warnSec: v })} />, 's')}
        </ModePanel>
        <ModePanel icon="eye" title={t('br.playersSee')}>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.showAlive} disabled={disabled} onChange={(e) => set({ showAlive: e.target.checked })} /> {t('br.showAlive')}
          </label>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.announceEliminations} disabled={disabled} onChange={(e) => set({ announceEliminations: e.target.checked })} /> {t('br.announce')}
          </label>
          <p className="hint">{t('br.playersSeeHint')}</p>
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="group" title={t('br.playersVictory')}>
          <Choice
            label={t('br.who')}
            value={rules.solo ? 'solo' : 'teams'}
            disabled={disabled}
            options={[{ value: 'teams', text: t('br.byTeams') }, { value: 'solo', text: t('br.solo') }]}
            onChange={(v) => set({ solo: v === 'solo' })}
          />
          <p className="hint">{t(rules.solo ? 'br.soloHint' : 'br.teamsHint')}</p>
          <Choice
            label={t('br.onVictory')}
            value={rules.onVictory}
            disabled={disabled}
            options={[{ value: 'notify', text: t('br.victoryNotify') }, { value: 'end', text: t('br.victoryEnd') }]}
            onChange={(onVictory) => set({ onVictory })}
          />
        </ModePanel>
        {children}
      </div>
    </div>
  );
}

/** Prochain changement de zone, lisible : « Resserrement dans 1:20 », « Verrouillage dans 0:40 »… */
function nextText(t: TFunction, s: BrState, now: number): string | null {
  if (s.seed === null) return t('br.notStarted');
  const played = brPlayedNow(s, now);
  const z = brZoneAt(s, played);
  if (!z) return null;
  const left = z.at.nextChangeMs === null ? null : mmss(Math.max(0, z.at.nextChangeMs - played));
  if (z.kind === 'circle') {
    if (z.at.shrinking) return t('br.shrinking', { t: left });
    return left ? t('br.nextShrink', { t: left }) : t('br.finalZone');
  }
  return left ? t('br.nextLock', { t: left, cells: z.at.next.join(', ') }) : t('br.finalZone');
}

/** Horloge locale qui avance chaque seconde (comptes à rebours). */
function useNow(on: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [on]);
  return now;
}

export function brVictoryText(t: TFunction, s: Pick<BrState, 'victory' | 'rules'>, me: { membershipId: string | null; teamId: string | null } | null): string | null {
  const v = s.victory;
  if (!v) return null;
  if (v.reason === 'none') return t('br.reasons.none');
  if (v.reason === 'ended') return t('br.reasons.ended');
  if (me) {
    const won = s.rules.solo ? v.membershipId === me.membershipId : v.teamId !== null && v.teamId === me.teamId;
    return won ? t('br.youWon') : t('br.winner', { name: v.name ?? '?' });
  }
  return t('br.winner', { name: v.name ?? '?' });
}

/** Suivi en direct pour l'orga : camps en jeu, zone, participants (hors zone, éliminés), arbitrage. */
export function BrStatus({
  state,
  names,
  teams,
  readOnly,
  onEliminate,
  onRevive,
  onReset,
}: {
  state: BrState | null;
  names: ReadonlyMap<string, string>;
  teams: readonly { id: string; name: string }[];
  readOnly: boolean;
  onEliminate: (membershipId: string) => void;
  onRevive: (membershipId: string) => void;
  onReset: () => void;
}) {
  const { t } = useTranslation();
  const now = useNow(!!state?.running);
  if (!state) return <p className="dim">{t('common.loading')}</p>;
  const team = (id: string | null) => teams.find((x) => x.id === id)?.name ?? '';
  const members = [...(state.members ?? [])].sort((a, b) => Number(!!a.eliminatedAt) - Number(!!b.eliminatedAt) || (a.outsideLeftSec ?? 1e9) - (b.outsideLeftSec ?? 1e9));
  return (
    <div className="stack">
      <p className="data" style={{ margin: 0 }}>
        {t(state.rules.solo ? 'br.aliveSolo' : 'br.aliveTeams', { n: state.aliveSides, total: state.sides })} · {t('br.alivePlayers', { n: state.alivePlayers })}
      </p>
      {!state.victory && <p className="hint" style={{ margin: 0 }}>{nextText(t, state, now)}</p>}
      <p className="hint" style={{ margin: 0 }}>{t('flags.score.played', { t: mmss(brPlayedNow(state, now)) })}</p>
      {state.victory && (
        <p role="status">
          <strong>{brVictoryText(t, state, null)}</strong>
        </p>
      )}
      <ul className="rows">
        {members.map((m) => (
          <li key={m.membershipId} className="row">
            <span>
              <strong style={m.eliminatedAt ? { textDecoration: 'line-through', opacity: 0.6 } : undefined}>{names.get(m.membershipId) ?? '?'}</strong>{' '}
              {!state.rules.solo && <span className="dim small">{team(m.teamId)}</span>}{' '}
              {m.eliminatedAt ? (
                <span className="dim small">{t('br.eliminatedAt', { reason: t(`br.elim.${m.reason ?? 'orga'}`), t: new Date(m.eliminatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</span>
              ) : m.outsideLeftSec !== null ? (
                <span className="data small" style={{ color: 'var(--danger, #E5484D)' }}>{t('br.outsideLeft', { s: Math.ceil(m.outsideLeftSec) })}</span>
              ) : null}
            </span>
            {!readOnly && !state.victory && state.seed !== null && (
              m.eliminatedAt ? (
                <button className="btn" onClick={() => onRevive(m.membershipId)}>{t('br.revive')}</button>
              ) : (
                <button className="btn" onClick={() => confirm(t('br.eliminateConfirm', { name: names.get(m.membershipId) ?? '?' })) && onEliminate(m.membershipId)}>{t('br.eliminate')}</button>
              )
            )}
          </li>
        ))}
      </ul>
      {!readOnly && state.seed !== null && (
        <button className="btn btn-danger" onClick={() => confirm(t('br.resetConfirm')) && onReset()}>
          {t('br.reset')}
        </button>
      )}
    </div>
  );
}

/** Battle Royale sur la carte du joueur : en jeu, prochain changement de zone, résultat. */
export function BrChip({ state, me }: { state: BrState; me: { membershipId: string | null; teamId: string | null } }) {
  const { t } = useTranslation();
  const now = useNow(state.running);
  return (
    <span className={`perk-chip score-chip${state.victory ? ' score-final' : ''}`} role="status">
      <Icon name="ring" /> <strong className="chip-title">{t('br.title')}</strong>{' '}
      {state.victory ? (
        <span className="data">{brVictoryText(t, state, me)}</span>
      ) : (
        <>
          {state.aliveSides !== null && <span className="data">{t(state.rules.solo ? 'br.aliveSoloShort' : 'br.aliveTeamsShort', { n: state.aliveSides })}</span>}
          <span className="dim chip-detail">{nextText(t, state, now)}</span>
        </>
      )}
    </span>
  );
}

/**
 * Avertissement hors zone (D99) : bandeau rouge, compte à rebours jusqu'à
 * l'élimination, un bip et une vibration chaque seconde (deux bips aigus dans
 * les 5 dernières), et une notification système si l'écran est éteint.
 */
export function BrWarningBanner({ warning }: { warning: BrWarning | null }) {
  const { t } = useTranslation();
  // Redessiné chaque seconde ; l'heure lue au rendu (l'horloge du crochet peut dater d'avant l'avertissement).
  useNow(!!warning);
  const notified = useRef(false);
  const left = warning?.eliminateAt ? Math.max(0, Math.ceil((Date.parse(warning.eliminateAt) - Date.now()) / 1000)) : null;
  useEffect(() => {
    if (!warning) {
      notified.current = false;
      return;
    }
    if (!notified.current) {
      notified.current = true;
      void notify(t('br.outsideTitleShort'), t('br.outsideBody', { s: warning.graceSec }), 'br-outside');
    }
  }, [warning, t]);
  useEffect(() => {
    if (left === null) return;
    const urgent = left <= 5;
    beep(urgent);
    vibrate(urgent ? [150, 80, 150] : 200);
  }, [left]);
  if (!warning) return null;
  return (
    <div className="br-warning" role="alert">
      <Icon name="alarm" /> <strong>{t('br.outsideTitleShort')}</strong>
      <span>{t('br.outsideCountdown', { s: left ?? 0 })}</span>
    </div>
  );
}
