import { useTranslation } from 'react-i18next';
import { useSettings } from '../state/settings';

/** Boutons « Relief 3D » (D69) et « Relief en couleur » (D167) d'une carte de la console (direct, replay) ; le joueur les a dans son menu de carte. */
export function Terrain3dToggle() {
  const { t } = useTranslation();
  const { terrain3d, colorRelief, set } = useSettings();
  return (
    <div className="map-3d-toggle">
      <button type="button" className="btn" aria-pressed={terrain3d} title={t('map.terrain3dHint')} onClick={() => set({ terrain3d: !terrain3d })}>
        △ {t('map.terrain3d')}
      </button>
      <button type="button" className="btn" aria-pressed={colorRelief} title={t('map.colorReliefHint')} onClick={() => set({ colorRelief: !colorRelief })}>
        ◭ {t('map.colorRelief')}
      </button>
    </div>
  );
}
