import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ORGA_ALERT_PREFIX } from '@bse/shared';

const KINDS = ['injury', 'danger', 'cheat', 'other'] as const;

/** Prévenir l'orga d'un vrai problème (D163) : part dans le canal orga, la console la montre à part. */
export function OrgaAlertPanel({ hasPosition, onSend, onClose }: { hasPosition: boolean; onSend: (body: string, withPosition: boolean) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [kind, setKind] = useState<(typeof KINDS)[number] | null>(null);
  const [detail, setDetail] = useState('');
  const [withPosition, setWithPosition] = useState(true);
  return (
    <form
      className="player-panel stack orga-alert-form"
      role="dialog"
      aria-label={t('orgaAlert.title')}
      onSubmit={(e) => {
        e.preventDefault();
        if (kind) onSend([`${ORGA_ALERT_PREFIX} ${t(`orgaAlert.kinds.${kind}`)}`, detail.trim()].filter(Boolean).join(' : '), withPosition && hasPosition);
      }}
    >
      <div className="topbar">
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('orgaAlert.title')}</h2>
        <button type="button" className="btn btn-icon" aria-label={t('common.close')} onClick={onClose}>✕</button>
      </div>
      <p style={{ margin: 0 }}><strong>{t('orgaAlert.emergency')}</strong></p>
      <div className="choice-row" role="radiogroup" aria-label={t('orgaAlert.title')}>
        {KINDS.map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} className="btn choice" onClick={() => setKind(k)}>{t(`orgaAlert.kinds.${k}`)}</button>
        ))}
      </div>
      <div className="field">
        <input value={detail} maxLength={300} placeholder={t('orgaAlert.detail')} aria-label={t('orgaAlert.detail')} onChange={(e) => setDetail(e.target.value)} />
      </div>
      <label className="check">
        <input type="checkbox" checked={withPosition && hasPosition} disabled={!hasPosition} onChange={(e) => setWithPosition(e.target.checked)} />
        {t(hasPosition ? 'orgaAlert.position' : 'chat.noPosition')}
      </label>
      <button className="btn btn-danger btn-block" disabled={!kind}>{t('orgaAlert.send')}</button>
    </form>
  );
}
