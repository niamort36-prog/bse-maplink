import { ICON_CATALOG, iconUrl, isColorable, type IconEntry } from '../icons';
import type { ShownObject } from './outbox';
import { loadedPhotoUrl, photoUrl } from './photos';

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

/**
 * Heure écrite à côté d'un objet sur la carte (pose ou dernière modification), sauf si
 * elle est masquée (D70). Un objet encore en file d'attente garde son « ⟳ ». Pur.
 */
export function objectTimeText(o: { updatedAt: string; pending?: boolean; style: { showTime?: boolean } }): string {
  const sync = o.pending ? '⟳' : '';
  if (o.style.showTime === false) return sync;
  return (sync ? `${sync} ` : '') + hhmm(o.updatedAt);
}

export function objectImageKey(o: ShownObject): string {
  // Une photo se redessine quand sa vignette arrive : la clé change avec son état.
  const thumb = o.kind === 'photo' && o.style.photoId ? loadedPhotoUrl(o.gameId, o.style.photoId, 'thumb') : null;
  const photo = o.kind === 'photo' ? `${o.style.photoId}:${thumb && photoImage(thumb) ? 1 : 0}` : '';
  return ['obj', o.kind, o.style.iconKey ?? '', o.style.affiliation, o.style.color, o.label, objectTimeText(o), o.pending ? 'p' : '', photo].join('|');
}

/** Vignette d'une photo prête à dessiner (blob déjà décodé), sinon null. */
function photoImage(url: string, onLoad?: () => void): HTMLImageElement | null {
  const cached = images.get(url);
  if (cached) return cached.complete && cached.naturalWidth > 0 ? cached : null;
  if (!onLoad) return null;
  const img = new Image();
  img.onload = onLoad;
  img.src = url;
  images.set(url, img);
  return null;
}

const PHOTO_SIDE = 46;

/** Photo sur la carte (D64) : vignette carrée au liseré de la couleur choisie, nom dessous, heure à droite. */
function renderPhoto(o: ShownObject, r: number, onLoad: () => void): ImageData {
  const photoId = o.style.photoId;
  const url = photoId ? loadedPhotoUrl(o.gameId, photoId, 'thumb') : null;
  if (photoId && !url) void photoUrl(o.gameId, photoId, 'thumb').then((u) => u && onLoad());
  const img = url ? photoImage(url, onLoad) : null;

  const measure = document.createElement('canvas').getContext('2d')!;
  const labelFont = `600 ${13 * r}px ${FONT_FAMILY}`;
  const timeFont = `600 ${10 * r}px ${FONT_FAMILY}`;
  measure.font = labelFont;
  const labelW = o.label ? measure.measureText(o.label).width : 0;
  const time = objectTimeText(o);
  measure.font = timeFont;
  const timeW = measure.measureText(time).width;
  const side = PHOTO_SIDE * r;
  const border = 3 * r;
  const pad = 4 * r;
  const half = Math.max(side / 2 + border + timeW + pad, labelW / 2 + pad);
  const labelH = o.label ? 16 * r : 0;
  const w = Math.ceil(half * 2);
  const h = Math.ceil((side / 2 + border + labelH + pad) * 2);
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const x = w / 2 - side / 2;
  const y = h / 2 - side / 2;
  if (o.pending) ctx.globalAlpha = 0.7;
  ctx.fillStyle = 'rgba(10,15,15,0.95)';
  ctx.fillRect(x - border - r, y - border - r, side + 2 * (border + r), side + 2 * (border + r));
  ctx.fillStyle = o.style.color;
  ctx.fillRect(x - border, y - border, side + 2 * border, side + 2 * border);
  if (img) {
    ctx.drawImage(img, x, y, side, side);
  } else {
    // En attendant l'image : un appareil photo au trait.
    ctx.fillStyle = '#121A1A';
    ctx.fillRect(x, y, side, side);
    ctx.strokeStyle = '#C9CFCF';
    ctx.lineWidth = 2 * r;
    const c = side / 2;
    ctx.strokeRect(x + c - 12 * r, y + c - 7 * r, 24 * r, 16 * r);
    ctx.beginPath();
    ctx.arc(x + c, y + c + 1 * r, 4.5 * r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.lineWidth = 3 * r;
  ctx.strokeStyle = 'rgba(10,15,15,0.9)';
  const text = (t: string, tx: number, ty: number, font: string, align: CanvasTextAlign, baseline: CanvasTextBaseline) => {
    ctx.font = font;
    ctx.textAlign = align;
    ctx.textBaseline = baseline;
    ctx.strokeText(t, tx, ty);
    ctx.fillStyle = '#F2F2F2';
    ctx.fillText(t, tx, ty);
  };
  text(time, x + side + border + 2 * r, y + side + border, timeFont, 'left', 'bottom');
  if (o.label) text(o.label, w / 2, y + side + border + 2 * r, labelFont, 'center', 'top');
  return ctx.getImageData(0, 0, w, h);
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
  if (o.kind === 'photo') return renderPhoto(o, ratio, onIconLoad);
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
  const time = objectTimeText(o);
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
    if (isColorable(entry)) drawOutline(ctx, icon, o.style.color, cx - iconW / 2, cy - iconH / 2, iconW, iconH, 2 * r);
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
