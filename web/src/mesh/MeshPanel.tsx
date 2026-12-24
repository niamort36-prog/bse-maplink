import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { meshSupported } from '../platform/meshRadio';
import { isNative } from '../platform/native';
import { Icon } from '../ui/Icon';
import { MeshLogo } from './MeshLogo';
import { connectMesh, disconnectMesh, useMeshSettings, useMeshState } from './meshSession';

const INTERVALS = [30, 60, 120, 300, 600];

/**
 * Fenêtre Meshtastic du menu (D73) : relier un module LoRa en Bluetooth, voir
 * ce qu'il fait passer, régler l'émission. La liaison reste ouverte quand on
 * ferme la fenêtre.
 */
export function MeshPanel({ hasKey, onClose }: { hasKey: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const s = useMeshState();
  const settings = useMeshSettings();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const supported = meshSupported();
  const ago = s.lastHeardAt ? Math.max(0, Math.round((now - s.lastHeardAt) / 1000)) : null;

  return (
    <div className="player-panel stack" role="dialog" aria-label={t('mesh.title')}>
      <div className="topbar">
        <h2 style={{ margin: 0, color: 'var(--gold)', display: 'flex', alignItems: 'center', gap: 8 }}>
          <MeshLogo size={32} /> {t('mesh.title')}
        </h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <p className="hint" style={{ margin: 0 }}>{t('mesh.intro')}</p>
      {!supported && <p className="hint">{t(isNative ? 'mesh.unsupportedApp' : 'mesh.unsupported')}</p>}
      {!hasKey && <p className="hint">{t('mesh.noKey')}</p>}

      {s.status === 'on' ? (
        <>
          <p style={{ margin: 0 }}>
            <span className="live-dot" style={{ background: "var(--ok, #3DDC97)" }} /> {t('mesh.connected', { name: s.device })}
          </p>
          <div className="data" style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: '2px 12px' }}>
            <span>{t('mesh.nodes')}</span><span>{s.nodes}</span>
            <span>{t('mesh.sent')}</span><span>{s.sent}</span>
            <span>{t('mesh.heard')}</span><span>{s.heard}{ago !== null ? ` · ${t('mesh.ago', { s: ago })}` : ''}</span>
            <span>{t('mesh.relayed')}</span><span>{s.relayed}</span>
          </div>
          <button className="btn" onClick={() => void disconnectMesh()}>{t('mesh.disconnect')}</button>
        </>
      ) : (
        <button className="btn btn-primary" disabled={!supported || s.status === 'connecting'} onClick={() => void connectMesh()}>
          <Icon name="mesh" /> {s.status === 'connecting' ? t('mesh.connecting') : t('mesh.connect')}
        </button>
      )}
      {s.error && <p className="hint" role="alert">{s.error === 'lost' ? t('mesh.lost') : t('mesh.error', { message: s.error })}</p>}

      <details className="fold">
        <summary>{t('mesh.settings')}</summary>
        <div className="stack">
          <label className="field-row">
            <input type="checkbox" checked={settings.share} onChange={(e) => settings.set({ share: e.target.checked })} /> {t('mesh.share')}
          </label>
          <label className="field">
            <span>{t('mesh.interval')}</span>
            <select value={settings.intervalSec} disabled={!settings.share} onChange={(e) => settings.set({ intervalSec: Number(e.target.value) })}>
              {INTERVALS.map((v) => (
                <option key={v} value={v}>{v < 60 ? t('mesh.seconds', { n: v }) : t('mesh.minutes', { n: v / 60 })}</option>
              ))}
            </select>
          </label>
          <p className="hint" style={{ margin: 0 }}>{t('mesh.intervalHint')}</p>
          <label className="field-row">
            <input type="checkbox" checked={settings.relay} onChange={(e) => settings.set({ relay: e.target.checked })} /> {t('mesh.relay')}
          </label>
        </div>
      </details>
      <p className="hint">{t('mesh.trademark')}</p>
    </div>
  );
}
