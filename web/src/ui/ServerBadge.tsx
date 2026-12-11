import { useTranslation } from 'react-i18next';
import { useServerStatus } from '../api/useServerStatus';

export function ServerBadge() {
  const { t } = useTranslation();
  const status = useServerStatus();
  return (
    <span className="badge" data-status={status} role="status">
      {t(`server.${status}`)}
    </span>
  );
}
