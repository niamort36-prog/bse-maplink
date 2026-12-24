import { useEffect, useState } from 'react';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { visibleInterval } from '../map/power';
import { isNative } from './native';

const MobileNetwork = registerPlugin<{ get(): Promise<{ network: string }> }>('MobileNetwork');
/** Module propre à l'app (versionCode 5) : une app plus ancienne ne l'a pas. */
const nativeNetwork = isNative && Capacitor.isPluginAvailable('MobileNetwork');

type NetworkInfo = EventTarget & { type?: string };
const info = () => (navigator as Navigator & { connection?: NetworkInfo }).connection;

/** Ce que dit le navigateur : Wi-Fi ou mobile sur Android, jamais la génération ; rien sur iPhone. */
const fromBrowser = () => {
  const type = info()?.type;
  return !navigator.onLine ? 'none' : type === 'wifi' || type === 'cellular' ? type : null;
};

/**
 * Réseau du téléphone : `wifi`, `cellular`, `none`, ou dans les apps (D136) la génération telle quelle (`EDGE`, `4G`, `5G`…).
 * null = inconnu : on n'affiche rien plutôt qu'une valeur fausse.
 */
export function useNetwork(enabled: boolean): string | null {
  const [network, setNetwork] = useState<string | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const read = () => {
      if (nativeNetwork) void MobileNetwork.get().then((r) => setNetwork(r.network === 'other' ? null : r.network), () => setNetwork(fromBrowser()));
      else setNetwork(fromBrowser());
    };
    read();
    // La génération change sans événement : relue toutes les 5 s dans les apps, écran allumé.
    const stop = nativeNetwork ? visibleInterval(read, 5_000) : () => {};
    const c = info();
    window.addEventListener('online', read);
    window.addEventListener('offline', read);
    c?.addEventListener('change', read);
    return () => {
      stop();
      window.removeEventListener('online', read);
      window.removeEventListener('offline', read);
      c?.removeEventListener('change', read);
    };
  }, [enabled]);
  return network;
}
