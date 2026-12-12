import { useTranslation } from 'react-i18next';
import { useSettings } from '../state/settings';

/** Bouton « Relief 3D » posé sur une carte de la console (direct, replay) ; le joueur l'a dans son menu de carte. D69. */
export function Terrain3dToggle() {
  const { t } = useTranslation();
  const terrain = useSettings((s) => s.terrain3d);
  const set = useSettings((s) => s.set);
  return (
    <button
      type="button"
      className="btn map-3d-toggle"
      aria-pressed={terrain}
      title={t('map.terrain3dHint')}
      onClick={() => set({ terrain3d: !terrain })}
    >
      △ {t('map.terrain3d')}
    </button>
  );
}
