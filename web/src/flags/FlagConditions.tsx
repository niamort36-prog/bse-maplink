import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Flag, FlagCondition, FlagPrerequisites, Team } from '@bse/shared';

/**
 * Conditions de capture d'un drapeau (console orga). Communes à toutes les
 * équipes, ou propres à une équipe (D75) : deux camps face à face n'arrivent
 * pas au même objectif par le même chemin (Bleu par 1 et 2, Rouge par 4 et 5).
 */
export function FlagConditions({
  flag,
  flags,
  teams,
  colors,
  frozen,
  onChange,
}: {
  flag: Flag;
  flags: readonly Flag[];
  teams: readonly Team[];
  colors: ReadonlyMap<string, string>;
  frozen: boolean;
  onChange: (p: FlagPrerequisites) => void;
}) {
  const { t } = useTranslation();
  const p = flag.prerequisites;
  const byTeam = p.byTeam ?? {};
  // Équipe affichée : '' = conditions communes. Par défaut la première équipe qui a les siennes.
  const [scope, setScope] = useState<string>(() => teams.find((tm) => byTeam[tm.id])?.id ?? '');
  const team = scope ? teams.find((tm) => tm.id === scope) : undefined;
  const own = scope ? byTeam[scope] : undefined;
  const shown: FlagCondition = own ?? { flagIds: p.flagIds, mode: p.mode };
  const editable = !scope || own !== undefined;
  const others = flags.filter((o) => o.id !== flag.id);

  const write = (c: FlagCondition) => {
    if (!scope) onChange({ ...p, byTeam, flagIds: c.flagIds, mode: c.mode });
    else onChange({ ...p, byTeam: { ...byTeam, [scope]: c } });
  };
  const setOwn = (on: boolean) => {
    if (!scope) return;
    const next = { ...byTeam };
    // On part des conditions communes : l'orga n'a qu'à corriger.
    if (on) next[scope] = { flagIds: [...p.flagIds], mode: p.mode };
    else delete next[scope];
    onChange({ ...p, byTeam: next });
  };

  return (
    <>
      <p className="hint">{t('flags.conditionsHint')}</p>
      {teams.length > 1 && (
        <div className="field-row" role="radiogroup" aria-label={t('flags.conditionsFor')}>
          <label>
            <input type="radio" name={`cond-${flag.id}`} checked={scope === ''} onChange={() => setScope('')} /> {t('flags.allTeams')}
          </label>
          {teams.map((tm) => (
            <label key={tm.id} style={{ color: colors.get(tm.id) }}>
              <input type="radio" name={`cond-${flag.id}`} checked={scope === tm.id} onChange={() => setScope(tm.id)} /> {tm.name}
              {byTeam[tm.id] ? ' •' : ''}
            </label>
          ))}
        </div>
      )}
      {team && (
        <label className="field-row">
          <input type="checkbox" disabled={frozen} checked={own !== undefined} onChange={(e) => setOwn(e.target.checked)} />{' '}
          {t('flags.ownConditions', { team: team.name })}
        </label>
      )}
      {!editable ? (
        <p className="hint">{t('flags.followsCommon', { team: team?.name ?? '' })}</p>
      ) : (
        <>
          <div className="field-row">
            {others.map((o) => (
              <label key={o.id}>
                <input
                  type="checkbox"
                  disabled={frozen}
                  checked={shown.flagIds.includes(o.id)}
                  onChange={(e) => write({ mode: shown.mode, flagIds: e.target.checked ? [...shown.flagIds, o.id] : shown.flagIds.filter((x) => x !== o.id) })}
                />{' '}
                {o.name}
              </label>
            ))}
          </div>
          {shown.flagIds.length > 1 && (
            <select value={shown.mode} disabled={frozen} onChange={(e) => write({ ...shown, mode: e.target.value as 'all' | 'any' })}>
              <option value="all">{t('flags.modeAll')}</option>
              <option value="any">{t('flags.modeAny')}</option>
            </select>
          )}
        </>
      )}
      {scope === '' && Object.keys(byTeam).length > 0 && (
        <p className="hint">
          {t('flags.ownConditionsList', {
            teams: Object.keys(byTeam)
              .map((id) => teams.find((tm) => tm.id === id)?.name)
              .filter(Boolean)
              .join(', '),
          })}
        </p>
      )}
    </>
  );
}

/** Résumé des conditions pour le titre repliable : « Un, Deux » ou « Bleu : Un, Deux · Rouge : Quatre ». */
export function conditionsSummary(flag: Flag, flags: readonly Flag[], teams: readonly Team[]): string {
  const name = (id: string) => flags.find((x) => x.id === id)?.name;
  const list = (ids: readonly string[]) => ids.map(name).filter(Boolean).join(', ');
  const parts: string[] = [];
  if (flag.prerequisites.flagIds.length > 0) parts.push(list(flag.prerequisites.flagIds));
  for (const [id, c] of Object.entries(flag.prerequisites.byTeam ?? {})) {
    const tm = teams.find((x) => x.id === id);
    if (tm) parts.push(`${tm.name} : ${c.flagIds.length ? list(c.flagIds) : '—'}`);
  }
  return parts.join(' · ');
}
