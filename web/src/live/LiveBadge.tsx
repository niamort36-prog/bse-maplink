import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBacklog } from '../offline/backlog';
import type { Connection } from './useLiveGame';

/**
 * État du lien temps réel : vert en direct, ambre hors ligne (on garde tout
 * affiché). Hors ligne : depuis combien de temps, et la trace GPS gardée.
 */
export function LiveBadge({ connection }: { connection: Connection }) {
  const { t } = useTranslation();
  const [since, setSince] = useState<number | null>(null);
  const [, tick] = useState(0);
  const trace = useBacklog((s) => s.points.length);

  useEffect(() => {
    setSince(connection === 'offline' ? (s) => s ?? Date.now() : null);
    if (connection !== 'offline') return;
    const id = window.setInterval(() => tick((n) => n + 1), 15_000);
    return () => window.clearInterval(id);
  }, [connection]);

  const color = connection === 'online' ? 'var(--ok, #4DCC66)' : connection === 'offline' ? '#FFB020' : 'var(--dim, #8a8a8a)';
  const minutes = since ? Math.floor((Date.now() - since) / 60_000) : 0;
  return (
    <span className="live-badge" role="status" aria-live="polite">
      <span className="live-dot" style={{ background: color }} />
      {t(`live.${connection}`)}
      {connection === 'offline' && minutes > 0 && <> · {t('live.offlineFor', { count: minutes })}</>}
      {connection === 'offline' && trace > 0 && <> · {t('live.trace', { count: trace })}</>}
    </span>
  );
}
