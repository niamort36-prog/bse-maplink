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
  /** Mon grade peut le lancer. */
  allowed: boolean;
  /** Lançable tout de suite. */
  ready: boolean;
}

/**
 * Solde de l'équipe, prix et disponibilité des perks. Bouton « Économie » (D163), ou « Perks » (D167) avec `onPick` :
 * chaque perk est alors un bouton, le joueur touche ensuite la carte.
 */
export function EconomyPanel({ points, perks, running, onPick, onClose }: { points: number | null; perks: PerkOffer[]; running: boolean; onPick?: (id: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const title = t(onPick ? 'perks.title' : 'economy.title');
  const line = (p: PerkOffer) => (
    <>
      <span><Icon name={perkIcon(p.id)} /> {t(`perks.ids.${p.id}`)}</span>
      <span className="data">
        {p.cost !== null && <strong style={{ color: points !== null && points < p.cost ? '#FF8A5C' : undefined }}>{t('command.cost', { n: p.cost })} · </strong>}
        {onPick && !p.allowed ? t('perks.notAllowed') : p.wait > 0 ? t('economy.ready', { t: mmss(p.wait) }) : p.left === null ? t('economy.unlimited') : t('economy.left', { count: p.left })}
      </span>
    </>
  );
  return (
    <div className="player-panel" role="dialog" aria-label={title}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{title}</h2>
        <button className="btn btn-icon" aria-label={t('common.close')} onClick={onClose}>✕</button>
      </div>
      <ul className="rows">
        {points !== null && <li className="row"><strong>{t('economy.balance')}</strong><strong className="data" style={{ color: 'var(--gold)' }}>{points} {t('command.short')}</strong></li>}
        {perks.map((p) =>
          onPick ? (
            <li key={p.id}><button className="btn perk-pick" disabled={!p.ready} onClick={() => onPick(p.id)}>{line(p)}</button></li>
          ) : (
            <li key={p.id} className="row">{line(p)}</li>
          ),
        )}
      </ul>
      <p className="hint">{t(!perks.length ? 'economy.none' : !onPick ? 'economy.how' : running ? 'perks.pick' : 'perks.notRunning')}</p>
    </div>
  );
}
