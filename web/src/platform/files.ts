import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isNative } from './native';

/** Nom de fichier sans caractère gênant pour un système de fichiers. */
export function safeFileName(name: string, fallback: string): string {
  return name.replace(/[^\p{L}\p{N} ._-]+/gu, '').trim() || fallback;
}

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Enregistre un fichier produit par l'app (photo, export). Navigateur : un
 * téléchargement. App Android (D66) : la vue web ne télécharge pas, on ouvre le
 * menu de partage d'Android (Enregistrer dans Fichiers, Photos, envoyer…).
 */
export async function saveFile(blob: Blob, fileName: string): Promise<boolean> {
  if (isNative) {
    try {
      const written = await Filesystem.writeFile({ path: fileName, data: await toBase64(blob), directory: Directory.Cache });
      await Share.share({ title: fileName, files: [written.uri] });
      return true;
    } catch {
      return false;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}
