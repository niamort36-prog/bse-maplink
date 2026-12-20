import { App } from '@capacitor/app';
import { CapacitorUpdater } from '@capgo/capacitor-updater';
import { isIos, isNative } from './native';

/*
 * Mise à jour des apps Android et iPhone sans passer par les stores (D66, D67). L'app embarque le code
 * web de sa version ; à chaque ouverture, elle lit sur le site la dernière
 * version publiée (native/version.json, écrit par la CI), la télécharge en
 * fond et l'installe au démarrage suivant — jamais au milieu d'une partie.
 * Une version qui exige une coquille native plus récente (`minNative`) attend
 * la mise à jour du store (Play Store, TestFlight / App Store). Une version qui ne démarre pas est annulée
 * d'elle-même (notifyAppReady non appelé à temps).
 *
 * iPhone (D107) : Apple refuse tout code capable de changer l'app après sa vérification (règle 2.5.2).
 * Le module de mise à jour n'y est pas embarqué (ios.includePlugins, capacitor.config.ts) : l'app iPhone
 * ne se met à jour que par TestFlight / l'App Store.
 */

/** Version du code web, posée par la CI (empreinte du commit) ; « dev » en local. */
export const APP_VERSION: string = import.meta.env.VITE_APP_VERSION || 'dev';
const MANIFEST: string | undefined = import.meta.env.VITE_UPDATE_URL;

interface Manifest {
  version: string;
  url: string;
  /** SHA-256 du zip (hexadécimal) : un téléchargement abîmé est refusé. */
  checksum: string;
  minNative: number;
}

const PENDING = 'bse.update.pending';
const CHECK_EVERY_MS = 30 * 60_000;
let lastCheck = 0;
let checking = false;

function pending(): { id: string; version: string } | null {
  try {
    return JSON.parse(localStorage.getItem(PENDING) ?? 'null') as { id: string; version: string } | null;
  } catch {
    return null;
  }
}

/** Pas de rechargement pendant une partie ou dans la console ouverte sur une partie. */
function idle(): boolean {
  const path = window.location.pathname;
  return !path.startsWith('/app') && !path.startsWith('/console/games') && !path.startsWith('/join');
}

async function applyPending(force: boolean): Promise<boolean> {
  const p = pending();
  if (!p) return false;
  if (p.version === APP_VERSION) {
    localStorage.removeItem(PENDING);
    return false;
  }
  if (!force && !idle()) return false;
  localStorage.removeItem(PENDING);
  try {
    await CapacitorUpdater.set({ id: p.id }); // recharge l'app sur la nouvelle version
    return true;
  } catch {
    return false;
  }
}

async function check(): Promise<void> {
  if (!MANIFEST || APP_VERSION === 'dev' || checking || Date.now() - lastCheck < CHECK_EVERY_MS) return;
  checking = true;
  lastCheck = Date.now();
  try {
    const res = await fetch(MANIFEST, { cache: 'no-store' });
    if (!res.ok) return;
    const m = (await res.json()) as Manifest;
    if (!m.version || m.version === APP_VERSION || pending()?.version === m.version) return;
    const native = Number((await App.getInfo()).build) || 0;
    // Android : versionCode ; iPhone : « versionCode.build » (ios.yml), Number() le compare pareil.
    if (native < (m.minNative ?? 0)) return; // il faut d'abord la nouvelle version du store
    const bundle = await CapacitorUpdater.download({ url: m.url, version: m.version, checksum: m.checksum });
    localStorage.setItem(PENDING, JSON.stringify({ id: bundle.id, version: m.version }));
  } catch {
    // Hors ligne ou site injoignable : on réessaiera à la prochaine ouverture.
  } finally {
    checking = false;
  }
}

/** Au démarrage de l'app Android ou iPhone ; sans effet dans le navigateur. */
export async function startAppUpdates(): Promise<void> {
  if (!isNative || isIos) return;
  // Cette version démarre bien : sinon le module revient seul à la précédente.
  await CapacitorUpdater.notifyAppReady().catch(() => {});
  if (await applyPending(true)) return;
  void check();
  void App.addListener('resume', () => {
    void applyPending(false).then((applied) => {
      if (!applied) void check();
    });
  });
}
