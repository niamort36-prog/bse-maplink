import type * as maplibregl from 'maplibre-gl';
import type { FillPattern, LinePattern } from '@bse/shared';

/*
 * Motifs de traits (barbelés, fortification) et de remplissages (grillagé,
 * hachuré), dessinés sur canvas dans la couleur de l'objet puis ajoutés à la
 * carte comme images (`line-pattern`, `fill-pattern`). Les tracés reprennent
 * les dessins fournis par le propriétaire (assets/icons/dessin *.png).
 */

/** Épaisseur affichée (px CSS) d'un trait à motif : la hauteur du motif. */
export const patternLineWidth = (width: number) => Math.round(Math.max(12, width * 2.5 + 8));

export const linePatternKey = (p: LinePattern, color: string, width: number) => (p === 'none' ? '' : `lp|${p}|${color}|${patternLineWidth(width)}`);
export const fillPatternKey = (p: FillPattern, color: string) => (p === 'solid' ? '' : `fp|${p}|${color}`);

/** Opacité d'un remplissage à motif : les traits doivent rester lisibles même à faible opacité. */
export const fillPatternOpacity = (fillOpacity: number) => Math.min(1, Math.max(0.35, fillOpacity * 3));

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.ceil(w);
  c.height = Math.ceil(h);
  return c.getContext('2d')!;
}

/** Une période du motif, le long de l'axe x ; le trait passe au milieu de la hauteur. */
export function linePatternImage(p: Exclude<LinePattern, 'none'>, color: string, width: number, ratio: number): ImageData {
  const h = patternLineWidth(width) * ratio;
  const stroke = Math.max(1.5, width * 0.6) * ratio;
  const m = stroke; // marge pour ne pas rogner l'épaisseur du trait
  if (p === 'barbed') {
    // Trait continu ponctué d'une croix (fil barbelé).
    const period = Math.round(h * 2.4);
    const ctx = canvas(period, h);
    ctx.strokeStyle = color;
    ctx.lineWidth = stroke;
    ctx.lineCap = 'butt';
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(period, h / 2);
    const cx = period / 2;
    const dx = (h - 2 * m) * 0.38;
    ctx.moveTo(cx - dx, m);
    ctx.lineTo(cx + dx, h - m);
    ctx.moveTo(cx + dx, m);
    ctx.lineTo(cx - dx, h - m);
    ctx.stroke();
    return ctx.getImageData(0, 0, period, h);
  }
  // Créneaux (position fortifiée).
  const period = Math.round(h * 1.6);
  const ctx = canvas(period, h);
  ctx.strokeStyle = color;
  ctx.lineWidth = stroke;
  ctx.lineCap = 'square';
  ctx.beginPath();
  const top = m;
  const bottom = h - m;
  const half = period / 2;
  ctx.moveTo(0, top);
  ctx.lineTo(half, top);
  ctx.lineTo(half, bottom);
  ctx.lineTo(period, bottom);
  // Montée au raccord des tuiles : moitié à chaque bord.
  ctx.moveTo(period, bottom);
  ctx.lineTo(period, top);
  ctx.moveTo(0, bottom);
  ctx.lineTo(0, top);
  ctx.stroke();
  return ctx.getImageData(0, 0, period, h);
}

/** Tuile de remplissage, raccordable dans les deux sens. */
export function fillPatternImage(p: Exclude<FillPattern, 'solid'>, color: string, ratio: number): ImageData {
  const s = Math.round((p === 'grid' ? 14 : 10) * ratio);
  const ctx = canvas(s, s);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5 * ratio;
  ctx.beginPath();
  if (p === 'grid') {
    ctx.moveTo(0, ctx.lineWidth / 2);
    ctx.lineTo(s, ctx.lineWidth / 2);
    ctx.moveTo(ctx.lineWidth / 2, 0);
    ctx.lineTo(ctx.lineWidth / 2, s);
  } else {
    // Diagonales : la principale et ses deux coins, pour un raccord sans couture.
    ctx.moveTo(0, s);
    ctx.lineTo(s, 0);
    ctx.moveTo(-s / 2, s / 2);
    ctx.lineTo(s / 2, -s / 2);
    ctx.moveTo(s / 2, s + s / 2);
    ctx.lineTo(s + s / 2, s / 2);
  }
  ctx.stroke();
  return ctx.getImageData(0, 0, s, s);
}

/** Ajoute à la carte les images de motifs manquantes (à refaire après un changement de fond). */
export function ensurePatternImages(
  map: maplibregl.Map,
  styles: Iterable<{ color: string; width: number; pattern?: LinePattern; fillPattern?: FillPattern; fill?: boolean }>,
  ratio: number,
) {
  for (const s of styles) {
    const lp = s.pattern ?? 'none';
    const lk = linePatternKey(lp, s.color, s.width);
    if (lp !== 'none' && !map.hasImage(lk)) map.addImage(lk, linePatternImage(lp, s.color, s.width, ratio), { pixelRatio: ratio });
    const fp = s.fillPattern ?? 'solid';
    const fk = fillPatternKey(fp, s.color);
    if (s.fill !== false && fp !== 'solid' && !map.hasImage(fk)) map.addImage(fk, fillPatternImage(fp, s.color, ratio), { pixelRatio: ratio });
  }
}

/** Propriétés d'entité pour les couches à motif. */
export function patternProps(s: { color: string; width: number; pattern?: LinePattern; fillPattern?: FillPattern; fillOpacity: number }) {
  const fp = fillPatternKey(s.fillPattern ?? 'solid', s.color);
  return {
    lp: linePatternKey(s.pattern ?? 'none', s.color, s.width),
    lpw: patternLineWidth(s.width),
    fp,
    fpo: fp ? fillPatternOpacity(s.fillOpacity) : s.fillOpacity,
  };
}

/** Couche de remplissage à motif (grillagé, hachuré). */
export const patternFillLayer = (id: string, source: string): maplibregl.AddLayerObject => ({
  id,
  type: 'fill',
  source,
  filter: ['all', ['==', ['get', 'fill'], true], ['!=', ['get', 'fp'], '']],
  paint: { 'fill-pattern': ['get', 'fp'], 'fill-opacity': ['get', 'fpo'] },
});

/** Couche de trait à motif (barbelés, fortification). */
export const patternLineLayer = (id: string, source: string): maplibregl.AddLayerObject => ({
  id,
  type: 'line',
  source,
  filter: ['!=', ['get', 'lp'], ''],
  layout: { 'line-join': 'round' },
  paint: { 'line-pattern': ['get', 'lp'], 'line-width': ['get', 'lpw'] },
});
