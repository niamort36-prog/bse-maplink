import { useTranslation } from 'react-i18next';
import { conditionsFor, type Flag, type FlagCondition, type FlagPrerequisites, type Team } from '@bse/shared';

/**
 * Conditions de capture d'un drapeau (console orga). Deux logiques, au choix
 * explicite de l'orga (D92) : la même pour toutes les équipes, ou une par camp
 * — deux camps face à face (chacun son QG) n'arrivent pas au même objectif par
 * le même chemin. Par camp, toutes les équipes s'affichent ensemble.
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
  const perTeam = Object.keys(byTeam).length > 0;
  const others = flags.filter((o) => o.id !== flag.id);
  const common: FlagCondition = { flagIds: p.flagIds, mode: p.mode };

  const setLogic = (next: 'common' | 'team') => {
    if (next === 'team' && !perTeam) {
      // Chaque camp part des conditions communes : l'orga n'a qu'à corriger.
      onChange({ flagIds: [], mode: 'all', byTeam: Object.fromEntries(teams.map((tm) => [tm.id, { flagIds: [...p.flagIds], mode: p.mode }])) });
    } else if (next === 'common' && perTeam) {
      const own = teams.map((tm) => conditionsFor(p, tm.id));
      const same = own.every((c) => c.mode === own[0]!.mode && c.flagIds.length === own[0]!.flagIds.length && c.flagIds.every((id) => own[0]!.flagIds.includes(id)));
      if (!same && !window.confirm(t('flags.logicCommonConfirm', { team: teams[0]?.name ?? '' }))) return;
      const kept = own[0] ?? common;
      onChange({ flagIds: [...kept.flagIds], mode: kept.mode, byTeam: {} });
    }
  };
  const writeTeam = (teamId: string, c: FlagCondition) => {
    // Une équipe encore sans conditions propres (anciennes données) les reçoit toutes.
    const all = Object.fromEntries(teams.map((tm) => [tm.id, byTeam[tm.id] ?? conditionsFor(p, tm.id)]));
    onChange({ ...p, byTeam: { ...all, [teamId]: c } });
  };

  return (
    <>
      <p className="hint">{t('flags.conditionsHint')}</p>
      {teams.length > 1 && (
        <div className="choice-row" role="radiogroup" aria-label={t('flags.logic')}>
          <button type="button" role="radio" aria-checked={!perTeam} className="btn choice" disabled={frozen} onClick={() => setLogic('common')}>
            {t('flags.logicCommon')}
          </button>
          <button type="button" role="radio" aria-checked={perTeam} className="btn choice" disabled={frozen} onClick={() => setLogic('team')}>
            {t('flags.logicTeam')}
          </button>
        </div>
      )}
      {!perTeam || teams.length < 2 ? (
        <ConditionEditor value={common} others={others} frozen={frozen} onChange={(c) => onChange({ ...p, flagIds: c.flagIds, mode: c.mode })} />
      ) : (
        <div className="cond-teams">
          {teams.map((tm) => (
            <fieldset key={tm.id} className="cond-team" style={{ borderColor: colors.get(tm.id) }}>
              <legend style={{ color: colors.get(tm.id) }}>{t('flags.teamTakesAfter', { team: tm.name })}</legend>
              {flag.ownerTeamId === tm.id && <p className="hint" style={{ margin: 0 }}>{t('flags.heldAtStart', { team: tm.name })}</p>}
              <ConditionEditor value={conditionsFor(p, tm.id)} others={others} frozen={frozen} onChange={(c) => writeTeam(tm.id, c)} />
            </fieldset>
          ))}
        </div>
      )}
    </>
  );
}

/** Drapeaux à tenir avant (étiquettes) et « tous / l'un d'eux ». Aucune allumée : capture libre. */
function ConditionEditor({ value, others, frozen, onChange }: { value: FlagCondition; others: readonly Flag[]; frozen: boolean; onChange: (c: FlagCondition) => void }) {
  const { t } = useTranslation();
  return (
    <>
      <div className="tokens">
        {others.map((o) => {
          const on = value.flagIds.includes(o.id);
          return (
            <button key={o.id} type="button" className="token" aria-pressed={on} disabled={frozen} onClick={() => onChange({ mode: value.mode, flagIds: on ? value.flagIds.filter((x) => x !== o.id) : [...value.flagIds, o.id] })}>
              {o.name}
            </button>
          );
        })}
      </div>
      {value.flagIds.length === 0 && <p className="hint" style={{ margin: 0 }}>{t('flags.noCondition')}</p>}
      {value.flagIds.length > 1 && (
        <select value={value.mode} disabled={frozen} onChange={(e) => onChange({ ...value, mode: e.target.value as 'all' | 'any' })}>
          <option value="all">{t('flags.modeAll')}</option>
          <option value="any">{t('flags.modeAny')}</option>
        </select>
      )}
    </>
  );
}

export interface OrderPart {
  /** null : condition commune à toutes les équipes. */
  team: Team | null;
  names: string[];
  any: boolean;
}

/** Ordre de capture d'un drapeau, camp par camp : ce qu'il faut tenir avant de le prendre (vide = prise libre). */
export function captureOrder(flag: Flag, flags: readonly Flag[], teams: readonly Team[]): OrderPart[] {
  const part = (team: Team | null, c: FlagCondition): OrderPart => ({
    team,
    names: c.flagIds.map((id) => flags.find((x) => x.id === id)?.name).filter((n) => n !== undefined),
    any: c.mode === 'any',
  });
  const { byTeam, ...common } = flag.prerequisites;
  return [
    ...(common.flagIds.length > 0 ? [part(null, common)] : []),
    ...teams.flatMap((tm) => (byTeam?.[tm.id] ? [part(tm, byTeam[tm.id]!)] : [])),
  ];
}

/** L'ordre sur la ligne du drapeau : « ■ Bleus : après Moulin et Pont », « ■ Rouges : libre ». */
export function CaptureOrder({ flag, flags, teams }: { flag: Flag; flags: readonly Flag[]; teams: readonly Team[] }) {
  const { t } = useTranslation();
  const parts = captureOrder(flag, flags, teams);
  if (parts.length === 0) return null;
  return (
    <span className="flag-order">
      {parts.map((p) => (
        <span key={p.team?.id ?? 'all'}>
          {p.team && <span className="swatch" style={{ background: p.team.color }} />}
          {p.team?.name ?? t('flags.arrowAll')} : {p.names.length ? t('flags.after', { names: p.names.join(` ${t(p.any ? 'flags.or' : 'flags.and')} `) }) : t('flags.free')}
        </span>
      ))}
    </span>
  );
}
