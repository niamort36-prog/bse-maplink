import { useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { wheelLayout, type WheelPoint } from './wheel';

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
  /** Absent si l'entrée déploie des sous-choix. */
  onSelect?: () => void;
  /** Sous-choix, déployés derrière le bouton sans quitter la roue (D117). */
  children?: WheelItem[];
}

/** Fond hexagonal d'un bouton : en SVG, car un `clip-path` couperait le liseré. */
const Hexagon = () => (
  <svg className="radial-hex" viewBox="0 0 66 76" aria-hidden><polygon points="33,2 64,20 64,56 33,74 2,56 2,20" /></svg>
);

/**
 * Roue (§4.5) : les choix en cercle autour du doigt, grosses cibles. Une entrée à sous-choix s'allume en doré et
 * les déploie derrière elle ; la retoucher les replie.
 */
export function RadialMenu({ x, y, items, onClose }: { x: number; y: number; items: WheelItem[]; onClose: () => void }) {
  const { t } = useTranslation();
  const [openId, setOpenId] = useState<string | null>(null);
  // Relâcher le doigt après l'appui long produit un « clic » : on l'ignore.
  const openedAt = useRef(Date.now());
  const closeIfDeliberate = () => {
    if (Date.now() - openedAt.current > 400) onClose();
  };
  const open = items.findIndex((it) => it.id === openId && it.children);
  const children = items[open]?.children ?? [];
  const layout = wheelLayout({
    x, y, width: window.innerWidth, height: window.innerHeight,
    count: items.length, pin: items.findIndex((it) => it.pinLeft), open, children: children.length,
  });
  const button = (item: WheelItem, p: WheelPoint, child = false) => (
    <button
      key={child ? `${openId}/${item.id}` : item.id}
      role="menuitem"
      className={`radial-item${item.danger ? ' danger' : ''}${item.hostile ? ' hostile' : ''}${child ? ' child' : ''}`}
      style={{ transform: `translate(calc(${p.x}px - 50%), calc(${p.y}px - 50%))` }}
      disabled={item.disabled}
      title={item.label}
      aria-haspopup={item.children ? 'menu' : undefined}
      aria-expanded={item.children ? item.id === openId : undefined}
      onClick={item.children ? () => setOpenId(item.id === openId ? null : item.id) : item.onSelect}
    >
      <Hexagon />
      {item.image ? <img src={item.image} alt="" aria-hidden /> : <span aria-hidden>{item.icon}</span>}
      <small>{item.label}</small>
    </button>
  );
  const parent = layout.items[open];
  // Le bouton est relié au sous-choix le plus proche, puis les sous-choix s'enchaînent.
  const gap = (p: WheelPoint) => (parent ? Math.hypot(p.x - parent.x, p.y - parent.y) : 0);
  const nearest = layout.children.reduce<WheelPoint | null>((best, c) => (best && gap(best) <= gap(c) + 0.01 ? best : c), null);
  const links = parent && nearest ? [[parent, nearest] as const, ...layout.children.slice(1).map((c, i) => [layout.children[i]!, c] as const)] : [];
  return (
    <div className="radial-backdrop" onClick={closeIfDeliberate} onContextMenu={(e) => e.preventDefault()}>
      <div className="radial" style={{ left: layout.cx, top: layout.cy, transform: `scale(${layout.scale})` }} role="menu" aria-label={t('objects.menu')} onClick={(e) => e.stopPropagation()}>
        {links.length > 0 && (
          <svg className="radial-links" aria-hidden>
            {links.map(([a, b], i) => {
              // Du bord d'un hexagone au bord de l'autre (36 px du centre).
              const d = Math.hypot(b.x - a.x, b.y - a.y);
              const [ux, uy] = [((b.x - a.x) / d) * 36, ((b.y - a.y) / d) * 36];
              return <line key={i} x1={a.x + ux} y1={a.y + uy} x2={b.x - ux} y2={b.y - uy} />;
            })}
          </svg>
        )}
        <button className="radial-center" aria-label={t('common.close')} onClick={onClose}><Hexagon />✕</button>
        {items.map((item, i) => button(item, layout.items[i]!))}
        {children.map((item, i) => button(item, layout.children[i]!, true))}
      </div>
    </div>
  );
}
