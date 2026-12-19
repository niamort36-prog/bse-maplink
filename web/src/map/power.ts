import * as maplibregl from 'maplibre-gl';

/**
 * Économie d'énergie de la carte.
 *
 * - `visibleInterval` : minuterie suspendue quand la page est cachée (écran éteint, autre
 *   app, onglet en arrière-plan) — rien à redessiner que personne ne voit — et relancée une
 *   fois au retour.
 * - Mode économie (réglage du joueur ou batterie faible) : les clignotements de la carte
 *   restent fixes, chaque clignotement redessinant toute la carte.
 * - `installSetDataGuard` : une source GeoJSON qui reçoit exactement les mêmes données ne
 *   repart pas dans le moteur de la carte (découpage en tuiles, nouveau dessin).
 */

let lowPower = false;

export function setLowPower(on: boolean): void {
  lowPower = on;
}

export function isLowPower(): boolean {
  return lowPower;
}

/** `setInterval` qui ne tourne que page visible ; renvoie la fonction d'arrêt. */
export function visibleInterval(fn: () => void, ms: number): () => void {
  const id = window.setInterval(() => {
    if (document.visibilityState !== 'hidden') fn();
  }, ms);
  const onVisible = () => {
    if (document.visibilityState === 'visible') fn();
  };
  document.addEventListener('visibilitychange', onVisible);
  return () => {
    window.clearInterval(id);
    document.removeEventListener('visibilitychange', onVisible);
  };
}

/**
 * Clignotement de la carte : alterne `apply(true/false)`, fixe (`apply(true)`) en économie.
 * `when` : seulement s'il y a quelque chose à faire clignoter (chaque changement redessine la carte).
 */
export function pulse(apply: (on: boolean) => void, ms: number, when: () => boolean = () => true): () => void {
  let on = true;
  return visibleInterval(() => {
    if (!when()) {
      if (!on) apply((on = true));
      return;
    }
    const next = lowPower ? true : !on;
    if (next === on && lowPower) return;
    on = next;
    apply(on);
  }, ms);
}

let installed = false;

export function installSetDataGuard(): void {
  if (installed) return;
  installed = true;
  const proto = maplibregl.GeoJSONSource.prototype as unknown as { setData: (data: unknown, ...rest: unknown[]) => unknown };
  const original = proto.setData;
  const last = new WeakMap<object, string>();
  proto.setData = function (this: object, data: unknown, ...rest: unknown[]) {
    if (data && typeof data === 'object') {
      let key: string | null = null;
      try {
        key = JSON.stringify(data);
      } catch {
        key = null;
      }
      if (key !== null && last.get(this) === key) return this;
      if (key !== null) last.set(this, key);
      else last.delete(this);
    } else last.delete(this);
    return original.call(this, data, ...rest);
  };
}
