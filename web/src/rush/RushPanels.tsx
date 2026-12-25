import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { sectorLines, type RushRules, type RushState, type Team, type Zone, type ZoneShape } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Choice, ModePanel, moveItem, useReorder } from '../console/mode-ui';
import { Icon } from '../ui/Icon';
import { FrontZoneFields } from './FrontZoneFields';

const MAX_SECTORS = 15;

/**
 * Réglages de la Ruée (D87), console : équipe qui attaque, zone de départ,
 * secteurs dans l'ordre (choisis ou tracés), vitesse de capture, fin.
 */
export function RushEditor({
  rules,
  teams,
  zones,
  disabled,
  drawing,
  onChange,
  onDraw,
  children,
}: {
  rules: RushRules;
  teams: readonly Team[];
  zones: readonly Zone[];
  disabled: boolean;
  drawing: boolean;
  onChange: (r: RushRules) => void;
  onDraw: (shape: ZoneShape) => void;
  /** Avancement, sous les réglages de la dernière colonne. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<RushRules>) => onChange({ ...rules, ...patch });
  const order = useReorder(rules.sectors, disabled, (sectors) => set({ sectors }));
  const move = (i: number, d: -1 | 1) => set({ sectors: moveItem(rules.sectors, i, i + d) });
  const usable = zones.filter((z) => z.shape !== 'line' && z.type !== 'grid');
  const lines = sectorLines(rules.sectors);
  const free = usable.filter((z) => !rules.sectors.some((s) => s.zoneId === z.id) && z.id !== rules.baseZoneId);
  const num = (value: number | null, min: number, max: number, onSet: (v: number | null) => void, optional: boolean, label: string) => (
    <input
      key={String(value)}
      type="number"
      min={min}
      max={max}
      defaultValue={value ?? ''}
      placeholder={optional ? t('escort.none') : undefined}
      disabled={disabled}
      aria-label={label}
      style={{ width: '5rem' }}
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
        <ModePanel icon="pin" title={t('rush.sectorsShort')}>
          <Choice
            label={t('rush.attackers')}
            value={rules.attackerTeamId}
            disabled={disabled}
            options={teams.map((tm) => ({ value: tm.id, text: tm.name, color: tm.color }))}
            onChange={(attackerTeamId) => set({ attackerTeamId })}
          />
          <p className="hint">{t('rush.attackersHint')}</p>
          <label className="field" title={t('rush.baseHint')}>
            <span>{t('rush.base')}</span>
            <select value={rules.baseZoneId ?? ''} disabled={disabled} onChange={(e) => set({ baseZoneId: e.target.value || null })}>
              <option value="">{t('rush.noBase')}</option>
              {usable.filter((z) => !rules.sectors.some((s) => s.zoneId === z.id)).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
          </label>
          <span className="field-title">{t('rush.sectors')}</span>
          <p className="hint">{t(rules.sectors.length ? 'rush.linesHint' : 'rush.sectorsHint')}</p>
          <ol className="mode-steps">
            {rules.sectors.map((s, i) => {
              const z = zones.find((x) => x.id === s.zoneId);
              return (
                <li key={s.zoneId} data-joined={(i > 0 && lines[i] === lines[i - 1]) || undefined} {...order.target(i)}>
                  <span className="step-no" title={t('escort.drag')} {...order.handle(i)}>{t('rush.lineShort', { n: lines[i]! + 1 })}</span>
                  <div className="step-head">
                    <strong style={{ color: z?.style.color }}>{z?.name ?? t('escort.missingZone')}</strong>
                    <span className="step-actions">
                      <button className="btn" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={t('escort.up')}>▲</button>
                      <button className="btn" disabled={disabled || i === rules.sectors.length - 1} onClick={() => move(i, 1)} aria-label={t('escort.down')}>▼</button>
                      <button className="btn btn-danger" disabled={disabled} onClick={() => set({ sectors: rules.sectors.filter((_, j) => j !== i) })} aria-label={t('common.delete')}>✕</button>
                    </span>
                  </div>
                  {i > 0 && (
                    <label className="small">
                      <input
                        type="checkbox"
                        checked={s.withPrevious}
                        disabled={disabled}
                        onChange={(e) => set({ sectors: rules.sectors.map((x, j) => (j === i ? { ...x, withPrevious: e.target.checked } : x)) })}
                      />{' '}
                      {t('rush.withPrevious')}
                    </label>
                  )}
                </li>
              );
            })}
          </ol>
          <div className="field-row">
            <select
              value=""
              disabled={disabled || free.length === 0 || rules.sectors.length >= MAX_SECTORS}
              onChange={(e) => e.target.value && set({ sectors: [...rules.sectors, { zoneId: e.target.value, withPrevious: false }] })}
              aria-label={t('rush.addSector')}
            >
              <option value="">{t('rush.addSector')}</option>
              {free.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
            </select>
            <span className="dim">{t('escort.orDraw')}</span>
            {(['polygon', 'rectangle', 'circle'] as const).map((shape) => (
              <button key={shape} className="btn" disabled={disabled || drawing || rules.sectors.length >= MAX_SECTORS} onClick={() => onDraw(shape)}>
                {t(`zones.shape.${shape}`)}
              </button>
            ))}
          </div>
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="gear" title={t('rush.captureTitle')}>
          <label className="rule">
            {t('rush.captureSec')} <span>{num(rules.captureSec, 5, 1800, (v) => set({ captureSec: v ?? 60 }), false, t('rush.captureSec'))} s</span>
          </label>
          <label className="rule">
            {t('rush.maxMultiplier')} <span>× {num(rules.maxMultiplier, 1, 10, (v) => set({ maxMultiplier: v ?? 3 }), false, t('rush.maxMultiplier'))}</span>
          </label>
          <div className="rush-speed">
            {Array.from({ length: rules.maxMultiplier }, (_, i) => (
              <div key={i}>
                <strong>+{i + 1}</strong>
                <progress max={rules.captureSec} value={rules.captureSec / (i + 1)} aria-label={t('rush.speed', { n: i + 1 })} />
                <span className="data dim">{Math.round(rules.captureSec / (i + 1))} s</span>
              </div>
            ))}
          </div>
          <p className="hint">{t('rush.captureHint')}</p>
          <label className="rule-switch">
            <input type="checkbox" className="switch" checked={rules.defendersDrain} disabled={disabled} onChange={(e) => set({ defendersDrain: e.target.checked })} /> {t('rush.defendersDrain')}
          </label>
        </ModePanel>
      </div>
      <div className="stack">
        <ModePanel icon="ranks" title={t('front.title')}>
          <FrontZoneFields value={rules} zones={zones} disabled={disabled} onChange={set} />
        </ModePanel>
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
          <p className="hint">{t('rush.endHint')}</p>
        </ModePanel>
        {children}
      </div>
    </div>
  );
}

/** Avancement de la Ruée (console : onglet « Modes de jeu » et vue live), effectifs compris. */
export function RushStatus({
  state,
  zones,
  teams,
  readOnly,
  onReset,
  onAssign,
}: {
  state: RushState | null;
  zones: readonly Zone[];
  teams: readonly { id: string; name: string }[];
  readOnly: boolean;
  onReset: () => void;
  /** Arbitrage : donner le secteur aux attaquants ou le rendre à la défense. */
  onAssign: (zoneId: string, side: 'attackers' | 'defenders') => void;
}) {
  const { t } = useTranslation();
  if (!state) return null;
  if (!state.enabled) return <p className="hint">{t('rush.notReady')}</p>;
  const zoneName = (id: string) => zones.find((z) => z.id === id)?.name ?? '?';
  const attackName = teams.find((x) => x.id === state.attackerTeamId)?.name ?? t('rush.attackSide');
  const defense = teams.filter((x) => x.id !== state.attackerTeamId);
  const defenseName = defense.length === 1 ? defense[0]!.name : t('rush.defenseSide');
  return (
    <div className="stack">
      <ol className="rows mode-progress">
        {state.sectors.map((s, i) => {
          const here = state.active.includes(s.zoneId);
          const first = i === 0 || state.sectors[i - 1]!.line !== s.line;
          return (
            <li key={s.zoneId}>
              {first && state.lines > 1 && (
                <div className="dim small" style={{ marginTop: i ? 6 : 0 }}>
                  {t('rush.lineN', { n: s.line + 1, total: state.lines })}
                  {state.line === s.line && ` · ${t('rush.lineActive')}`}
                </div>
              )}
              <div className="field-row">
                <span>{s.capturedAt ? '✓' : `${i + 1}.`}</span> <strong>{zoneName(s.zoneId)}</strong>
                {s.capturedAt && <span className="dim small">{t('rush.takenAt', { t: new Date(s.capturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</span>}
                {here && s.counts && (
                  <span className="data small">
                    {t('rush.counts', { a: s.counts.attackers, d: s.counts.defenders })}
                    {s.contested && ` · ${t('rush.contested')}`}
                  </span>
                )}
              </div>
              {here && <progress max={1} value={s.progress} style={{ width: '100%' }} />}
              {!readOnly && !state.victory && (
                <div className="row-actions">
                  {s.capturedAt ? (
                    <button className="btn" onClick={() => confirm(t('rush.returnConfirm', { zone: zoneName(s.zoneId), team: defenseName })) && onAssign(s.zoneId, 'defenders')}>
                      {t('rush.returnTo', { team: defenseName })}
                    </button>
                  ) : (
                    <button className="btn" onClick={() => confirm(t('rush.giveConfirm', { zone: zoneName(s.zoneId), team: attackName })) && onAssign(s.zoneId, 'attackers')}>
                      {t('rush.giveTo', { team: attackName })}
                    </button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <p className="hint" style={{ margin: 0 }}>
        {t('flags.score.played', { t: mmss(state.playedMs) })}
        {state.timeLimitMin !== null && ` / ${mmss(state.timeLimitMin * 60_000)}`}
      </p>
      {state.victory && (
        <p role="status">
          <strong>{rushVictoryText(t, state, null, teams)}</strong>
        </p>
      )}
      {!readOnly && (
        <button className="btn btn-danger" onClick={() => confirm(t('rush.resetConfirm')) && onReset()}>
          {t('rush.reset')}
        </button>
      )}
    </div>
  );
}

/** Ruée sur la carte du joueur (D87) : secteur à prendre ou à tenir, barre, contestation. */
export function RushChip({ state, zones, teamId }: { state: RushState; zones: readonly Zone[]; teamId: string | null }) {
  const { t } = useTranslation();
  const attacker = teamId !== null && teamId === state.attackerTeamId;
  const active = state.sectors.filter((s) => state.active.includes(s.zoneId));
  const names = active.map((s) => `« ${zones.find((z) => z.id === s.zoneId)?.name ?? '?'} »`).join(', ');
  return (
    <span
      className={`perk-chip score-chip rush-chip${state.victory ? ' score-final' : ''}`}
      role="status"
      title={`${t('rush.title')} · ${t(attacker ? 'rush.take' : 'rush.hold', { zones: names, n: (state.line ?? 0) + 1, total: state.lines })}`}
    >
      <Icon name="flag" /> <strong className="chip-title">{t('rush.title')}</strong>{' '}
      {state.victory ? (
        <span className="data">{rushVictoryText(t, state, teamId, [])}</span>
      ) : (
        <>
          <span className="data chip-detail">{t(attacker ? 'rush.take' : 'rush.hold', { zones: names, n: (state.line ?? 0) + 1, total: state.lines })}</span>
          {active.map((s) => {
            const pct = Math.round(s.progress * 100);
            return (
              <span key={s.zoneId} className="field-row" style={{ gap: 4 }}>
                {active.length > 1 && <span className="dim chip-detail">{zones.find((z) => z.id === s.zoneId)?.name ?? '?'}</span>}
                <span className="rush-bar" aria-label={`${pct} %`}>
                  <span style={{ width: `${pct}%` }} />
                </span>
                <span className="data">{pct} %</span>
                {s.contested && <span className="dim chip-detail">{t('rush.contested')}</span>}
              </span>
            );
          })}
        </>
      )}
    </span>
  );
}

export function rushVictoryText(t: TFunction, state: Pick<RushState, 'victory' | 'attackerTeamId'>, viewerTeamId: string | null, teams: readonly { id: string; name: string }[]): string | null {
  const v = state.victory;
  if (!v) return null;
  const why = t(`rush.reasons.${v.reason}`);
  if (viewerTeamId) {
    const won = (v.side === 'attackers') === (viewerTeamId === state.attackerTeamId);
    return `${t(won ? 'flags.score.won' : 'flags.score.lost')} · ${why}`;
  }
  const side = t(v.side === 'attackers' ? 'escort.attackers' : 'escort.defenders');
  const team = teams.find((tm) => tm.id === v.teamId)?.name;
  return `${t('flags.score.winner', { team: team ? `${team} (${side})` : side })} · ${why}`;
}
