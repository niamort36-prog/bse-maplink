import './locationNotice.css';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isIos, isNative } from '../platform/native';
import { requestNotifications } from '../platform/notify';

const KEY = 'bse.locationNotice';

/**
 * Apps Android et iPhone (D66, D67) : avant la première demande de permission, on explique ce
 * que devient la position (règle du Play Store sur l'usage visible de la
 * position, reprise par Apple). Une seule fois par appareil.
 */
export function useLocationNotice(): { pending: boolean; accept: () => void } {
  const [pending, setPending] = useState(() => isNative && localStorage.getItem(KEY) !== '1');
  return {
    pending,
    accept: () => {
      localStorage.setItem(KEY, '1');
      // La notification du suivi écran éteint exige cette permission (Android 13+). Android
      // refuse d'office une seconde demande affichée en même temps : la position attend la réponse.
      void requestNotifications().finally(() => setPending(false));
    },
  };
}

export function LocationNotice({ onAccept }: { onAccept: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="location-notice" role="dialog" aria-modal="true" aria-labelledby="location-notice-title">
      <div className="location-notice-card">
        <h2 id="location-notice-title">{t('native.locationTitle')}</h2>
        <p>{t('native.locationWhy')}</p>
        <ul>
          <li>{t('native.locationWho')}</li>
          <li>{t(isIos ? 'native.locationBackgroundIos' : 'native.locationBackground')}</li>
          <li>{t('native.locationStop')}</li>
        </ul>
        <button className="btn btn-primary" onClick={onAccept}>
          {t('native.locationContinue')}
        </button>
      </div>
    </div>
  );
}
