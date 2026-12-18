import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Mission } from '@bse/shared';
import { photoUrl } from '../objects/photos';
import { hhmm } from '../objects/render';
import { Icon } from '../ui/Icon';

/** Vignette d'une photo de mission ; un toucher l'ouvre en plein écran. */
export function MissionPhoto({ gameId, photoId, onOpen }: { gameId: string; photoId: string; onOpen: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void photoUrl(gameId, photoId, 'thumb').then((u) => alive && setUrl(u));
    return () => {
      alive = false;
    };
  }, [gameId, photoId]);
  return (
    <button type="button" className="mission-photo" onClick={onOpen} aria-label={t('missions.openPhoto')}>
      {url ? <img src={url} alt="" /> : <Icon name="camera" />}
    </button>
  );
}

/** Photo en plein écran (même présentation que les photos de la carte). */
export function MissionPhotoViewer({ gameId, photoId, title, onClose }: { gameId: string; photoId: string; title: string; onClose: () => void }) {
  const { t } = useTranslation();
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void photoUrl(gameId, photoId, 'thumb').then((u) => alive && u && setUrl((cur) => cur ?? u));
    void photoUrl(gameId, photoId, 'full').then((u) => alive && u && setUrl(u));
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => {
      alive = false;
      window.removeEventListener('keydown', key);
    };
  }, [gameId, photoId, onClose]);
  return (
    <div className="photo-viewer" role="dialog" aria-modal aria-label={title} onClick={onClose}>
      <div className="photo-viewer-bar" onClick={(e) => e.stopPropagation()}>
        <div className="photo-viewer-title"><strong>{title}</strong></div>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <div className="photo-viewer-image">{url ? <img src={url} alt={title} onClick={(e) => e.stopPropagation()} /> : <span className="hint">{t('common.loading')}</span>}</div>
    </div>
  );
}

/**
 * Mission épinglée en haut du chat (D94) : titre, puis au toucher la description,
 * les objectifs, les photos et le point sur la carte. « Bien reçu » accuse réception.
 */
export function MissionCard({
  mission,
  me,
  onAck,
  onLocate,
}: {
  mission: Mission;
  me: string | null;
  onAck?: () => void;
  onLocate?: (lon: number, lat: number) => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const mine = mission.recipients.find((r) => r.membershipId === me);
  const toAck = mine && !mine.ackAt && mission.status === 'assigned';
  const acks = mission.recipients.filter((r) => r.ackAt).length;
  return (
    <div className={`mission-card mission-${mission.status}${toAck ? ' mission-new' : ''}`}>
      <button type="button" className="mission-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="flag" />
        <span className="mission-title">
          <span className="mission-kicker">{t(`missions.status.${mission.status}`)}{mission.assignedAt ? ` · ${hhmm(mission.assignedAt)}` : ''}</span>
          <strong>{mission.title}</strong>
        </span>
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="mission-body">
          {mission.description && <p className="mission-desc">{mission.description}</p>}
          {mission.objectives.length > 0 && (
            <ol className="mission-objectives">
              {mission.objectives.map((o, i) => <li key={i}>{o}</li>)}
            </ol>
          )}
          {mission.photoIds.length > 0 && (
            <div className="mission-photos">
              {mission.photoIds.map((id) => <MissionPhoto key={id} gameId={mission.gameId} photoId={id} onOpen={() => setPhoto(id)} />)}
            </div>
          )}
          {mission.position && onLocate && (
            <button type="button" className="link-button" onClick={() => onLocate(mission.position![0], mission.position![1])}>
              <Icon name="pin" /> {t('missions.showOnMap')}
            </button>
          )}
          <p className="dim mission-acks">{t('missions.acks', { count: acks, total: mission.recipients.length })}</p>
        </div>
      )}
      {toAck && onAck && (
        <button type="button" className="btn btn-primary mission-ack" onClick={onAck}>{t('missions.ack')}</button>
      )}
      {photo && <MissionPhotoViewer gameId={mission.gameId} photoId={photo} title={mission.title} onClose={() => setPhoto(null)} />}
    </div>
  );
}
