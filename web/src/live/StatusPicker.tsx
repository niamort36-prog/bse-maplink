import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Icon } from '../ui/Icon';
import { PLAYER_STATUSES, type PlayerStatus } from '@bse/shared';

const ICON: Record<PlayerStatus, string> = { alive: '●', hit: '✕', medic: '✚', out: '–' };

/** Gros boutons de statut (§4.4) : utilisables avec des gants, en courant. `compact` : le symbole seul, dans le bandeau du bas (D163). */
export function StatusPicker({ status, onChange, compact = false }: { status: PlayerStatus; compact?: boolean; onChange: (s: PlayerStatus) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <div className="status-picker">
      <button
        className={`btn status-current status-${status}`}
        aria-expanded={open}
        aria-label={`${t('playerStatus.change')} : ${t(`playerStatus.${status}`)}`}
        onClick={() => setOpen((o) => !o)}
      >
        <span aria-hidden>{compact && status === 'alive' ? <Icon name="pulse" size={28} /> : ICON[status]}</span>{!compact && ` ${t(`playerStatus.${status}`)}`}
      </button>
      {open && (
        <div className="status-menu" role="menu">
          {PLAYER_STATUSES.map((s) => (
            <button
              key={s}
              role="menuitemradio"
              aria-checked={s === status}
              className={`btn status-${s}`}
              onClick={() => {
                onChange(s);
                setOpen(false);
              }}
            >
              <span aria-hidden>{ICON[s]}</span> {t(`playerStatus.${s}`)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
