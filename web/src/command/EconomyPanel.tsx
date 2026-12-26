import { useTranslation } from 'react-i18next';
import { mmss } from '../perks/PerkBar';
import { Icon, perkIcon } from '../ui/Icon';

export interface PerkOffer {
  id: string;
  /** null : sans limite. */
  left: number | null;
  /** Recharge restante, en ms. */
  wait: number;
  /** null : pas d'économie dans cette partie. */
  cost: number | null;
}

/** Bouton « Économie » du joueur (D163) : solde de l'équipe, prix et disponibilité des perks. On les lance depuis la carte. */
export function EconomyPanel({ points, perks, onClose }: { points: number | null; perks: PerkOffer[]; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="player-panel" role="dialog" aria-label={t('economy.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('economy.title')}</h2>
        <button className="btn btn-icon" aria-label={t('common.close')} onClick={onClose}>✕</button>
      </div>
      <ul className="rows">
        {points !== null && <li className="row"><strong>{t('economy.balance')}</strong><strong className="data" style={{ color: 'var(--gold)' }}>{points} {t('command.short')}</strong></li>}
        {perks.map((p) => (
          <li key={p.id} className="row">
            <span><Icon name={perkIcon(p.id)} /> {t(`perks.ids.${p.id}`)}</span>
            <span className="data">
              {p.cost !== null && <strong style={{ color: points !== null && points < p.cost ? '#FF8A5C' : undefined }}>{t('command.cost', { n: p.cost })} · </strong>}
              {p.wait > 0 ? t('economy.ready', { t: mmss(p.wait) }) : p.left === null ? t('economy.unlimited') : t('economy.left', { count: p.left })}
            </span>
          </li>
        ))}
      </ul>
      <p className="hint">{t(perks.length ? 'economy.how' : 'economy.none')}</p>
    </div>
  );
}
