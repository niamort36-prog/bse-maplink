import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import type { RushRules, RushState, Team, Zone, ZoneShape } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Icon } from '../ui/Icon';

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
}: {
  rules: RushRules;
  teams: readonly Team[];
  zones: readonly Zone[];
  disabled: boolean;
  drawing: boolean;
  onChange: (r: RushRules) => void;
  onDraw: (shape: ZoneShape) => void;
}) {
  const { t } = useTranslation();
  const set = (patch: Partial<RushRules>) => onChange({ ...rules, ...patch });
  const move = (i: number, d: -1 | 1) => {
    const next = [...rules.sectors];
    [next[i], next[i + d]] = [next[i + d]!, next[i]!];
    set({ sectors: next });
  };
  const usable = zones.filter((z) => z.shape !== 'line' && z.type !== 'grid');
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
    <div className="stack">
      <label className="field-row">
        {t('rush.attackers')}{' '}
        <select value={rules.attackerTeamId ?? ''} disabled={disabled} onChange={(e) => set({ attackerTeamId: e.target.value || null })}>
          <option value="">{t('rush.noAttacker')}</option>
          {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
        </select>
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('rush.attackersHint')}</p>
      <label className="field-row">
        {t('rush.base')}{' '}
        <select value={rules.baseZoneId ?? ''} disabled={disabled} onChange={(e) => set({ baseZoneId: e.target.value || null })}>
          <option value="">{t('rush.noBase')}</option>
          {usable.filter((z) => !rules.sectors.some((s) => s.zoneId === z.id)).map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
        </select>
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('rush.baseHint')}</p>

      <h4 style={{ margin: 0 }}>{t('rush.sectors')}</h4>
      <p className="hint" style={{ margin: 0 }}>{t('rush.sectorsHint')}</p>
      {rules.sectors.length === 0 && <p className="hint">{t('rush.noSectors')}</p>}
      <ol className="rows escort-steps">
        {rules.sectors.map((s, i) => {
          const z = zones.find((x) => x.id === s.zoneId);
          return (
            <li key={s.zoneId} className="field-row">
              <strong style={{ color: z?.style.color }}>{z?.name ?? t('escort.missingZone')}</strong>
              <button className="btn" disabled={disabled || i === 0} onClick={() => move(i, -1)} aria-label={t('escort.up')}>▲</button>
              <button className="btn" disabled={disabled || i === rules.sectors.length - 1} onClick={() => move(i, 1)} aria-label={t('escort.down')}>▼</button>
              <button className="btn btn-danger" disabled={disabled} onClick={() => set({ sectors: rules.sectors.filter((_, j) => j !== i) })} aria-label={t('common.delete')}>✕</button>
            </li>
          );
        })}
      </ol>
      <div className="field-row">
        <select
          value=""
          disabled={disabled || free.length === 0 || rules.sectors.length >= MAX_SECTORS}
          onChange={(e) => e.target.value && set({ sectors: [...rules.sectors, { zoneId: e.target.value }] })}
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

      <h4 style={{ margin: 0 }}>{t('rush.captureTitle')}</h4>
      <label className="field-row">
        {t('rush.captureSec')} {num(rules.captureSec, 5, 1800, (v) => set({ captureSec: v ?? 60 }), false, t('rush.captureSec'))} s
      </label>
      <label className="field-row">
        {t('rush.maxMultiplier')} × {num(rules.maxMultiplier, 1, 10, (v) => set({ maxMultiplier: v ?? 3 }), false, t('rush.maxMultiplier'))}
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('rush.captureHint', { s: rules.captureSec, x: rules.maxMultiplier })}</p>
      <label className="field-row">
        <input type="checkbox" checked={rules.defendersDrain} disabled={disabled} onChange={(e) => set({ defendersDrain: e.target.checked })} /> {t('rush.defendersDrain')}
      </label>
      <label className="field-row">
        {t('escort.timeLimit')} {num(rules.timeLimitMin, 1, 1440, (v) => set({ timeLimitMin: v }), true, t('escort.timeLimit'))}
      </label>
      <label className="field-row">
        {t('escort.onVictory')}{' '}
        <select value={rules.onVictory} disabled={disabled} onChange={(e) => set({ onVictory: e.target.value as 'notify' | 'end' })}>
          <option value="notify">{t('flags.scoring.notify')}</option>
          <option value="end">{t('flags.scoring.end')}</option>
        </select>
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('rush.endHint')}</p>
    </div>
  );
}

/** Avancement de la Ruée (console : onglet « Modes de jeu » et vue live), effectifs compris. */
export function RushStatus({ state, zones, teams, readOnly, onReset }: { state: RushState | null; zones: readonly Zone[]; teams: readonly { id: string; name: string }[]; readOnly: boolean; onReset: () => void }) {
  const { t } = useTranslation();
  if (!state) return null;
  if (!state.enabled) return <p className="hint">{t('rush.notReady')}</p>;
  const zoneName = (id: string) => zones.find((z) => z.id === id)?.name ?? '?';
  return (
    <div className="stack">
      <ol className="rows escort-steps">
        {state.sectors.map((s, i) => {
          const here = state.current === s.zoneId;
          return (
            <li key={s.zoneId}>
              <div className="field-row">
                <span>{s.capturedAt ? '✓' : `${i + 1}.`}</span> <strong>{zoneName(s.zoneId)}</strong>
                {s.capturedAt && <span className="dim small">{t('rush.takenAt', { t: new Date(s.capturedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</span>}
                {here && state.counts && (
                  <span className="data small">
                    {t('rush.counts', { a: state.counts.attackers, d: state.counts.defenders })}
                    {state.contested && ` · ${t('rush.contested')}`}
                  </span>
                )}
              </div>
              {here && <progress max={1} value={state.progress} style={{ width: '100%' }} />}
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
  const taken = state.sectors.filter((s) => s.capturedAt).length;
  const name = state.current ? (zones.find((z) => z.id === state.current)?.name ?? '?') : '';
  const pct = Math.round(state.progress * 100);
  return (
    <span className={`perk-chip score-chip rush-chip${state.victory ? ' score-final' : ''}`} role="status">
      <Icon name="flag" /> <strong>{t('rush.title')}</strong>{' '}
      {state.victory ? (
        <span className="data">{rushVictoryText(t, state, teamId, [])}</span>
      ) : (
        <>
          <span className="data">
            {t(attacker ? 'rush.take' : 'rush.hold', { zone: name, n: taken + 1, total: state.sectors.length })}
          </span>
          <span className="rush-bar" aria-label={`${pct} %`}>
            <span style={{ width: `${pct}%` }} />
          </span>
          <span className="data">{pct} %</span>
          {state.contested && <span className="dim">{t('rush.contested')}</span>}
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
