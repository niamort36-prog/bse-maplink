import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MARKER_AFFILIATIONS } from '@bse/shared';
import { AFFILIATION_COLOR, PALETTE, ShareField } from './ObjectForm';
import type { ManyChange } from './many';

interface Props {
  count: number;
  teammates: Array<{ id: string; name: string }>;
  hasUnit: boolean;
  orgaTeams?: Array<{ id: string; name: string }>;
  onSubmit: (c: ManyChange) => void;
  onCancel: () => void;
}

/** Modifier plusieurs objets d'un coup (D168) : rien n'est coché au départ, ce qu'on ne touche pas ne change pas. */
export function ManyForm({ count, onSubmit, onCancel, ...share }: Props) {
  const { t } = useTranslation();
  const [c, setC] = useState<ManyChange>({});
  return (
    <form
      className="player-panel object-form"
      aria-label={t('objects.many.editTitle', { n: count })}
      onSubmit={(e) => {
        e.preventDefault();
        if (c.share?.shareScope === 'team' && share.orgaTeams && !c.share.teamId) return;
        onSubmit(c);
      }}
    >
      <strong>{t('objects.many.editTitle', { n: count })}</strong>
      <p className="hint">{t('objects.many.editHint')}</p>
      <div className="field">
        <span className="field-label">{t('objects.faction')}</span>
        <div className="choice-row" role="group" aria-label={t('objects.faction')}>
          {MARKER_AFFILIATIONS.map((a) => (
            <button key={a} type="button" aria-pressed={c.affiliation === a} className="btn choice" style={{ borderColor: AFFILIATION_COLOR[a] }} onClick={() => setC({ ...c, affiliation: c.affiliation === a ? undefined : a })}>
              {t(`objects.affiliation.${a}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="field-label">{t('objects.color')}</span>
        <div className="choice-row" role="group" aria-label={t('objects.color')}>
          {PALETTE.map((p) => (
            <button key={p} type="button" aria-label={p} aria-pressed={c.color === p} className="color-dot" style={{ background: p }} onClick={() => setC({ ...c, color: c.color === p ? undefined : p })} />
          ))}
        </div>
      </div>
      <ShareField value={c.share ?? null} onChange={(v) => setC({ ...c, share: v ?? undefined })} {...share} />
      <div className="row-actions">
        <button type="submit" className="btn btn-primary" disabled={!c.color && !c.affiliation && !c.share}>{t('common.save')}</button>
        <button type="button" className="btn" onClick={onCancel}>{t('common.cancel')}</button>
      </div>
    </form>
  );
}
