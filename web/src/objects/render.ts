import { ICON_CATALOG, iconUrl, type IconEntry } from '../icons';
import type { ShownObject } from './outbox';

/**
 * Images des marqueurs et étiquettes de dessins : icône du catalogue,
 * étiquette dessous, heure de pose (ou de dernière modification) en petit
 * en bas à droite (§4.5). Dessinées sur canvas avec les polices embarquées :
 * les fonds raster n'ont pas de glyphes (CLAUDE.md).
 */
const FONT_FAMILY = '"Rajdhani", "Sofia Sans Condensed", sans-serif';
const ICON_W = 40;
const images = new Map<string, HTMLImageElement>();
const byKey = new Map(ICON_CATALOG.map((e) => [e.key, e]));

export function iconEntry(key: string | null): IconEntry | undefined {
  return key ? byKey.get(key) : undefined;
}

/** Fichier de l'icône pour une affiliation ; à défaut, la variante disponible. */
export function iconFile(entry: IconEntry, affiliation: string): string | undefined {
  const files = entry.files as Record<string, string | undefined>;
  return files[affiliation] ?? files.friend ?? Object.values(files)[0];
}

/** Charge une icône ; `onLoad` permet de redessiner quand elle arrive. */
function loadIcon(file: string, onLoad: () => void): HTMLImageElement | null {
  const cached = images.get(file);
  if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
  const img = new Image();
  img.onload = onLoad;
  img.src = iconUrl(file);
  images.set(file, img);
  return null;
}

export const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export function objectImageKey(o: ShownObject): string {
  return ['obj', o.kind, o.style.iconKey ?? '', o.style.affiliation, o.style.color, o.label, hhmm(o.updatedAt), o.pending ? 'p' : ''].join('|');
}

/** Contour de couleur autour des parties opaques de l'icône : sa silhouette teintée, décalée tout autour. */
function drawOutline(ctx: CanvasRenderingContext2D, icon: HTMLImageElement, color: string, x: number, y: number, w: number, h: number, size: number) {
  const sil = document.createElement('canvas');
  sil.width = Math.ceil(w);
  sil.height = Math.ceil(h);
  const s = sil.getContext('2d')!;
  s.drawImage(icon, 0, 0, w, h);
  s.globalCompositeOperation = 'source-in';
  s.fillStyle = color;
  s.fillRect(0, 0, sil.width, sil.height);
  const steps = 16;
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    ctx.drawImage(sil, x + Math.cos(a) * size, y + Math.sin(a) * size);
  }
}

/** Rend l'image ; `null` tant que l'icône n'est pas chargée. */
export function renderObjectImage(o: ShownObject, ratio: number, onIconLoad: () => void): ImageData | null {
  const entry = o.kind === 'marker' ? iconEntry(o.style.iconKey) : undefined;
  const file = entry ? iconFile(entry, o.style.affiliation) : undefined;
  const icon = file ? loadIcon(file, onIconLoad) : null;
  if (file && !icon) return null;

  const r = ratio;
  const measure = document.createElement('canvas').getContext('2d')!;
  const labelFont = `600 ${13 * r}px ${FONT_FAMILY}`;
  const timeFont = `600 ${10 * r}px ${FONT_FAMILY}`;
  measure.font = labelFont;
  const labelW = o.label ? measure.measureText(o.label).width : 0;
  const time = (o.pending ? '⟳ ' : '') + hhmm(o.updatedAt);
  measure.font = timeFont;
  const timeW = measure.measureText(time).width;

  const iconW = icon ? ICON_W * r : 0;
  const iconH = icon ? (icon.naturalHeight / icon.naturalWidth) * iconW : 0;
  const pad = 4 * r;
  // L'icône est centrée sur le point : la largeur est symétrique autour d'elle.
  const half = Math.max(iconW / 2 + timeW + pad, labelW / 2 + pad, timeW / 2 + pad);
  const w = Math.ceil(half * 2);
  const labelH = o.label ? 16 * r : 0;
  const h = Math.ceil(Math.max(iconH, 14 * r) * 2 + labelH * 2 + pad * 2);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const cx = w / 2;
  const cy = h / 2;

  ctx.lineWidth = 3 * r;
  ctx.strokeStyle = 'rgba(10,15,15,0.9)';
  const text = (t: string, x: number, y: number, font: string, color: string, align: CanvasTextAlign, baseline: CanvasTextBaseline) => {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.strokeText(t, x, y);
    ctx.fillStyle = color;
    ctx.fillText(t, x, y);
  };

  if (icon) {
    if (o.pending) ctx.globalAlpha = 0.7;
    // Mesure de coordination : liseré de la couleur choisie (§4.5, couleurs libres),
    // qui épouse la forme de l'icône au lieu d'un rectangle plein derrière elle.
    if (entry?.kind === 'control') drawOutline(ctx, icon, o.style.color, cx - iconW / 2, cy - iconH / 2, iconW, iconH, 2 * r);
    ctx.drawImage(icon, cx - iconW / 2, cy - iconH / 2, iconW, iconH);
    ctx.globalAlpha = 1;
    text(time, cx + iconW / 2 + 2 * r, cy + iconH / 2, timeFont, '#F2F2F2', 'left', 'bottom');
    if (o.label) text(o.label, cx, cy + iconH / 2 + 2 * r, labelFont, '#F2F2F2', 'center', 'top');
  } else {
    // Étiquette de dessin (ou marqueur dont l'icône manque) : libellé puis heure.
    if (o.label) text(o.label, cx, cy, labelFont, o.style.color, 'center', 'bottom');
    text(time, cx, cy + 1 * r, timeFont, '#F2F2F2', 'center', 'top');
  }
  return ctx.getImageData(0, 0, w, h);
}
