/** Place des hexagones de la roue (§4.5, D117). Pur et testé. */

/** Demi-largeur et demi-hauteur d'un hexagone, en pixels. */
const HALF_W = 33;
const HALF_H = 38;
/** Jeu entre un bouton et ses sous-choix : la place du petit trait qui les relie. */
const BRANCH = 96;
const EDGE = 4;

export interface WheelPoint { x: number; y: number }

/**
 * Choix en cercle, puis sous-choix du bouton ouvert (`open`) en éventail derrière lui, sur un second cercle.
 * Le centre, voulu en (x, y), est ramené du strict nécessaire pour que tout tienne dans l'écran ; si même ainsi
 * la roue est trop grande, elle est réduite (`scale`).
 */
export function wheelLayout(o: { x: number; y: number; width: number; height: number; count: number; pin: number; open: number; children: number }) {
  // S'élargit avec le nombre de choix : deux hexagones voisins ne se chevauchent jamais.
  const ringFor = (n: number) => HALF_H / Math.sin(Math.PI / Math.max(n, 2));
  const at = (angle: number, r: number): WheelPoint => ({ x: Math.cos(angle) * r, y: Math.sin(angle) * r });
  const radius = Math.max(88, ringFor(o.count));
  const step = (2 * Math.PI) / Math.max(o.count, 1);
  // L'élément épinglé tombe pile à gauche (π) ; les autres gardent leur ordre autour de lui.
  const first = o.pin >= 0 ? Math.PI - o.pin * step : -Math.PI / 2;
  const items = Array.from({ length: o.count }, (_, i) => at(first + i * step, radius));
  // Voisins à 94 px : un jeu où se voit le trait qui les enchaîne.
  const outer = Math.max(radius + BRANCH, ringFor(o.children) * 1.24);
  const spread = 2 * Math.asin(47 / outer);
  const children = o.open < 0 ? [] : Array.from({ length: o.children }, (_, i) => at(first + o.open * step + (i - (o.children - 1) / 2) * spread, outer));

  const all = [...items, ...children];
  const fit = (axis: 'x' | 'y', half: number, wanted: number, size: number, scale: number) => {
    const min = Math.min(-half, ...all.map((p) => p[axis] - half)) * scale;
    const max = Math.max(half, ...all.map((p) => p[axis] + half)) * scale;
    return { span: max - min, center: Math.max(EDGE - min, Math.min(wanted, size - EDGE - max)) };
  };
  const scale = Math.min(1, (o.width - 2 * EDGE) / fit('x', HALF_W, 0, 0, 1).span, (o.height - 2 * EDGE) / fit('y', HALF_H, 0, 0, 1).span);
  return { cx: fit('x', HALF_W, o.x, o.width, scale).center, cy: fit('y', HALF_H, o.y, o.height, scale).center, scale, items, children };
}
