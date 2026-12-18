import { useTranslation } from 'react-i18next';
import type { LiveTeam, LiveUnit } from '@bse/shared';
import { UNIT_DISPLAYS, type UnitFilter } from './features';

/** Unités d'une équipe dans l'ordre de l'arbre, avec leur profondeur. Pur. */
function unitTree(units: readonly LiveUnit[], teamId: string): Array<{ unit: LiveUnit; depth: number }> {
  const own = units.filter((u) => u.teamId === teamId);
  const ids = new Set(own.map((u) => u.id));
  const out: Array<{ unit: LiveUnit; depth: number }> = [];
  const walk = (parentId: string | null, depth: number) => {
    for (const u of own.filter((x) => (x.parentId && ids.has(x.parentId) ? x.parentId : null) === parentId).sort((a, b) => a.name.localeCompare(b.name))) {
      out.push({ unit: u, depth });
      if (depth < 10) walk(u.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const toggle = (s: ReadonlySet<string>, id: string) => {
  const next = new Set(s);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
};

/**
 * Filtre d'affichage des unités sur la carte (joueur, Direct, replay) : niveau
 * (tout, groupes, sections) et unités ou équipes masquées. Local à l'appareil,
 * affichage seulement : le serveur filtre déjà ce que chacun a le droit de voir.
 */
export function UnitFilterPanel({
  teams,
  units,
  filter,
  onChange,
  showTeams = true,
}: {
  teams: readonly Pick<LiveTeam, 'id' | 'name' | 'color'>[];
  units: readonly LiveUnit[];
  filter: UnitFilter;
  onChange: (f: UnitFilter) => void;
  /** Cases d'équipe (orga, replay) ; un joueur ne voit que la sienne. */
  showTeams?: boolean;
}) {
  const { t } = useTranslation();
  const changed = filter.display !== 'auto' || filter.hiddenUnits.size > 0 || filter.hiddenTeams.size > 0;
  return (
    <div className="stack unit-filter">
      <div className="choice-row" role="radiogroup" aria-label={t('unitFilter.display')}>
        {UNIT_DISPLAYS.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={filter.display === d} className="btn choice" onClick={() => onChange({ ...filter, display: d })}>
            {t(`unitFilter.displays.${d}`)}
          </button>
        ))}
      </div>
      <p className="hint" style={{ margin: 0 }}>{t(`unitFilter.hints.${filter.display}`)}</p>
      {teams.map((team) => {
        const tree = unitTree(units, team.id);
        const teamHidden = filter.hiddenTeams.has(team.id);
        if (!showTeams && tree.length === 0) return null;
        return (
          <fieldset key={team.id} className="field unit-filter-team">
            {showTeams ? (
              <legend>
                <label className="check">
                  <input type="checkbox" checked={!teamHidden} onChange={() => onChange({ ...filter, hiddenTeams: toggle(filter.hiddenTeams, team.id) })} />
                  <span className="swatch" style={{ background: team.color }} /> {team.name}
                </label>
              </legend>
            ) : (
              <legend>{t('unitFilter.units')}</legend>
            )}
            {tree.map(({ unit, depth }) => (
              <label key={unit.id} className="check small" style={{ paddingLeft: `${depth * 1.1}rem` }}>
                <input type="checkbox" disabled={teamHidden} checked={!filter.hiddenUnits.has(unit.id)} onChange={() => onChange({ ...filter, hiddenUnits: toggle(filter.hiddenUnits, unit.id) })} /> {unit.name}
              </label>
            ))}
          </fieldset>
        );
      })}
      {changed && (
        <button className="btn" onClick={() => onChange({ display: 'auto', hiddenUnits: new Set(), hiddenTeams: new Set() })}>
          {t('unitFilter.reset')}
        </button>
      )}
    </div>
  );
}
