import { useLayoutEffect } from 'react';
import { useSettings } from '../state/settings';

export function NightFilter() {
  const night = useSettings((s) => s.nightMode);
  // Repère pour les styles : l'écran joueur choisit ce qui garde sa couleur (D164).
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-night', night);
  }, [night]);
  return night ? <div className="night-filter" aria-hidden /> : null;
}
