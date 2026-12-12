import { BleClient } from '@capacitor-community/bluetooth-le';
import { isNative } from './native';

/**
 * Liaison Bluetooth avec un module Meshtastic (D73). Même code dans le
 * navigateur (Web Bluetooth : Chrome, Edge, Android ou ordinateur) et dans les
 * apps Android / iPhone (plugin natif) ; Safari sur iPhone n'a pas de Bluetooth.
 *
 * Le module expose trois caractéristiques : on écrit les ToRadio, on lit les
 * FromRadio un par un jusqu'à une lecture vide, et « fromNum » prévient qu'il
 * y a de quoi lire.
 */
const SERVICE = '6ba1b218-15a8-461f-9fa8-5dcae273eafd';
const TO_RADIO = 'f75c76d2-129e-4dad-a1dd-7866124401e7';
const FROM_RADIO = '2c55e69e-4993-11ed-b878-0242ac120002';
const FROM_NUM = 'ed9da18c-a800-4f66-a670-aa7547e34453';

export interface MeshLink {
  name: string;
  write(bytes: Uint8Array): Promise<void>;
  /** Lit tout ce que le module a en attente. */
  drain(): Promise<void>;
  disconnect(): Promise<void>;
}

/** Bluetooth utilisable ici ? (sinon l'écran explique pourquoi). */
export function meshSupported(): boolean {
  return isNative || (typeof navigator !== 'undefined' && 'bluetooth' in navigator);
}

let initialized = false;

/** Choix du module (fenêtre du système), connexion, puis réception continue. */
export async function connectMeshRadio(onFrame: (bytes: Uint8Array) => void, onLost: () => void): Promise<MeshLink> {
  if (!initialized) {
    await BleClient.initialize({ androidNeverForLocation: true });
    initialized = true;
  }
  const device = await BleClient.requestDevice({ services: [SERVICE] });
  await BleClient.connect(device.deviceId, () => onLost());
  let draining: Promise<void> | null = null;
  const drainOnce = async () => {
    for (let i = 0; i < 200; i++) {
      const v = await BleClient.read(device.deviceId, SERVICE, FROM_RADIO);
      if (v.byteLength === 0) return;
      onFrame(new Uint8Array(v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength)));
    }
  };
  // Une seule lecture à la fois : les notifications peuvent arriver en rafale.
  const drain = async () => {
    while (draining) await draining;
    draining = drainOnce().finally(() => (draining = null));
    return draining;
  };
  await BleClient.startNotifications(device.deviceId, SERVICE, FROM_NUM, () => void drain().catch(() => {}));
  return {
    name: device.name ?? 'Meshtastic',
    write: async (bytes) => {
      await BleClient.write(device.deviceId, SERVICE, TO_RADIO, new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength));
      await drain();
    },
    drain,
    disconnect: async () => {
      await BleClient.stopNotifications(device.deviceId, SERVICE, FROM_NUM).catch(() => {});
      await BleClient.disconnect(device.deviceId).catch(() => {});
    },
  };
}
