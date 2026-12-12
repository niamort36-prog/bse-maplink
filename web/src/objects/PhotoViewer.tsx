import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ShownObject } from './outbox';
import { downloadPhoto, photoUrl } from './photos';
import { hhmm } from './render';
import { Icon } from '../ui/Icon';

/** Photo agrandie (D64) : image pleine taille, auteur et heure, téléchargement, actions de l'objet. */
export function PhotoViewer({ object, onClose, onActions }: { object: ShownObject; onClose: () => void; onActions: () => void }) {
  const { t } = useTranslation();
  const photoId = object.style.photoId;
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    setUrl(null);
    setFailed(false);
    if (!photoId) return setFailed(true);
    // La vignette d'abord (déjà là), puis l'image entière.
    void photoUrl(object.gameId, photoId, 'thumb').then((u) => alive && u && setUrl((cur) => cur ?? u));
    void photoUrl(object.gameId, photoId, 'full').then((u) => {
      if (!alive) return;
      if (u) setUrl(u);
      else setFailed(true);
    });
    return () => {
      alive = false;
    };
  }, [object.gameId, photoId]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);

  return (
    <div className="photo-viewer" role="dialog" aria-modal aria-label={object.label || t('objects.photo')} onClick={onClose}>
      <div className="photo-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <div className="photo-viewer-title">
          <strong style={{ borderLeftColor: object.style.color }}>{object.label || t('objects.photo')}</strong>
          <span className="dim data">{object.ownerName} · {hhmm(object.createdAt)}</span>
        </div>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <div className="photo-viewer-image">
        {url ? <img src={url} alt={object.label} onClick={(e) => e.stopPropagation()} /> : <span className="hint">{failed ? t('objects.photoMissing') : t('common.loading')}</span>}
      </div>
      {object.comment && <p className="photo-viewer-comment" onClick={(e) => e.stopPropagation()}>{object.comment}</p>}
      <div className="photo-viewer-actions" onClick={(e) => e.stopPropagation()}>
        <button className="btn btn-primary" disabled={!photoId || failed} onClick={() => photoId && void downloadPhoto(object.gameId, photoId, object.label)}>
          <Icon name="download" /> {t('objects.photoDownload')}
        </button>
        <button className="btn" onClick={onActions}>{t('objects.photoActions')}</button>
      </div>
    </div>
  );
}
