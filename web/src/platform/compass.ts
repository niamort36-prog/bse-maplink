import { useEffect, useState } from 'react';
import { isNative } from './native';

const rad = Math.PI / 180;

/**
 * Azimut visé d'après les angles de l'appareil (norme W3C : Z, X', Y'') et la rotation de l'écran. On projette au sol
 * la somme « haut de l'écran » + « caméra arrière » : juste que le téléphone soit à plat, incliné ou debout.
 */
export function headingFrom(alpha: number, beta: number, gamma: number, screenAngle: number): number {
  const [sa, ca, sb, cb, sg, cg] = [Math.sin(alpha * rad), Math.cos(alpha * rad), Math.sin(beta * rad), Math.cos(beta * rad), Math.sin(gamma * rad), Math.cos(gamma * rad)];
  const [x, y] = [Math.sin(screenAngle * rad), Math.cos(screenAngle * rad)];
  const east = (ca * cg - sa * sb * sg) * x - cb * sa * y - (cg * sa * sb + ca * sg);
  const north = (cg * sa + ca * sb * sg) * x + ca * cb * y - (sa * sg - ca * cg * sb);
  return (Math.atan2(east, north) / rad + 360) % 360;
}

type AppleEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };
type Asking = { requestPermission?: () => Promise<string> };
const asking = () => (typeof DeviceOrientationEvent === 'undefined' ? undefined : (DeviceOrientationEvent as unknown as Asking));

/**
 * Boussole du téléphone (D134), écoutée seulement quand `enabled` ; rien n'est envoyé. Relevé quatre fois par seconde au plus
 * (une en économie), et seulement s'il change d'au moins 2° : le capteur parle soixante fois par seconde.
 * iPhone : l'accès se demande pendant un toucher. Dans l'app il est accordé sans question, au premier toucher ; dans Safari
 * une question s'affiche, donc seulement quand le joueur touche l'azimut (`ask`). Chrome a aussi `requestPermission` mais donne les
 * relevés sans attendre : on écoute donc toujours, et on réécoute après l'accord.
 * shortcut: nord magnétique (≈ 2° d'écart en France, moins que l'erreur du capteur), corriger par geomagnetism si on joue loin.
 */
export function useCompass(enabled: boolean, economy: boolean): { heading: number | null; ask: (() => void) | null } {
  const [heading, setHeading] = useState<number | null>(null);
  const [granted, setGranted] = useState(() => !asking()?.requestPermission);
  const request = () => void asking()?.requestPermission?.().then((r) => r === 'granted' && setGranted(true), () => {});

  useEffect(() => {
    if (!enabled || granted || !isNative) return;
    window.addEventListener('click', request);
    return () => window.removeEventListener('click', request);
  }, [enabled, granted]);

  useEffect(() => {
    if (!enabled) return;
    let last = 0;
    const on = (ev: Event) => {
      const now = Date.now();
      if (now - last < (economy ? 1000 : 250)) return;
      const e = ev as AppleEvent;
      const angle = window.screen.orientation?.angle ?? 0;
      const apple = e.webkitCompassHeading;
      let next: number;
      if (typeof apple === 'number') {
        if (apple < 0) return;
        next = (apple + angle) % 360;
      } else if (e.absolute && e.alpha !== null && e.beta !== null && e.gamma !== null) next = headingFrom(e.alpha, e.beta, e.gamma, angle);
      else return;
      last = now;
      setHeading((cur) => (cur !== null && Math.abs(((next - cur + 540) % 360) - 180) < 2 ? cur : next));
    };
    const type = 'ondeviceorientationabsolute' in window ? 'deviceorientationabsolute' : 'deviceorientation';
    window.addEventListener(type, on);
    return () => {
      window.removeEventListener(type, on);
      setHeading(null);
    };
  }, [enabled, granted, economy]);

  return { heading, ask: enabled && !granted && heading === null ? request : null };
}
