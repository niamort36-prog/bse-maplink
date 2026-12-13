import { useTranslation } from 'react-i18next';
import type { Zone } from '@bse/shared';
import { mmss } from '../perks/PerkBar';
import { Icon } from '../ui/Icon';
import { escortVictoryText } from './EscortEditor';
import { stepProgress, type LiveEscort } from './useEscort';

/**
 * Escorte sur la carte du joueur (D77). L'équipe qui escorte voit la zone en
 * cours, le temps à y tenir et pourquoi ça attend ; l'escorté sait que c'est
 * lui. La défense ne voit que le temps restant (et les alertes d'entrée).
 */
export function EscortChip({ state, zones, teamId, me, running, now }: { state: LiveEscort; zones: readonly Zone[]; teamId: string | null; me: string; running: boolean; now: number }) {
  const { t } = useTranslation();
  const attacker = teamId !== null && teamId === state.attackerTeamId;
  const played = state.playedMs + (running && state.localAt > 0 && !state.victory ? Math.max(0, now - state.localAt) : 0);
  const left = state.timeLimitMin !== null ? Math.max(0, state.timeLimitMin * 60_000 - played) : null;
  const done = state.steps.filter((s) => s.done).length;
  let text: string;
  if (state.victory) text = escortVictoryText(t, state, teamId, []) ?? '';
  else if (attacker) {
    const next = state.steps.find((s) => !s.done);
    const zone = (id: string) => zones.find((z) => z.id === id)?.name ?? '?';
    const here = state.current ? state.steps.find((s) => s.zoneId === state.current) : null;
    if (here && here.holdMs > 0) {
      const p = stepProgress(state, here.zoneId, running, now);
      text = `${zone(here.zoneId)} ${mmss(p)} / ${mmss(here.holdMs)}${state.paused ? ` ⏸ ${t(`escort.paused.${state.paused}`)}` : ''}`;
    } else if (state.ordered && next) text = t('escort.next', { zone: zone(next.zoneId) });
    else text = state.paused && state.paused !== 'outside' ? `⏸ ${t(`escort.paused.${state.paused}`)}` : t('escort.stepsDone', { done, total: state.steps.length });
  } else text = t('escort.defend');
  return (
    <span className={`perk-chip score-chip${state.victory ? ' score-final' : ''}`} role="status" title={t('escort.title')}>
      <Icon name="pin" /> <strong className="chip-title">{state.vip?.membershipId === me ? t('escort.youAreVip') : t('escort.title')}</strong> <span className="data">{text}</span>
      {left !== null && !state.victory && <span className="dim data">⏱ {mmss(left)}</span>}
    </span>
  );
}
