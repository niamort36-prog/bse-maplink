import './drones.css';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { DRONE_BRANDS, DRONE_STALE_MS, type Drone, type DroneBrand, type DroneSetup } from '@bse/shared';
import { api } from '../api/client';
import { errorMessage } from '../ui/errors';
import { Icon } from '../ui/Icon';
import { mmss } from '../perks/PerkBar';

/** Page que la radiocommande ouvre dans DJI Pilot 2 (même app, servie avec le front). */
export const pilotPageUrl = () => `${window.location.origin}${import.meta.env.BASE_URL}drone`;

interface Props {
  gameId: string;
  myMembershipId: string;
  drones: Drone[];
  canAdd: boolean;
  onWatch: (id: string) => void;
  onCenter: (d: Drone) => void;
  onClose: () => void;
}

/** Fenêtre « Drones » (D65) : drones de l'équipe, ajout, réglages du pilote. */
export function DronesPanel({ gameId, myMembershipId, drones, canAdd, onWatch, onCenter, onClose }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<{ kind: 'list' } | { kind: 'add' } | { kind: 'setup'; id: string }>({ kind: 'list' });

  if (view.kind === 'add') return <AddDrone gameId={gameId} onBack={() => setView({ kind: 'list' })} onAdded={(id) => setView({ kind: 'setup', id })} onClose={onClose} />;
  if (view.kind === 'setup') return <DroneSetupView gameId={gameId} droneId={view.id} onBack={() => setView({ kind: 'list' })} onClose={onClose} />;

  return (
    <div className="player-panel" role="dialog" aria-label={t('drones.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('drones.title')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {drones.length === 0 && <p className="hint">{t('drones.none')}</p>}
      <ul className="rows drone-list">
        {drones.map((d) => {
          const stale = !d.position || Date.now() - new Date(d.position.seenAt).getTime() > DRONE_STALE_MS;
          return (
            <li key={d.id} className="drone-row">
              <div className="drone-row-head">
                <Icon name="drone" />
                <strong>{d.name}</strong>
                <span className="dim">{t(`drones.brands.${d.brand}`)} · {d.ownerName}</span>
              </div>
              <div className="drone-badges">
                <span className={`badge ${d.position && !stale ? 'badge-ok' : ''}`}>{d.position ? (stale ? t('drones.positionLost') : t('drones.positionLive')) : t('drones.positionNone')}</span>
                <span className={`badge ${d.videoLive ? 'badge-live' : ''}`}>{d.videoLive ? t('drones.videoLive') : t('drones.videoOff')}</span>
              </div>
              <div className="row-actions">
                <button className="btn btn-primary" onClick={() => onWatch(d.id)}>
                  <Icon name="video" /> {t('drones.watch')}
                </button>
                {d.position && <button className="btn" onClick={() => onCenter(d)}>{t('drones.center')}</button>}
                {d.ownerMembershipId === myMembershipId && <button className="btn" onClick={() => setView({ kind: 'setup', id: d.id })}>{t('drones.setup')}</button>}
              </div>
            </li>
          );
        })}
      </ul>
      {canAdd && (
        <div className="row-actions" style={{ marginTop: '0.75rem' }}>
          <button className="btn btn-primary" onClick={() => setView({ kind: 'add' })}>+ {t('drones.add')}</button>
        </div>
      )}
    </div>
  );
}

function AddDrone({ gameId, onBack, onAdded, onClose }: { gameId: string; onBack: () => void; onAdded: (id: string) => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [name, setName] = useState('');
  const [brand, setBrand] = useState<DroneBrand>('dji');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="player-panel"
      aria-label={t('drones.add')}
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
          const d = await api<Drone>(`/games/${gameId}/drones`, { as: 'player', method: 'POST', body: { name: name.trim(), brand } });
          onAdded(d.id);
        } catch (err) {
          setError(errorMessage(err, t, i18n.language));
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <button type="button" className="btn" onClick={onBack}>← {t('common.back')}</button>
        <button type="button" className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <div className="field">
        <span className="field-label">{t('drones.brand')}</span>
        <div className="brand-choice" role="radiogroup">
          {DRONE_BRANDS.map((b) => (
            <button key={b} type="button" role="radio" aria-checked={brand === b} className="brand-card" onClick={() => setBrand(b)}>
              <strong>{t(`drones.brands.${b}`)}</strong>
              <span className="dim">{t(`drones.brandHint.${b}`)}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label htmlFor="drone-name">{t('drones.name')}</label>
        <input id="drone-name" required maxLength={40} value={name} placeholder={t('drones.namePlaceholder')} onChange={(e) => setName(e.target.value)} />
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row-actions">
        <button type="submit" className="btn btn-primary" disabled={busy || !name.trim()}>{t('drones.add')}</button>
      </div>
    </form>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-row">
      <span className="field-label">{label}</span>
      <code className="data">{value}</code>
      <button
        type="button"
        className="btn"
        onClick={() => {
          void navigator.clipboard?.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          });
        }}
      >
        <Icon name="copy" /> {copied ? t('drones.copied') : t('drones.copy')}
      </button>
    </div>
  );
}

function DroneSetupView({ gameId, droneId, onBack, onClose }: { gameId: string; droneId: string; onBack: () => void; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const [setup, setSetup] = useState<DroneSetup | null>(null);
  const [tab, setTab] = useState<'position' | 'video'>('position');
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<DroneSetup>(`/games/${gameId}/drones/${droneId}/setup`, { as: 'player' })
      .then((s) => {
        setSetup(s);
        // Sans position possible, on ouvre directement la vidéo.
        if (s.drone.brand !== 'dji') setTab('video');
      })
      .catch((err) => setError(errorMessage(err, t, i18n.language)));
  }, [gameId, droneId, t, i18n.language]);
  useEffect(() => {
    if (!code) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [code]);

  const newCode = async () => {
    setError(null);
    try {
      setCode(await api(`/games/${gameId}/drones/${droneId}/pair-code`, { as: 'player', method: 'POST' }));
      setNow(Date.now());
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };
  const remove = async () => {
    if (!confirm(t('drones.removeConfirm'))) return;
    await api(`/games/${gameId}/drones/${droneId}`, { as: 'player', method: 'DELETE' }).catch(() => {});
    onBack();
  };

  const left = code ? Math.max(0, new Date(code.expiresAt).getTime() - now) : 0;
  const d = setup?.drone;
  return (
    <div className="player-panel drone-setup" role="dialog" aria-label={d?.name ?? t('drones.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <button className="btn" onClick={onBack}>← {t('common.back')}</button>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{d?.name}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!setup ? (
        !error && <p className="dim">{t('common.loading')}</p>
      ) : (
        <>
          <div className="seg-tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'position'} onClick={() => setTab('position')}>{t('drones.tabPosition')}</button>
            <button role="tab" aria-selected={tab === 'video'} onClick={() => setTab('video')}>
              <Icon name="video" /> {t('drones.tabVideo')}
            </button>
          </div>

          {tab === 'position' && setup.drone.brand === 'dji' && (
            <section className="drone-guide">
              <p className="drone-guide-title">{t('drones.pilot2Title')}</p>
              {!setup.djiPilotReady ? (
                <p className="hint">{t('drones.pilot2Unavailable')}</p>
              ) : (
                <>
                  <div className="pair-code">
                    {code && left > 0 ? (
                      <>
                        <span className="field-label">{t('drones.codeFor')}</span>
                        <strong className="data">{code.code.slice(0, 3)} {code.code.slice(3)}</strong>
                        <span className="dim">{t('drones.codeValid', { time: mmss(left) })}</span>
                        <CopyRow label="" value={code.code} />
                      </>
                    ) : (
                      <button className="btn btn-primary" onClick={() => void newCode()}>{setup.drone.linked ? t('drones.newCode') : t('drones.getCode')}</button>
                    )}
                  </div>
                  {setup.drone.linked && <p className="hint">{t('drones.alreadyLinked')}</p>}
                  <ol className="steps">
                    <li>{t('drones.pilotStep1')}</li>
                    <li>{t('drones.pilotStep2')}</li>
                    <li>{t('drones.pilotStep3')} <code className="data">{pilotPageUrl()}</code></li>
                    <li>{t('drones.pilotStep4')}</li>
                    <li>{t('drones.pilotStep5')}</li>
                  </ol>
                </>
              )}
              <p className="field-label">{t('drones.worksWith')}</p>
              <p className="hint">{t('drones.pilot2Models')}</p>
              <p className="field-label">{t('drones.noPosition')}</p>
              <p className="hint">{t('drones.djiFlyNoPosition')}</p>
            </section>
          )}
          {tab === 'position' && setup.drone.brand !== 'dji' && (
            <section className="drone-guide">
              <p className="hint">{t(`drones.positionUnavailable.${setup.drone.brand}`)}</p>
              <button className="btn" onClick={() => setTab('video')}>{t('drones.tabVideo')} →</button>
            </section>
          )}

          {tab === 'video' && (
            <section className="drone-guide">
              <p className="drone-guide-title">{t('drones.videoTitle')}</p>
              <p className="hint">{t('drones.videoIntro')}</p>
              {setup.rtmpUrl && <CopyRow label={t('drones.rtmpUrl')} value={setup.rtmpUrl} />}
              <details className="fold">
                <summary>{t('drones.rtmpSplit')}</summary>
                {setup.rtmpServer && <CopyRow label={t('drones.rtmpServer')} value={setup.rtmpServer} />}
                <CopyRow label={t('drones.streamKey')} value={setup.streamKey} />
              </details>
              <ol className="steps">
                {(t(`drones.videoSteps.${setup.drone.brand}`, { returnObjects: true }) as string[]).map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ol>
              <p className="hint">{t('drones.videoKeySecret')}</p>
            </section>
          )}

          <div className="row-actions" style={{ marginTop: '0.75rem' }}>
            <button className="btn btn-danger" onClick={() => void remove()}>{t('drones.remove')}</button>
          </div>
        </>
      )}
    </div>
  );
}
