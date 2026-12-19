import { useEffect, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Device } from '@capacitor/device';
import { isNative } from './native';

export interface BatteryInfo {
  level: number;
  charging: boolean;
}

interface BatteryManager extends EventTarget {
  level: number;
  charging: boolean;
}

/** Relecture du niveau dans les apps (pas d'événement natif) : une fois par minute suffit. */
const NATIVE_POLL_MS = 60_000;

/**
 * Niveau de batterie. Apps (D106) : lu par le plugin natif Device, iPhone compris (une app d'avant
 * la version native 4 ne l'a pas : on retombe sur le navigateur). Site : quand le navigateur le
 * donne (Chrome Android oui, Safari et Firefox non : null). Sert au passage automatique en économie.
 */
export function useBattery(): BatteryInfo | null {
  const [info, setInfo] = useState<BatteryInfo | null>(null);
  useEffect(() => {
    if (!isNative || !Capacitor.isPluginAvailable('Device')) return;
    let alive = true;
    const read = () =>
      void Device.getBatteryInfo().then(
        (b) => alive && typeof b.batteryLevel === 'number' && b.batteryLevel >= 0 && setInfo({ level: b.batteryLevel, charging: !!b.isCharging }),
        () => {},
      );
    read();
    const id = window.setInterval(read, NATIVE_POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && read();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);
  useEffect(() => {
    if (isNative && Capacitor.isPluginAvailable('Device')) return;
    const nav = navigator as Navigator & { getBattery?: () => Promise<BatteryManager> };
    if (!nav.getBattery) return;
    let battery: BatteryManager | null = null;
    const update = () => battery && setInfo({ level: battery.level, charging: battery.charging });
    void nav.getBattery().then((b) => {
      battery = b;
      update();
      b.addEventListener('levelchange', update);
      b.addEventListener('chargingchange', update);
    }, () => {});
    return () => {
      battery?.removeEventListener('levelchange', update);
      battery?.removeEventListener('chargingchange', update);
    };
  }, []);
  return info;
}
