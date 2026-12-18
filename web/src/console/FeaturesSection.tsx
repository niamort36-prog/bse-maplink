import { useTranslation } from 'react-i18next';
import { FEATURE_PROFILES, PLAYER_FEATURES, profileOf, type FeatureProfile, type Game, type PlayerFeature } from '@bse/shared';

/**
 * Profils d'options (D95) : ce que les joueurs ont comme outils sur le téléphone.
 * Un profil coche d'un coup ; chaque case reste modifiable (« Personnalisé »).
 * Appliqué tout de suite, même partie en cours.
 */
export function FeaturesSection({ game, readOnly, patch }: { game: Game; readOnly: boolean; patch: (body: Partial<Game>) => Promise<void> }) {
  const { t } = useTranslation();
  const off = new Set<PlayerFeature>(game.disabledFeatures);
  const current = profileOf(game.disabledFeatures);
  const set = (list: PlayerFeature[]) => void patch({ disabledFeatures: list });
  return (
    <section className="panel stack">
      <h2>{t('features.title')}</h2>
      <p className="hint">{t('features.hint')}</p>
      <div className="choice-row" role="radiogroup" aria-label={t('features.profile')}>
        {(Object.keys(FEATURE_PROFILES) as FeatureProfile[]).map((id) => (
          <button key={id} type="button" role="radio" className="btn choice" aria-checked={current === id} disabled={readOnly} onClick={() => set([...FEATURE_PROFILES[id]])}>
            {t(`features.profiles.${id}`)}
          </button>
        ))}
        {current === null && <span className="dim">{t('features.custom')}</span>}
      </div>
      {current && <p className="hint">{t(`features.profileHints.${current}`)}</p>}
      <ul className="feature-list">
        {PLAYER_FEATURES.map((f) => (
          <li key={f} className="feature-row">
            <label className="check">
              <input
                type="checkbox"
                checked={!off.has(f)}
                disabled={readOnly}
                onChange={(e) => set(e.target.checked ? [...off].filter((x) => x !== f) : [...off, f])}
              />{' '}
              {t(`features.ids.${f}`)}
            </label>
            <span className="hint">{t(`features.hints.${f}`)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
