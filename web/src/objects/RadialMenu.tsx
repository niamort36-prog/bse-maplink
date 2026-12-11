import { useRef } from 'react';
import { useTranslation } from 'react-i18next';

export interface WheelItem {
  id: string;
  label: string;
  icon: string;
  disabled?: boolean;
  danger?: boolean;
  onSelect: () => void;
}

/**
 * Roue (§4.5) : les choix en cercle autour du doigt, grosses cibles.
 * Le centre est ramené dans l'écran pour que la roue reste entière.
 */
export function RadialMenu({ x, y, items, onClose }: { x: number; y: number; items: WheelItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  // Relâcher le doigt après l'appui long produit un « clic » : on l'ignore.
  const openedAt = useRef(Date.now());
  const closeIfDeliberate = () => {
    if (Date.now() - openedAt.current > 400) onClose();
  };
  const radius = 88;
  const margin = radius + 36;
  const cx = Math.min(Math.max(x, margin), window.innerWidth - margin);
  const cy = Math.min(Math.max(y, margin), window.innerHeight - margin);
  return (
    <div className="radial-backdrop" onClick={closeIfDeliberate} onContextMenu={(e) => e.preventDefault()}>
      <div className="radial" style={{ left: cx, top: cy }} role="menu" aria-label={t('objects.menu')} onClick={(e) => e.stopPropagation()}>
        <button className="radial-center" aria-label={t('common.close')} onClick={onClose}>✕</button>
        {items.map((item, i) => {
          const angle = -Math.PI / 2 + (i * 2 * Math.PI) / items.length;
          return (
            <button
              key={item.id}
              role="menuitem"
              className={`radial-item${item.danger ? ' danger' : ''}`}
              style={{ transform: `translate(calc(${Math.cos(angle) * radius}px - 50%), calc(${Math.sin(angle) * radius}px - 50%))` }}
              disabled={item.disabled}
              title={item.label}
              onClick={item.onSelect}
            >
              <span aria-hidden>{item.icon}</span>
              <small>{item.label}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
