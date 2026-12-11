import { useTranslation } from 'react-i18next';
import type { Connection } from './useLiveGame';

/** État du lien temps réel : vert en direct, ambre hors ligne (on garde tout affiché). */
export function LiveBadge({ connection }: { connection: Connection }) {
  const { t } = useTranslation();
  const color = connection === 'online' ? 'var(--ok, #4DCC66)' : connection === 'offline' ? '#FFB020' : 'var(--dim, #8a8a8a)';
  return (
    <span className="live-badge" role="status" aria-live="polite">
      <span className="live-dot" style={{ background: color }} />
      {t(`live.${connection}`)}
    </span>
  );
}
