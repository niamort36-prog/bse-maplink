import { useTranslation } from 'react-i18next';
import { GAME_STATUSES, GAME_TRANSITIONS, type Game, type GameStatus } from '@bse/shared';

/** Nom de la partie et son avancement (D118) : une étape permise est un bouton, toujours confirmé. */
export function GameHead({ game, onStatus }: { game: Game; onStatus: (to: GameStatus) => void }) {
  const { t } = useTranslation();
  const at = GAME_STATUSES.indexOf(game.status);
  const go = (to: GameStatus) => {
    // Terminée ou archivée : on n'en revient pas.
    const final = to === 'ended' || to === 'archived';
    if (confirm(t(final ? 'console.goToConfirmFinal' : 'console.goToConfirm', { status: t(`console.steps.${to}`) }))) onStatus(to);
  };
  return (
    <>
      <h1>{game.name}</h1>
      <ol className="status-steps" aria-label={t('console.progress')}>
        {GAME_STATUSES.map((s, i) => {
          // La pause est un aller-retour, pas une étape franchie.
          const state = i === at ? 'now' : i < at && s !== 'paused' ? 'done' : undefined;
          return (
            <li key={s} data-state={state} aria-current={i === at ? 'step' : undefined}>
              {GAME_TRANSITIONS[game.status].includes(s) ? (
                <button type="button" title={t('console.goTo', { status: t(`console.steps.${s}`) })} onClick={() => go(s)}>{t(`console.steps.${s}`)}</button>
              ) : (
                <span>{t(`console.steps.${s}`)}</span>
              )}
            </li>
          );
        })}
      </ol>
    </>
  );
}
