import { terrariumHeight } from '@bse/shared';
import { fetchTile, tileProtocolEnabled } from '../offline/tileProtocol';
import { TERRAIN_LAYER } from './basemaps';

/** Tuile de relief (terrarium) décodée en altitudes, 256 × 256 ; null si elle manque (hors ligne). */
export async function loadHeights(z: number, x: number, y: number): Promise<Float32Array | null> {
  const url = TERRAIN_LAYER.tiles.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y));
  try {
    let blob: Blob;
    if (tileProtocolEnabled) blob = new Blob([await fetchTile(url)]);
    else {
      const res = await fetch(url);
      if (!res.ok) return null;
      blob = await res.blob();
    }
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = 256;
    c.height = 256;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(bmp, 0, 0);
    const px = ctx.getImageData(0, 0, 256, 256).data;
    const out = new Float32Array(256 * 256);
    for (let i = 0; i < out.length; i++) out[i] = terrariumHeight(px[i * 4]!, px[i * 4 + 1]!, px[i * 4 + 2]!);
    return out;
  } catch {
    return null;
  }
}
