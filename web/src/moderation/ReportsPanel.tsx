import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ContentReport } from '@bse/shared';
import { hhmm } from '../objects/render';
import { errorMessage } from '../ui/errors';

interface Props {
  reports: ContentReport[];
  resolve: (id: string, action: 'removed' | 'player_removed' | 'dismissed') => Promise<void>;
  canAct: boolean;
}

/** Console (D108) : signalements des joueurs, à traiter (retirer le contenu, retirer le joueur, classer). */
export function ReportsPanel({ reports, resolve, canAct }: Props) {
  const { t, i18n } = useTranslation();
  const [error, setError] = useState<string | null>(null);
  const act = (r: ContentReport, action: 'removed' | 'player_removed' | 'dismissed') => {
    if (action === 'player_removed' && !window.confirm(t('moderation.console.confirmRemovePlayer', { name: r.targetName ?? '?' }))) return;
    setError(null);
    resolve(r.id, action).catch((err: unknown) => setError(errorMessage(err, t, i18n.language)));
  };
  return (
    <section className="panel stack" aria-label={t('moderation.console.title')}>
      {error && <p className="error" role="alert">{error}</p>}
      {reports.length === 0 && <p className="dim">{t('moderation.console.none')}</p>}
      <ul className="rows">
        {reports.map((r) => (
          <li key={r.id} className="report-item stack" data-open={!r.resolvedAt || undefined}>
            <div>
              <strong>{t(`moderation.console.kind.${r.kind}`)}</strong> · {t(`moderation.reasons.${r.reason}`)}{' '}
              <span className="dim">{t('moderation.console.by', { name: r.reporterName })} · <span className="data">{hhmm(r.createdAt)}</span></span>
            </div>
            {r.excerpt && <blockquote className="report-excerpt">{r.excerpt}</blockquote>}
            {r.comment && <div className="dim">« {r.comment} »</div>}
            {r.targetName && <div className="dim">{t('moderation.console.author', { name: r.targetName })}</div>}
            {r.resolvedAt ? (
              <div className="dim">{t(`moderation.console.actions.${r.action ?? 'dismissed'}`)} · <span className="data">{hhmm(r.resolvedAt)}</span></div>
            ) : (
              canAct && (
                <div className="row" style={{ flexWrap: 'wrap', gap: '0.4rem' }}>
                  {r.kind !== 'player' && <button className="btn" onClick={() => act(r, 'removed')}>{t('moderation.console.remove')}</button>}
                  {r.targetMembershipId && <button className="btn btn-danger" onClick={() => act(r, 'player_removed')}>{t('moderation.console.removePlayer')}</button>}
                  <button className="btn" onClick={() => act(r, 'dismissed')}>{t('moderation.console.dismiss')}</button>
                </div>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
