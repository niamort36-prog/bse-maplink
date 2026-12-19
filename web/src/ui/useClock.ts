import { useEffect, useState } from 'react';

/**
 * Heure locale rafraîchie chaque seconde, seulement quand `active` : chaque tic recalcule
 * l'écran qui l'utilise, inutile (et coûteux en batterie) quand rien ne s'y écoule.
 */
export function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}
