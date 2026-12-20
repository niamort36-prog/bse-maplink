import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { REPORT_REASONS, type ReportKind, type ReportReason } from '@bse/shared';
import { api, type Identity } from '../api/client';
import { errorMessage } from '../ui/errors';
import { setBlocked, useBlocked } from './blocks';

interface Props {
  gameId: string;
  kind: ReportKind;
  targetId: string;
  /** Auteur du contenu : permet de le bloquer sur cet appareil. */
  author: { membershipId: string; name: string } | null;
  onDone: () => void;
  /** Session qui signale : le joueur (par défaut) ou l'orga. */
  as?: Identity;
}

/**
 * Signaler un contenu à l'organisation et, au choix, bloquer son auteur (règle Apple 1.2, D108).
 * Formulaire en ligne, sous le contenu concerné : tient dans une fenêtre du joueur.
 */
export function ReportForm({ gameId, kind, targetId, author, onDone, as = 'player' }: Props) {
  const { t, i18n } = useTranslation();
  const blocked = useBlocked(gameId);
  const [reason, setReason] = useState<ReportReason>('offensive');
  const [comment, setComment] = useState('');
  const [block, setBlock] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const isBlocked = author ? blocked.includes(author.membershipId) : false;

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      await api(`/games/${gameId}/reports`, { method: 'POST', as, body: { kind, targetId, reason, comment } });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    } finally {
      setBusy(false);
    }
  };

  if (sent) {
    return (
      <div className="report-form" role="status">
        <p>{t('moderation.sent')}</p>
        <button
          className="btn"
          onClick={() => {
            // Bloqué à la fermeture : sinon le contenu (et cette confirmation) disparaît aussitôt.
            if (author && block) setBlocked(gameId, author.membershipId, true);
            onDone();
          }}
        >
          {t('common.close')}
        </button>
      </div>
    );
  }

  return (
    <div className="report-form stack">
      <strong>{t(`moderation.title.${kind}`)}</strong>
      <label className="field">
        <span className="field-label">{t('moderation.reason')}</span>
        <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)}>
          {REPORT_REASONS.map((r) => <option key={r} value={r}>{t(`moderation.reasons.${r}`)}</option>)}
        </select>
      </label>
      <label className="field">
        <span className="field-label">{t('moderation.comment')}</span>
        <input type="text" maxLength={300} value={comment} onChange={(e) => setComment(e.target.value)} />
      </label>
      {author && !isBlocked && (
        <label className="check">
          <input type="checkbox" checked={block} onChange={(e) => setBlock(e.target.checked)} />
          {t('moderation.alsoBlock', { name: author.name })}
        </label>
      )}
      {author && isBlocked && (
        <button className="link-button" onClick={() => setBlocked(gameId, author.membershipId, false)}>{t('moderation.unblock', { name: author.name })}</button>
      )}
      {error && <p className="error">{error}</p>}
      <div className="row">
        <button className="btn btn-primary" disabled={busy} onClick={() => void send()}>{t('moderation.send')}</button>
        <button className="btn" onClick={onDone}>{t('common.cancel')}</button>
      </div>
      <p className="hint">{t('moderation.hint')}</p>
    </div>
  );
}
