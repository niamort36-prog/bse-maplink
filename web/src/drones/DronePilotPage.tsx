import './drones.css';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { PairResult } from '@bse/shared';
import { api } from '../api/client';
import { errorMessage } from '../ui/errors';

/** Pont JavaScript de DJI Pilot 2 (DJI Cloud API), présent seulement dans sa page Open Platform. */
interface DjiBridge {
  platformVerifyLicense(appId: number, appKey: string, license: string): string;
  platformSetWorkspaceId(id: string): string;
  platformSetInformation(platformName: string, workspaceName: string, desc: string): string;
  platformLoadComponent(name: string, param: string): string;
  platformIsComponentLoaded?(name: string): string;
  thingGetConnectState?(): string;
}
declare global {
  interface Window {
    djiBridge?: DjiBridge;
    bseThingConnected?: (state: unknown) => void;
  }
}

const STORAGE = 'bse.pilotLink';
type Link = PairResult & { linkedAt: string };
type State = 'idle' | 'connecting' | 'connected' | 'failed';

/** Réponse du pont : `{ code: 0, data }` en JSON, ou une chaîne d'erreur. */
const bridgeOk = (raw: string) => {
  try {
    return (JSON.parse(raw) as { code?: number }).code === 0;
  } catch {
    return false;
  }
};

/** Branche la radiocommande : licence, espace de travail, puis le module MQTT (« thing »). */
function connect(link: Link, onState: (s: State, detail?: string) => void) {
  const bridge = window.djiBridge;
  if (!bridge) return onState('failed', 'noBridge');
  if (!link.dji) return onState('failed', 'noLicense');
  onState('connecting');
  if (!bridgeOk(bridge.platformVerifyLicense(Number(link.dji.appId), link.dji.appKey, link.dji.license))) return onState('failed', 'license');
  bridge.platformSetWorkspaceId(link.workspaceId);
  bridge.platformSetInformation(link.platformName, link.droneName, 'BSE MapLink');
  window.bseThingConnected = (state) => {
    const on = state === true || state === 'true' || (typeof state === 'object' && state !== null && (state as { connectState?: boolean }).connectState === true);
    onState(on ? 'connected' : 'connecting');
  };
  const ok = bridgeOk(
    bridge.platformLoadComponent('thing', JSON.stringify({ host: link.mqtt.host, connectCallback: 'bseThingConnected', username: link.mqtt.username, password: link.mqtt.password })),
  );
  if (!ok) onState('failed', 'thing');
}

/**
 * Page ouverte sur la radiocommande dans DJI Pilot 2 (Cloud Service → Open
 * Platform), D65. Le code à 6 chiffres affiché dans l'app relie la radiocommande ;
 * ensuite la page se rebranche seule à chaque ouverture.
 */
export function DronePilotPage() {
  const { t, i18n } = useTranslation();
  const [code, setCode] = useState('');
  const [link, setLink] = useState<Link | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(STORAGE) ?? 'null') as Link | null;
    } catch {
      return null;
    }
  });
  const [state, setState] = useState<State>('idle');
  const [detail, setDetail] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inPilot = !!window.djiBridge;

  const onState = (s: State, d?: string) => {
    setState(s);
    setDetail(d ?? null);
  };

  // Vols suivants : la page rouverte se rebranche sans nouveau code.
  useEffect(() => {
    if (link && inPilot) connect(link, onState);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pair = async () => {
    setError(null);
    try {
      const res = await api<PairResult>('/drones/pair', { as: 'none', method: 'POST', body: { code: code.replace(/\D/g, '') } });
      const l: Link = { ...res, linkedAt: new Date().toISOString() };
      localStorage.setItem(STORAGE, JSON.stringify(l));
      setLink(l);
      setCode('');
      connect(l, onState);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  const forget = () => {
    localStorage.removeItem(STORAGE);
    setLink(null);
    onState('idle');
  };

  return (
    <main className="page pilot-page">
      <h1 className="pilot-title">
        <span>BSE</span> MapLink · {t('pilot.title')}
      </h1>
      {!inPilot && <p className="pilot-warn">{t('pilot.notInPilot')}</p>}

      {link && (
        <section className="pilot-card">
          <span className="field-label">{t('pilot.linkedTo')}</span>
          <strong className="pilot-drone">{link.droneName}</strong>
          <p className={`pilot-state pilot-state-${state}`} role="status">
            {t(`pilot.state.${state}`)}
            {state === 'failed' && detail && <span className="dim"> — {t(`pilot.fail.${detail}`)}</span>}
          </p>
          <div className="row-actions">
            {inPilot && <button className="btn btn-primary" onClick={() => connect(link, onState)}>{t('pilot.reconnect')}</button>}
            <button className="btn" onClick={forget}>{t('pilot.forget')}</button>
          </div>
        </section>
      )}

      <form
        className="pilot-card"
        onSubmit={(e) => {
          e.preventDefault();
          void pair();
        }}
      >
        <label htmlFor="pilot-code" className="field-label">{link ? t('pilot.otherCode') : t('pilot.enterCode')}</label>
        <input
          id="pilot-code"
          className="pilot-code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={7}
          placeholder="000 000"
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        {error && <p className="error" role="alert">{error}</p>}
        <button type="submit" className="btn btn-primary" disabled={code.replace(/\D/g, '').length !== 6}>{t('pilot.link')}</button>
      </form>
      <p className="hint">{t('pilot.privacy')}</p>
    </main>
  );
}
