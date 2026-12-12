import { useTranslation } from 'react-i18next';
import type { Flag, FlagPatch, LiveTeam, PerkActivation } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Icon } from '../ui/Icon';
import { CaptureProgress } from './FlagPanel';
import type { LiveCapture } from './useFlags';

/**
 * Drapeaux pendant la partie, côté orga (D71) : compte par équipe, et pour
 * chaque drapeau son camp et son verrou, modifiables à tout moment.
 */
export function FlagsLivePanel({
  flags,
  teams,
  selected,
  activations,
  captures,
  now,
  readOnly,
  onPatch,
  onLocate,
}: {
  flags: readonly Flag[];
  teams: readonly LiveTeam[];
  selected: string | null;
  activations: readonly PerkActivation[];
  captures: readonly LiveCapture[];
  now: number;
  readOnly: boolean;
  onPatch: (id: string, patch: FlagPatch) => void;
  onLocate: (f: Flag) => void;
}) {
  const { t } = useTranslation();
  const color = (id: string | null) => teams.find((tm) => tm.id === id)?.color ?? '#9AA0A0';
  return (
    <section className="panel stack">
      <div className="field-row">
        {teams.map((tm) => (
          <span key={tm.id}>
            <span className="swatch" style={{ background: tm.color }} /> {tm.name} <strong className="data">{flags.filter((f) => f.ownerTeamId === tm.id).length}</strong>
          </span>
        ))}
        <span className="dim">
          {t('flags.neutral')} <span className="data">{flags.filter((f) => !f.ownerTeamId).length}</span>
        </span>
      </div>
      {flags.length === 0 && <p className="hint">{t('flags.liveEmpty')}</p>}
      <ul className="rows">
        {flags.map((f) => {
          const lock = activations.find((a) => a.flagId === f.id && a.perkId === 'flagLock' && !a.neutralizedAt && Date.parse(a.endsAt) > now);
          const alarm = activations.find((a) => a.flagId === f.id && a.perkId === 'flagAlarm' && !a.neutralizedAt && Date.parse(a.endsAt) > now);
          const running = captures.find((c) => c.flagId === f.id);
          return (
            <li key={f.id} className="row" aria-selected={selected === f.id} style={running ? { flexWrap: 'wrap' } : undefined}>
              <button className="link-button" onClick={() => onLocate(f)}>
                <span style={{ color: color(f.ownerTeamId) }}><Icon name="flag" /></span> <strong>{f.name}</strong>
                {lock && <span className="dim"> · <Icon name="lock" /> {mmss(Date.parse(lock.endsAt) - now)}</span>}
                {alarm && <span className="dim"> · <Icon name="alarm" /> {mmss(Date.parse(alarm.endsAt) - now)}</span>}
              </button>
              <select value={f.ownerTeamId ?? ''} disabled={readOnly} aria-label={t('flags.owner')} onChange={(e) => onPatch(f.id, { ownerTeamId: e.target.value || null })}>
                <option value="">{t('flags.neutral')}</option>
                {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
              </select>
              <label title={t('flags.lock')}>
                <input type="checkbox" checked={f.orgaLocked} disabled={readOnly} onChange={(e) => onPatch(f.id, { orgaLocked: e.target.checked })} /> <Icon name="lock" />
              </label>
              {running && (
                <div style={{ flexBasis: '100%' }}>
                  <span className="dim">
                    <span className="swatch" style={{ background: color(running.teamId) }} /> {teams.find((tm) => tm.id === running.teamId)?.name}
                  </span>
                  <CaptureProgress capture={running} teamId={running.teamId} now={now} />
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
