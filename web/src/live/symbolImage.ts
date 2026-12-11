import ms from 'milsymbol';
import { AFFILIATION_COLORS } from '@bse/shared';
import type { SymbolSpec } from './features';

/**
 * Dessine un symbole APP-6D (milsymbol) et ses annotations sur un canvas.
 * Le point d'ancrage du symbole est placé au centre exact de l'image, pour
 * que MapLibre le pose pile sur la position.
 */
const FONT = '600 13px "Rajdhani", "Sofia Sans Condensed", sans-serif';
const STATUS_BADGE: Record<string, { bg: string; fg: string; text: string } | undefined> = {
  hit: { bg: '#FF9F1C', fg: '#0A0F0F', text: '✕' },
  medic: { bg: '#FFFFFF', fg: '#E02424', text: '✚' },
  out: { bg: '#6B6B6B', fg: '#FFFFFF', text: '–' },
};

// Les polices sont embarquées (@fontsource) : on attend qu'elles soient prêtes pour le canvas.
void document.fonts?.load(FONT).catch(() => {});

function friendlyColors(spec: SymbolSpec) {
  if (spec.fill) return { fillColor: spec.fill };
  // Couleurs BLUFOR/REDFOR du projet (§4.3), un peu plus vives que celles de milsymbol par défaut.
  const id = spec.sidc[3];
  const color = id === '3' ? AFFILIATION_COLORS.friend : id === '6' ? AFFILIATION_COLORS.hostile : id === '4' ? AFFILIATION_COLORS.neutral : AFFILIATION_COLORS.unknown;
  return { fillColor: color };
}

export function renderSymbol(spec: SymbolSpec, pixelRatio: number): { image: ImageData; pixelRatio: number } {
  const symbol = new ms.Symbol(spec.sidc, {
    size: 22,
    ...friendlyColors(spec),
    ...(spec.heading !== null ? { direction: spec.heading } : {}),
    outlineWidth: 2,
    outlineColor: 'rgba(10,15,15,0.85)',
  });
  const source = symbol.asCanvas(pixelRatio);
  const anchor = symbol.getAnchor();
  const size = symbol.getSize();
  const r = pixelRatio;

  // Marges pour les textes autour du symbole.
  const textPad = 6 * r;
  const ctx0 = document.createElement('canvas').getContext('2d')!;
  ctx0.font = FONT;
  const widthOf = (t: string | null) => (t ? ctx0.measureText(t).width * r : 0);
  const sideText = Math.max(widthOf(spec.topLeft), widthOf(spec.bottomLeft));
  const labelH = spec.label ? 16 * r : 0;

  const ax = anchor.x * r;
  const ay = anchor.y * r;
  const w = size.width * r;
  const h = size.height * r;
  const halfW = Math.max(ax + sideText + textPad, w - ax, widthOf(spec.label) / 2 + textPad) + 4 * r;
  const halfH = Math.max(ay, h - ay + labelH) + 4 * r;

  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(halfW * 2);
  canvas.height = Math.ceil(halfH * 2);
  const ctx = canvas.getContext('2d')!;
  const ox = halfW - ax;
  const oy = halfH - ay;

  if (spec.status === 'out') ctx.filter = 'grayscale(1) opacity(0.7)';
  ctx.drawImage(source, ox, oy);
  ctx.filter = 'none';

  ctx.font = FONT.replace('13px', `${13 * r}px`);
  ctx.lineWidth = 3 * r;
  ctx.strokeStyle = 'rgba(10,15,15,0.9)';
  ctx.fillStyle = '#F2F2F2';
  const text = (t: string, x: number, y: number, align: CanvasTextAlign, baseline: CanvasTextBaseline, color = '#F2F2F2') => {
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.fillStyle = color;
    ctx.strokeText(t, x, y);
    ctx.fillText(t, x, y);
  };
  // Couleur d'escouade : nom d'escouade et indicatif, sur un contour sombre pour rester lisibles.
  const accent = spec.accent ?? '#F2F2F2';
  if (spec.topLeft) text(spec.topLeft, ox - 2 * r, oy + 2 * r, 'right', 'top', accent);
  if (spec.bottomLeft) text(spec.bottomLeft, ox - 2 * r, oy + h - 2 * r, 'right', 'bottom');
  if (spec.label) text(spec.label, halfW, oy + h + 2 * r, 'center', 'top', accent);

  const badge = STATUS_BADGE[spec.status];
  if (badge) {
    const bx = ox + w - 2 * r;
    const by = oy + 2 * r;
    const br = 8 * r;
    ctx.beginPath();
    ctx.arc(bx, by, br, 0, Math.PI * 2);
    ctx.fillStyle = badge.bg;
    ctx.fill();
    ctx.lineWidth = 2 * r;
    ctx.strokeStyle = '#0A0F0F';
    ctx.stroke();
    ctx.fillStyle = badge.fg;
    ctx.font = `700 ${12 * r}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge.text, bx, by + 0.5 * r);
  }

  return { image: ctx.getImageData(0, 0, canvas.width, canvas.height), pixelRatio: r };
}
