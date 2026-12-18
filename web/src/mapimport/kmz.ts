import { unzipSync, strFromU8 } from 'fflate';
import { parseKml, type KmlData } from './kml';

/** Fichier lu : données KML et images jointes (KMZ), par chemin. */
export interface LoadedMapFile {
  data: KmlData;
  images: Map<string, Blob>;
}

const IMAGE_TYPES: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** Chemin d'une image dans le KMZ, tel que cité par le KML (relatif, éventuellement encodé). */
export function kmzPath(href: string): string {
  let p = href.trim().replace(/\\/g, '/').replace(/^\.\//, '');
  try {
    p = decodeURIComponent(p);
  } catch {
    // Laissé tel quel.
  }
  return p;
}

/** Lit un .kmz (zip : un .kml et ses images) ou un .kml. */
export async function loadMapFile(file: File): Promise<LoadedMapFile> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  let kmlText: string;
  const images = new Map<string, Blob>();
  if (isZip) {
    const files = unzipSync(bytes);
    const names = Object.keys(files);
    const kml = names.find((n) => /(^|\/)doc\.kml$/i.test(n)) ?? names.find((n) => /\.kml$/i.test(n));
    if (!kml) throw new Error('KMZ_NO_KML');
    kmlText = strFromU8(files[kml]!);
    const base = kml.includes('/') ? kml.slice(0, kml.lastIndexOf('/') + 1) : '';
    for (const n of names) {
      const ext = n.split('.').pop()!.toLowerCase();
      if (!IMAGE_TYPES[ext]) continue;
      const blob = new Blob([files[n]!.slice()], { type: IMAGE_TYPES[ext] });
      images.set(n, blob);
      // Chemin relatif au KML aussi (un KML rangé dans un dossier du zip).
      if (base && n.startsWith(base)) images.set(n.slice(base.length), blob);
    }
  } else {
    kmlText = new TextDecoder().decode(bytes);
  }
  const doc = new DOMParser().parseFromString(kmlText, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('KML_INVALID');
  return { data: parseKml(doc), images };
}
