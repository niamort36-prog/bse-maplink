import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COMMAND_SOURCES, LEVEL, PERK_IDS, type CommandRules, type CommandState, type Team } from '@bse/shared';
import { commandReason } from '../zones/JournalPanel';
import { Icon, perkIcon } from '../ui/Icon';

const LEVELS = [LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player];

/**
 * Économie de perks (D88), console : réglages (gains des objectifs, prix des
 * perks, qui dépense), soldes en direct, ajout ou retrait à la main, registre.
 */
export function CommandPanel({
  rules,
  state,
  teams,
  readOnly,
  onRules,
  onAdjust,
}: {
  rules: CommandRules;
  state: CommandState | null;
  teams: readonly Team[];
  readOnly: boolean;
  onRules: (r: CommandRules) => void;
  onAdjust: (teamId: string, delta: number, note: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const set = (patch: Partial<CommandRules>) => onRules({ ...rules, ...patch });
  const [teamId, setTeamId] = useState(teams[0]?.id ?? '');
  const [delta, setDelta] = useState('');
  const [note, setNote] = useState('');
  const num = (value: number, onSet: (v: number) => void, label: string) => (
    <input
      key={String(value)}
      type="number"
      min={0}
      max={10000}
      defaultValue={value}
      disabled={readOnly}
      aria-label={label}
      style={{ width: '5rem' }}
      onBlur={(e) => {
        const v = Math.min(10000, Math.max(0, Math.round(Number(e.target.value) || 0)));
        if (v !== value) onSet(v);
        else e.target.value = String(v);
      }}
    />
  );
  const teamName = (id: string) => teams.find((tm) => tm.id === id)?.name ?? '?';

  return (
    <section className="panel stack command-panel" style={{ gridColumn: '1 / -1' }}>
      <label className="field-row">
        <input type="checkbox" checked={rules.enabled} disabled={readOnly} onChange={(e) => set({ enabled: e.target.checked })} /> <Icon name="perks" /> <strong>{t('command.mode')}</strong>
      </label>
      <p className="hint" style={{ margin: 0 }}>{t('command.modeHint')}</p>
      {rules.enabled && (
        <div className="escort-grid">
          <div className="stack">
            <label className="field-row">
              {t('command.startPoints')} {num(rules.startPoints, (v) => set({ startPoints: v }), t('command.startPoints'))}
            </label>
            <h4 style={{ margin: 0 }}>{t('command.rewards')}</h4>
            {COMMAND_SOURCES.map((s) => (
              <label key={s} className="field-row">
                {t(`command.source.${s}`)} {num(rules.rewards[s], (v) => set({ rewards: { ...rules.rewards, [s]: v } }), t(`command.source.${s}`))} {t('command.short')}
              </label>
            ))}
            <h4 style={{ margin: 0 }}>{t('command.costs')}</h4>
            {PERK_IDS.map((p) => (
              <label key={p} className="field-row">
                <Icon name={perkIcon(p)} /> {t(`perks.ids.${p}`)} {num(rules.costs[p], (v) => set({ costs: { ...rules.costs, [p]: v } }), t(`perks.ids.${p}`))} {t('command.short')}
              </label>
            ))}
            <div className="field-row">
              <span className="dim">{t('command.spendLevels')} :</span>
              {LEVELS.map((l) => (
                <label key={l}>
                  <input
                    type="checkbox"
                    disabled={readOnly || (rules.spendLevels.length === 1 && rules.spendLevels.includes(l))}
                    checked={rules.spendLevels.includes(l)}
                    onChange={() => set({ spendLevels: rules.spendLevels.includes(l) ? rules.spendLevels.filter((x) => x !== l) : [...rules.spendLevels, l] })}
                  />{' '}
                  {t(`zones.level.${l}`)}
                </label>
              ))}
            </div>
          </div>
          <div className="stack">
            <h4 style={{ margin: 0 }}>{t('command.balances')}</h4>
            <ul className="rows">
              {(state?.balances ?? []).map((b) => (
                <li key={b.teamId} className="field-row">
                  <span className="swatch" style={{ background: teams.find((tm) => tm.id === b.teamId)?.color }} /> {teamName(b.teamId)}
                  <strong className="data">{b.points} {t('command.short')}</strong>
                </li>
              ))}
            </ul>
            {!readOnly && (
              <form
                className="field-row"
                onSubmit={(e) => {
                  e.preventDefault();
                  const d = Math.round(Number(delta));
                  if (!teamId || !d) return;
                  onAdjust(teamId, d, note.trim());
                  setDelta('');
                  setNote('');
                }}
              >
                <strong>{t('command.adjust')}</strong>
                <select value={teamId} onChange={(e) => setTeamId(e.target.value)} aria-label={t('invite.team')}>
                  {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
                </select>
                <input type="number" value={delta} onChange={(e) => setDelta(e.target.value)} placeholder="+10" aria-label={t('command.delta')} style={{ width: '5rem' }} />
                <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('command.note')} maxLength={120} aria-label={t('command.note')} />
                <button className="btn" type="submit" disabled={!Number(delta)}>{t('command.apply')}</button>
              </form>
            )}
            <h4 style={{ margin: 0 }}>{t('command.ledger')}</h4>
            {(state?.ledger.length ?? 0) === 0 && <p className="hint">{t('command.empty')}</p>}
            <ul className="rows replay-journal">
              {state?.ledger.map((e) => (
                <li key={e.id} className="small" style={{ padding: '2px 0' }}>
                  <span className="data dim">{new Date(e.at).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })}</span> {teamName(e.teamId)}{' '}
                  <strong className="data">{e.delta > 0 ? `+${e.delta}` : e.delta}</strong> · {commandReason(t, e.reason, e.detail)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </section>
  );
}
