import { useTranslation } from 'react-i18next';
import { FEATURE_PROFILES, PLAYER_FEATURES, profileOf, type FeatureProfile, type Game, type PlayerFeature } from '@bse/shared';
import { Icon, type IconName } from '../ui/Icon';

const ICONS: Record<PlayerFeature, IconName> = { markers: 'pin', photos: 'camera', measure: 'ruler', route: 'link', lineOfSight: 'eye', bloodhound: 'live', grid: 'grid', coords: 'ring' };

/**
 * Profils d'options (D95) : ce que les joueurs ont comme outils sur le téléphone.
 * Un profil coche d'un coup ; chaque tuile reste modifiable (« Personnalisé »).
 * Appliqué tout de suite, même partie en cours.
 */
export function FeaturesSection({ game, readOnly, patch }: { game: Game; readOnly: boolean; patch: (body: Partial<Game>) => Promise<void> }) {
  const { t } = useTranslation();
  const off = new Set<PlayerFeature>(game.disabledFeatures);
  const current = profileOf(game.disabledFeatures);
  const set = (list: PlayerFeature[]) => void patch({ disabledFeatures: list });
  return (
    <section className="panel stack">
      <h2><Icon name="group" /> {t('features.title')}</h2>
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
      <div className="feature-tiles">
        {PLAYER_FEATURES.map((f) => (
          <button key={f} type="button" className="feature-tile" aria-pressed={!off.has(f)} disabled={readOnly} onClick={() => set(off.has(f) ? [...off].filter((x) => x !== f) : [...off, f])}>
            <Icon name={ICONS[f]} />
            <strong>{t(`features.ids.${f}`)}</strong>
            <span className="hint">{t(`features.hints.${f}`)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
