import './drones.css';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Drone } from '@bse/shared';
import { api, apiBase, type Identity } from '../api/client';
import { Icon } from '../ui/Icon';

type Status = 'waiting' | 'loading' | 'playing' | 'error';

/**
 * Vidéo en direct d'un drone (D65), dans la moitié de l'écran. Le HLS se lit
 * avec hls.js (chargé à l'ouverture), le lecteur natif en repli.
 */
export function DroneVideo({ gameId, drone, as, onClose }: { gameId: string; drone: Drone; as: Identity; onClose: () => void }) {
  const { t } = useTranslation();
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>(drone.videoLive ? 'loading' : 'waiting');
  const [muted, setMuted] = useState(true);
  // Plein écran de l'app, pas du navigateur : l'iPhone le refuse hors de son propre lecteur, et les alertes doivent rester visibles.
  const [full, setFull] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!el || !drone.videoLive) {
      setStatus('waiting');
      return;
    }
    let destroyed = false;
    let hls: { destroy: () => void } | null = null;
    setStatus('loading');
    void (async () => {
      try {
        const { hlsUrl } = await api<{ hlsUrl: string }>(`/games/${gameId}/drones/${drone.id}/video`, { as });
        if (destroyed) return;
        const url = `${apiBase()}${hlsUrl}`;
        // hls.js d'abord : Chrome annonce un HLS natif (« maybe ») qui ne lit pas le
        // HLS basse latence. Le lecteur natif ne sert qu'aux iPhone sans MSE.
        const { default: Hls } = await import('hls.js');
        if (destroyed) return;
        if (!Hls.isSupported()) {
          if (!el.canPlayType('application/vnd.apple.mpegurl')) return setStatus('error');
          el.src = url;
        } else {
          const h = new Hls({ lowLatencyMode: true });
          h.on(Hls.Events.ERROR, (_e, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) h.recoverMediaError();
            else setStatus('error');
          });
          h.loadSource(url);
          h.attachMedia(el);
          hls = h;
        }
        await el.play().catch(() => {});
      } catch {
        if (!destroyed) setStatus('error');
      }
    })();
    return () => {
      destroyed = true;
      hls?.destroy();
      el.removeAttribute('src');
      el.load();
    };
  }, [gameId, drone.id, drone.videoLive, as]);

  return (
    <section className={`drone-video${full ? ' full' : ''}`} aria-label={t('drones.videoOf', { name: drone.name })}>
      <video
        ref={video}
        muted={muted}
        playsInline
        autoPlay
        onPlaying={() => setStatus('playing')}
        onWaiting={() => setStatus((s) => (s === 'playing' ? 'loading' : s))}
      />
      {status !== 'playing' && (
        <div className="drone-video-status">
          <Icon name="video" size={28} />
          <span>{t(`drones.videoStatus.${status}`)}</span>
        </div>
      )}
      <div className="drone-video-bar">
        <span className="drone-video-name">
          {drone.videoLive && <span className="live-dot" aria-hidden />}
          {drone.name}
        </span>
        <span className="row-actions">
          <button className="btn btn-icon" onClick={() => setMuted((m) => !m)} aria-label={muted ? t('drones.unmute') : t('drones.mute')} aria-pressed={!muted}>
            <Icon name={muted ? 'muted' : 'sound'} />
          </button>
          <button className="btn btn-icon" onClick={() => setFull((f) => !f)} aria-label={t('drones.fullscreen')} aria-pressed={full}>
            <Icon name="fullscreen" />
          </button>
          <button className="btn btn-icon" onClick={onClose} aria-label={t('drones.closeVideo')}>✕</button>
        </span>
      </div>
    </section>
  );
}
