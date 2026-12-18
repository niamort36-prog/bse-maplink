import type { Map as MlMap } from 'maplibre-gl';

/**
 * Image de la carte telle qu'elle est dessinée (bilan PDF, D97). Sans
 * `preserveDrawingBuffer`, le tampon WebGL n'est lisible que pendant le dessin :
 * on attend que la carte soit au repos (4 s au plus), puis on lit pendant un rendu.
 */
export function captureMap(map: MlMap, quality = 0.85): Promise<string> {
  return new Promise((resolve) => {
    const shoot = () => {
      let done = false;
      const grab = () => {
        if (done) return;
        done = true;
        resolve(map.getCanvas().toDataURL('image/jpeg', quality));
      };
      map.once('render', grab);
      map.triggerRepaint();
      window.setTimeout(grab, 1000);
    };
    if (map.loaded() && !map.isMoving()) return shoot();
    let fired = false;
    const go = () => {
      if (fired) return;
      fired = true;
      shoot();
    };
    map.once('idle', go);
    window.setTimeout(go, 4000);
  });
}
