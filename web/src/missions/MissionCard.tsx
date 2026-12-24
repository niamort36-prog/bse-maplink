import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { currentPhase, MISSION_REPORT_MAX_PHOTOS, type Mission, type MissionReportInput } from '@bse/shared';
import { photoUrl, preparePhoto, uploadPhoto } from '../objects/photos';
import { zoneShape } from '../map/zonesLayer';
import { mmss } from '../perks/PerkBar';
import { useClock } from '../ui/useClock';
import { hhmm } from '../objects/render';
import { Icon } from '../ui/Icon';

/** Vignette d'une photo de mission ; un toucher l'ouvre en plein écran. */
export function MissionPhoto({ gameId, photoId, onOpen, label }: { gameId: string; photoId: string; onOpen: () => void; label?: string }) {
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
    <button type="button" className="mission-photo" onClick={onOpen} aria-label={label ?? t('missions.openPhoto')}>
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

/** Temps restant ; rien sans limite, figé quand la partie n'est pas en cours. */
export function MissionTimer({ mission, now }: { mission: Mission; now: number }) {
  if (mission.status !== 'assigned') return null;
  const left = mission.dueAt ? Date.parse(mission.dueAt) - now : mission.remainingMs;
  return left === null ? null : <span className="mission-timer" data-low={left < 120_000}>{mmss(left)}</span>;
}

export interface MissionActions {
  ack: (id: string) => void;
  phaseDone: (id: string, phaseId: string) => void;
  /** Vrai si le compte rendu est parti (sinon le texte reste à l'écran). */
  report: (id: string, body: MissionReportInput) => Promise<boolean>;
}

/**
 * Mission épinglée en haut du chat (D94) : titre, puis au toucher la description, les
 * phases reçues avec leurs photos, et le point sur la carte. « Bien reçu » accuse
 * réception ; le plus gradé des destinataires valide les phases et rend compte (D120).
 */
export function MissionCard({ mission, me, actions, onLocate, myPosition = null, canPhoto = true }: {
  mission: Mission;
  me: string | null;
  actions?: MissionActions;
  onLocate?: (lon: number, lat: number) => void;
  myPosition?: [number, number] | null;
  canPhoto?: boolean;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [photo, setPhoto] = useState<string | null>(null);
  const [reporting, setReporting] = useState(false);
  const now = useClock(mission.dueAt !== null);
  const mine = mission.recipients.find((r) => r.membershipId === me);
  const toAck = mine && !mine.ackAt && mission.status === 'assigned';
  const acks = mission.recipients.filter((r) => r.ackAt).length;
  const leader = !!me && mission.status === 'assigned' && mission.leaderIds.includes(me);
  const next = currentPhase(mission);
  const place = mission.position ?? (mission.area ? zoneShape(mission.area).anchor : null);
  const photos = (ids: string[]) => ids.length > 0 && <div className="mission-photos">{ids.map((id) => <MissionPhoto key={id} gameId={mission.gameId} photoId={id} onOpen={() => setPhoto(id)} />)}</div>;
  const reward = [mission.rewardScore && t('missions.rewardScore', { n: mission.rewardScore }), mission.rewardCommand && t('missions.rewardCommand', { n: mission.rewardCommand })].filter(Boolean).join(' · ');
  return (
    <div className={`mission-card mission-${mission.status}${toAck ? ' mission-new' : ''}`}>
      <button type="button" className="mission-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Icon name="flag" />
        <span className="mission-title">
          <span className="mission-kicker">{t(`missions.status.${mission.status}`)}{mission.assignedAt ? ` · ${hhmm(mission.assignedAt)}` : ''}</span>
          <strong>{mission.title}</strong>
          {!open && next && <span className="dim">{next.text}</span>}
        </span>
        <MissionTimer mission={mission} now={now} />
        <span aria-hidden>{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="mission-body">
          {mission.description && <p className="mission-desc">{mission.description}</p>}
          {photos(mission.photoIds)}
          {mission.phases.length > 0 && (
            <ol className="mission-phases">
              {mission.phases.map((p, i) => (
                <li key={p.id} data-done={!!p.doneAt}>
                  <span className="step-no">{p.doneAt ? <Icon name="check" /> : i + 1}</span>
                  <div>
                    <strong>{p.text}</strong>
                    {photos(p.photoIds)}
                    {leader && actions && !p.doneAt && (
                      <button type="button" className="btn" onClick={() => window.confirm(t('missions.confirmPhase', { text: p.text })) && actions.phaseDone(mission.id, p.id)}><Icon name="check" /> {t('missions.phaseDone')}</button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {next && <p className="dim mission-acks">{t(leader ? (mission.progressive ? 'missions.nextLeader' : 'missions.anyLeader') : 'missions.nextOther')}</p>}
          {place && onLocate && (
            <button type="button" className="link-button" onClick={() => onLocate(place[0], place[1])}>
              <Icon name="pin" /> {t('missions.showOnMap')}
            </button>
          )}
          {reward && <p className="dim mission-acks">{t('missions.reward')} : {reward}</p>}
          <p className="dim mission-acks">{t('missions.acks', { count: acks, total: mission.recipients.length })}</p>
          {mission.report && <p className="dim mission-acks">{t('missions.reportSent', { name: mission.report.name, time: hhmm(mission.report.at) })}</p>}
          {leader && actions && (reporting ? (
            <ReportForm gameId={mission.gameId} myPosition={myPosition} canPhoto={canPhoto} onClose={() => setReporting(false)} onSend={(body) => actions.report(mission.id, body)} />
          ) : (
            <button type="button" className={next ? 'btn' : 'btn btn-primary'} onClick={() => setReporting(true)}><Icon name="mail" /> {t('missions.reportOpen')}</button>
          ))}
        </div>
      )}
      {toAck && actions && (
        <button type="button" className="btn btn-primary mission-ack" onClick={() => actions.ack(mission.id)}>{t('missions.ack')}</button>
      )}
      {photo && <MissionPhotoViewer gameId={mission.gameId} photoId={photo} title={mission.title} onClose={() => setPhoto(null)} />}
    </div>
  );
}

/** Compte rendu à l'orga : texte, photos, position. */
function ReportForm({ gameId, myPosition, canPhoto, onSend, onClose }: { gameId: string; myPosition: [number, number] | null; canPhoto: boolean; onSend: (r: MissionReportInput) => Promise<boolean>; onClose: () => void }) {
  const { t } = useTranslation();
  const [text, setText] = useState('');
  const [photoIds, setPhotoIds] = useState<string[]>([]);
  const [withPosition, setWithPosition] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const work = async (fn: () => Promise<boolean>) => {
    setBusy(true);
    setFailed(!(await fn().catch(() => false)));
    setBusy(false);
  };
  const add = (files: FileList | null) => {
    const list = [...(files ?? [])].slice(0, MISSION_REPORT_MAX_PHOTOS - photoIds.length);
    void work(async () => {
      for (const f of list) {
        const id = crypto.randomUUID();
        await uploadPhoto(gameId, id, await preparePhoto(f));
        setPhotoIds((l) => [...l, id]);
      }
      return true;
    });
  };
  return (
    <div className="mission-report">
      <textarea rows={2} maxLength={500} aria-label={t('missions.report')} placeholder={t('missions.reportPlaceholder')} value={text} onChange={(e) => setText(e.target.value)} />
      {photoIds.length > 0 && <div className="mission-photos">{photoIds.map((id) => <MissionPhoto key={id} gameId={gameId} photoId={id} onOpen={() => setPhotoIds((l) => l.filter((x) => x !== id))} label={t('missions.removePhoto')} />)}</div>}
      {canPhoto && photoIds.length < MISSION_REPORT_MAX_PHOTOS && (
        <label className="btn"><Icon name="camera" /> {t('missions.addPhotos')}<input type="file" accept="image/*" multiple hidden disabled={busy} onChange={(e) => { add(e.target.files); e.target.value = ''; }} /></label>
      )}
      {myPosition && <label className="check"><input type="checkbox" checked={withPosition} onChange={(e) => setWithPosition(e.target.checked)} /> {t('missions.withPosition')}</label>}
      {failed && <p className="error" role="alert">{t('missions.sendFailed')}</p>}
      <div className="row-actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void work(async () => { const ok = await onSend({ text, photoIds, position: withPosition ? myPosition : null }); if (ok) onClose(); return ok; })}>{t('missions.reportSend')}</button>
        <button type="button" className="btn" onClick={onClose}>{t('common.cancel')}</button>
      </div>
    </div>
  );
}
