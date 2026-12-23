import { useRef, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

export interface WheelItem {
  id: string;
  label: string;
  icon: ReactNode;
  disabled?: boolean;
  danger?: boolean;
  /** Image à la place du pictogramme (icône du catalogue). */
  image?: string;
  /** Bouton plein rouge (pose rapide d'un ennemi). */
  hostile?: boolean;
  /** Placé à gauche de la roue, la roue tournant autour de lui. */
  pinLeft?: boolean;
  onSelect: () => void;
}

/** Fond hexagonal d'un bouton : en SVG, car un `clip-path` couperait le liseré. */
const Hexagon = () => (
  <svg className="radial-hex" viewBox="0 0 66 76" aria-hidden><polygon points="33,2 64,20 64,56 33,74 2,56 2,20" /></svg>
);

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
  // S'élargit avec le nombre de choix : deux hexagones voisins (76 px de haut) ne se chevauchent jamais.
  const radius = Math.max(88, 38 / Math.sin(Math.PI / Math.max(items.length, 2)));
  const margin = radius + 38;
  const cx = Math.min(Math.max(x, margin), window.innerWidth - margin);
  const cy = Math.min(Math.max(y, margin), window.innerHeight - margin);
  return (
    <div className="radial-backdrop" onClick={closeIfDeliberate} onContextMenu={(e) => e.preventDefault()}>
      <div className="radial" style={{ left: cx, top: cy }} role="menu" aria-label={t('objects.menu')} onClick={(e) => e.stopPropagation()}>
        <button className="radial-center" aria-label={t('common.close')} onClick={onClose}><Hexagon />✕</button>
        {items.map((item, i) => {
          // L'élément épinglé tombe pile à gauche (π) ; les autres gardent leur ordre autour de lui.
          const step = (2 * Math.PI) / items.length;
          const pin = items.findIndex((x) => x.pinLeft);
          const offset = pin >= 0 ? Math.PI - (-Math.PI / 2 + pin * step) : 0;
          const angle = -Math.PI / 2 + i * step + offset;
          return (
            <button
              key={item.id}
              role="menuitem"
              className={`radial-item${item.danger ? ' danger' : ''}${item.hostile ? ' hostile' : ''}`}
              style={{ transform: `translate(calc(${Math.cos(angle) * radius}px - 50%), calc(${Math.sin(angle) * radius}px - 50%))` }}
              disabled={item.disabled}
              title={item.label}
              onClick={item.onSelect}
            >
              <Hexagon />
              {item.image ? <img src={item.image} alt="" aria-hidden /> : <span aria-hidden>{item.icon}</span>}
              <small>{item.label}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}
