import { Map as MlMap, type GeoJSONSource, type StyleSpecification } from 'maplibre-gl';
import geomagnetism from 'geomagnetism';
import type { TFunction } from 'i18next';
import bseLogo from '../app/assets/bse-logo.png';
import { RELIEF_LAYER } from '../map/basemaps';
import { toMils, type AngleUnit, type DistanceUnit } from '../objects/geometry';
import type { ShownObject } from '../objects/outbox';
import { objectImageKey, renderObjectImage } from '../objects/render';
import { formatCoords, type CoordFormat } from '../tools/coords';
import type { PdfPage } from './pdf';
import { convergence, layoutOf, paperGrid, PAPERS, planeAt, utmZone, zoomFor, type Layout, type Orientation, type Paper, type Sheet } from './sheet';

export interface PrintJob {
  map: MlMap;
  title: string;
  paper: Paper;
  orientation: Orientation;
  scale: number;
  /** Latitude commune du tirage : les feuilles se raccordent. */
  lat0: number;
  sheets: Sheet[];
  /** Marqueurs et dessins de la carte, ceux de la partie compris. */
  objects: readonly ShownObject[];
  /** Éléments à ne pas imprimer. */
  hidden: ReadonlySet<string>;
  format: CoordFormat;
  /** Faux : l'orga a retiré le quadrillage de la partie (D95). */
  grid: boolean;
  distanceUnit: DistanceUnit;
  angleUnit: AngleUnit;
  language: string;
  t: TFunction;
  onPage: (n: number) => void;
}

/** 8,7 millions de pixels par page dans les deux formats : net à l'impression, supporté par les téléphones. */
const DPI: Record<Paper, number> = { A4: 300, A3: 212 };
const PX_PER_MM = 96 / 25.4;
const FILTERED = ['map-objects-shapes', 'map-objects-points', 'ghost-shapes', 'ghost-points'];
/** Aides de l'écran, sans objet sur le papier ; le quadrillage y est redessiné. */
const SCREEN_ONLY = /^(mgrs-grid|draw-draft)|-(selected|hit|flash)$/;
const INK = '#0A0F0F';
const GOLD = '#C9A227';
const GREY = '#5A6262';

/** La carte affichée, prête à être redessinée ailleurs : même fond, mêmes couches, sans les éléments décochés. */
async function paperStyle(map: MlMap, hidden: ReadonlySet<string>): Promise<StyleSpecification> {
  const style = map.getStyle();
  delete style.terrain;
  delete style.sky;
  for (const id of FILTERED) {
    const data = await map.getSource<GeoJSONSource>(id)?.getData();
    if (data?.type !== 'FeatureCollection') continue;
    style.sources[id] = { type: 'geojson', data: { ...data, features: data.features.filter((f: { properties?: { id?: unknown } | null }) => !hidden.has(String(f.properties?.id))) } };
  }
  style.layers = style.layers.filter((l) => !SCREEN_ONLY.test(l.id));
  for (const l of style.layers) {
    if (l.type === 'background') l.paint = { 'background-color': '#ffffff' };
    // Sans fondu : sinon une tuile moins détaillée peut rester à l'image.
    if (l.type === 'raster') l.paint = { ...l.paint, 'raster-fade-duration': 0 };
  }
  // Un cran de détail en plus que l'écran : le papier est lu de près.
  for (const s of Object.values(style.sources)) if (s.type === 'raster') s.tileSize = 128;
  return style;
}

/** Attend que la carte ait tout dessiné ; au pire 25 s, avec ce qui est arrivé. */
const settled = (m: MlMap) =>
  new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, 25_000);
    const ready = () => {
      if (!m.areTilesLoaded()) return void m.once('idle', ready);
      window.clearTimeout(timer);
      resolve();
    };
    m.once('idle', ready);
    m.triggerRepaint();
  });

async function nearestTown([lon, lat]: [number, number]): Promise<string | null> {
  try {
    const res = await fetch(`https://data.geopf.fr/geocodage/reverse?lon=${lon.toFixed(4)}&lat=${lat.toFixed(4)}&index=parcel&limit=1`, { signal: AbortSignal.timeout(4000) });
    const p = ((await res.json()) as { features?: Array<{ properties?: { city?: string } }> }).features?.[0]?.properties;
    return p?.city ?? null;
  } catch {
    return null;
  }
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });

/** Logo pour papier blanc : lettres blanches passées à l'encre, ombre retirée, or gardé. */
async function paperLogo(): Promise<HTMLCanvasElement | null> {
  const img = await loadImage(bseLogo);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0);
  const image = ctx.getImageData(0, 0, c.width, c.height);
  const d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const [max, min] = [Math.max(d[i]!, d[i + 1]!, d[i + 2]!), Math.min(d[i]!, d[i + 1]!, d[i + 2]!)];
    if (max - min > 40) continue; // l'or
    d[i + 3] = (d[i + 3]! * max) / 255;
    d[i] = 10;
    d[i + 1] = d[i + 2] = 15;
  }
  ctx.putImageData(image, 0, 0);
  return c;
}

/** Pages du tirage, une par feuille. `missing` : des images de carte n'ont pas pu être chargées. */
export async function renderSheets(job: PrintJob): Promise<{ pages: PdfPage[]; missing: boolean }> {
  const layout = layoutOf(job.paper, job.orientation);
  const { frame } = layout;
  const style = await paperStyle(job.map, job.hidden);
  const [logo] = await Promise.all([paperLogo(), ...['700 10px Rajdhani', '600 10px Rajdhani', '500 10px "JetBrains Mono"'].map((f) => document.fonts.load(f))]);

  const holder = document.createElement('div');
  holder.style.cssText = `position:fixed;left:-20000px;top:0;width:${frame.w * PX_PER_MM}px;height:${frame.h * PX_PER_MM}px`;
  document.body.appendChild(holder);
  const zoom = zoomFor(job.lat0, job.scale, PX_PER_MM);
  const m = new MlMap({
    container: holder,
    style,
    center: job.sheets[0]!.center,
    zoom,
    interactive: false,
    attributionControl: false,
    trackResize: false,
    fadeDuration: 0,
    maxCanvasSize: [8192, 8192],
    pixelRatio: DPI[job.paper] / 96,
    canvasContextAttributes: { preserveDrawingBuffer: true },
  });
  let missing = false;
  m.on('error', () => (missing = true));
  // Symboles et motifs : des images fabriquées par l'app, absentes du style.
  m.on('style.load', () => {
    // Sur le papier, pas d'heure de pose : l'icône est redessinée sans elle, sous le même nom.
    const pixelRatio = DPI[job.paper] / 96;
    for (const o of job.objects) {
      const key = objectImageKey(o);
      const image = m.hasImage(key) ? null : renderObjectImage({ ...o, pending: false, style: { ...o.style, showTime: false } }, pixelRatio, () => {});
      if (image) m.addImage(key, image, { pixelRatio });
    }
    for (const id of job.map.listImages()) {
      const img = job.map.getImage(id);
      if (img && !m.hasImage(id)) m.addImage(id, { width: img.data.width, height: img.data.height, data: new Uint8Array(img.data.data) }, { pixelRatio: img.pixelRatio, sdf: img.sdf });
    }
  });
  try {
    const pages: PdfPage[] = [];
    for (const [i, sheet] of job.sheets.entries()) {
      job.onPage(i + 1);
      const town = nearestTown(sheet.center);
      if (i > 0) m.jumpTo({ center: sheet.center, zoom });
      await settled(m);
      pages.push(await composePage(job, layout, sheet, i, m.getCanvas(), logo, await town));
    }
    return { pages, missing };
  } finally {
    m.remove();
    holder.remove();
  }
}

async function composePage(job: PrintJob, layout: Layout, sheet: Sheet, index: number, picture: HTMLCanvasElement, logo: HTMLCanvasElement | null, town: string | null): Promise<PdfPage> {
  const { frame, footer } = layout;
  const { t } = job;
  const k = DPI[job.paper] / 25.4;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(layout.w * k);
  canvas.height = Math.round(layout.h * k);
  const ctx = canvas.getContext('2d')!;
  // Tout est dessiné en millimètres de papier.
  ctx.scale(canvas.width / layout.w, canvas.height / layout.h);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, layout.w, layout.h);
  ctx.drawImage(picture, frame.x, frame.y, frame.w, frame.h);

  const text = (s: string, x: number, y: number, size: number, { font = 'Rajdhani', weight = 600, color = INK, align = 'left' as CanvasTextAlign, max = undefined as number | undefined } = {}) => {
    ctx.font = `${weight} ${size}px ${font}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(s, x, y, max);
  };
  const mono = { font: '"JetBrains Mono"', weight: 500 };

  // Quadrillage et coordonnées des bords.
  const grid = job.grid ? paperGrid(sheet.center, job.lat0, job.scale, frame, job.format) : null;
  if (grid) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(frame.x, frame.y, frame.w, frame.h);
    ctx.clip();
    for (const [width, color] of [[0.45, 'rgba(255,255,255,0.45)'], [0.18, 'rgba(10,15,15,0.8)']] as const) {
      ctx.lineWidth = width;
      ctx.strokeStyle = color;
      for (const line of grid.lines) {
        ctx.beginPath();
        line.forEach(([x, y], n) => (n ? ctx.lineTo(frame.x + x, frame.y + y) : ctx.moveTo(frame.x + x, frame.y + y)));
        ctx.stroke();
      }
    }
    ctx.restore();
    for (const l of grid.labels) {
      const flat = l.side === 'top' || l.side === 'bottom';
      ctx.save();
      ctx.translate(flat ? frame.x + l.at : l.side === 'left' ? frame.x - 1.4 : frame.x + frame.w + 1.4, flat ? (l.side === 'top' ? frame.y - 1.4 : frame.y + frame.h + 3.5) : frame.y + l.at);
      if (!flat) ctx.rotate(l.side === 'left' ? -Math.PI / 2 : Math.PI / 2);
      text(l.text, 0, 0, 2.9, { ...mono, align: 'center' });
      ctx.restore();
    }
  }
  ctx.lineWidth = 0.4;
  ctx.strokeStyle = INK;
  ctx.strokeRect(frame.x, frame.y, frame.w, frame.h);

  // Cartouche : logo et titre à gauche, informations à droite, filets dorés.
  const y = footer.y;
  const right = footer.x + footer.w;
  const block = 60;
  ctx.fillStyle = GOLD;
  ctx.fillRect(footer.x, y, footer.w, 0.9);
  ctx.fillRect(footer.x + block, y + 3.5, 0.35, footer.h - 4);
  if (logo) ctx.drawImage(logo, footer.x, y + 4, (25 * logo.width) / logo.height, 25);
  const tx = footer.x + 24;
  const tw = block - 26;
  text(job.title.toUpperCase(), tx, y + 9, 5, { weight: 700, max: tw });
  if (town) text(town, tx, y + 13.8, 3.2, { max: tw });
  if (job.sheets.length > 1) text(t('print.sheetOf', { name: sheet.name, n: index + 1, total: job.sheets.length }), tx, y + 18.6, 3.2, { max: tw });
  text(new Date().toLocaleDateString(job.language, { day: '2-digit', month: '2-digit', year: 'numeric' }), tx, y + 23.4, 2.9, { ...mono, color: GREY });
  text('BSE MapLink', tx, y + 28, 3, { weight: 700, color: '#8A6D12' });

  const x0 = footer.x + block + 5;
  const north = 34;
  const info = right - north - x0;
  const plane = planeAt(sheet.center, job.lat0, job.scale);
  const corner = (sx: number, sy: number) => formatCoords(...plane.toLonLat((sx * frame.w) / 2, (sy * frame.h) / 2), job.format);
  const cell = (label: string, value: string, x: number, cy: number, w: number) => {
    text(label.toUpperCase(), x, cy, 2.4, { weight: 700, color: GREY, max: w });
    text(value, x, cy + 4, 2.7, { ...mono, max: w });
  };
  text(t('print.scale').toUpperCase(), x0, y + 4.8, 2.4, { weight: 700, color: GREY });
  text(`1:${job.scale.toLocaleString('fr-FR').replace(/\s/g, ' ')}`, x0, y + 10.6, 6, { weight: 700 });
  const zone = job.format === 'mgrs' || job.format === 'utm' ? ` ${utmZone(...sheet.center)}` : '';
  const formatName = { latlon: 'DD', dmm: 'DMM', dms: 'DMS', mgrs: 'MGRS', utm: 'UTM' }[job.format];
  const cx = x0 + 25;
  if (grid) {
    const cw = (info - 25) / 2 - 2;
    cell(t('print.southWest'), corner(-1, 1), cx, y + 4.8, cw);
    cell(t('print.northEast'), corner(1, -1), cx + cw + 3, y + 4.8, cw);
    cell(t('print.grid'), `${grid.step} · ${formatName}${zone} · WGS84`, cx, y + 12.8, info - 27);
  }

  // Barre d'échelle dans l'unité de l'utilisateur.
  const [unit, unitName] = job.distanceUnit === 'imperial' ? [1609.344, 'mi'] : job.distanceUnit === 'yards' ? [0.9144, 'yd'] : [1000, 'km'];
  const lengths = unit < 1 ? [100, 200, 400, 1000, 2000, 4000] : [0.1, 0.2, 0.4, 0.5, 1, 2, 4, 5, 10];
  const toMm = (n: number) => (n * unit * 1000) / job.scale;
  const length = lengths.filter((n) => toMm(n) <= Math.min(info - 8, 110)).pop() ?? lengths[0]!;
  const quarter = toMm(length) / 4;
  const by = y + 22.2;
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? '#fff' : INK;
    ctx.fillRect(x0 + i * quarter, by, quarter, 1.5);
  }
  ctx.lineWidth = 0.2;
  ctx.strokeRect(x0, by, quarter * 4, 1.5);
  for (const i of [0, 2, 4]) text(`${((length * i) / 4).toLocaleString(job.language)}${i === 4 ? ` ${unitName}` : ''}`, x0 + i * quarter, by - 1, 2.5, { ...mono, align: i ? 'center' : 'left' });
  text(t('print.check', { mm: (Math.round(quarter * 40) / 10).toLocaleString(job.language) }), x0, y + 27, 2.5, { color: GREY, max: info });
  const credits = [...new Set(Object.entries(job.map.getStyle().sources).flatMap(([id, s]) => ('attribution' in s && (s.type === 'raster' || id === RELIEF_LAYER) && s.attribution ? [s.attribution.replace(/<[^>]+>/g, '')] : [])))];
  text(`${t('print.sources')} ${credits.join(' · ')}`, x0, y + 30.6, 2.5, { color: GREY, max: info });

  // Les trois nords ; le nord géographique est en haut de la feuille.
  const [lon, lat] = sheet.center;
  const now = new Date();
  const declAt = (d: Date) => geomagnetism.model(d, { allowOutOfBoundsModel: true }).point([lat, lon]).decl;
  const decl = declAt(now);
  const yearly = declAt(new Date(now.getTime() + 365.25 * 86_400_000)) - decl;
  const conv = grid && zone ? convergence(lon, lat) : null;
  const angle = (d: number) => {
    const deg = `${Math.abs(d).toFixed(1)}°`;
    const mils = `${toMils(Math.abs(d))} ‰`;
    return `${job.angleUnit === 'deg' ? deg : job.angleUnit === 'mils' ? mils : `${deg} (${mils})`} ${d < 0 ? t('print.west') : t('print.east')}`;
  };
  const nx = right - north + 13;
  const ny = y + 16.5;
  const arrow = (degrees: number, name: string, color: string, len: number) => {
    // Angles agrandis pour se lire ; les valeurs exactes sont écrites dessous.
    const a = Math.sign(degrees) * Math.min(28, 10 + Math.abs(degrees) * 2) * (Math.PI / 180);
    const [ex, ey] = [nx + Math.sin(a) * len, ny - Math.cos(a) * len];
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = 0.35;
    ctx.beginPath();
    ctx.moveTo(nx, ny);
    ctx.lineTo(ex, ey);
    ctx.stroke();
    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(a);
    ctx.beginPath();
    ctx.moveTo(0, -1.4);
    ctx.lineTo(0.8, 0.8);
    ctx.lineTo(-0.8, 0.8);
    ctx.fill();
    ctx.restore();
    text(name, ex + Math.sign(degrees) * 2.6, ey - (degrees ? 0 : 2), 2.5, { weight: 700, align: 'center', color });
  };
  arrow(0, t('print.trueNorth'), INK, 9.5);
  arrow(decl, t('print.magneticNorth'), '#A8231C', 9);
  if (conv !== null) arrow(conv, t('print.gridNorth'), GREY, 9);
  const nlx = right - north + 1;
  const rows = [
    `${t('print.declination')} ${angle(decl)}`,
    `${yearly < 0 ? '−' : '+'}${Math.abs(yearly).toFixed(2)}° ${t('print.perYear')} · WMM2025`,
    ...(conv !== null ? [`${t('print.convergence')} ${angle(conv)}`, `${t('print.gridToMagnetic')} ${angle(decl - conv)}`] : []),
  ];
  rows.forEach((r, i) => text(r, nlx, y + 20.4 + i * 3.5, 2.5, { color: INK, max: north - 1 }));

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.9));
  if (!blob) throw new Error('canvas');
  const px: [number, number] = [canvas.width, canvas.height];
  canvas.width = canvas.height = 0; // rend la mémoire tout de suite (iPhone)
  return { jpeg: new Uint8Array(await blob.arrayBuffer()), px, mm: [layout.w, layout.h] };
}

/** Imprime les pages depuis un cadre caché, au format de papier choisi. */
export async function printPages(pages: readonly PdfPage[], paper: Paper, orientation: Orientation, title: string): Promise<void> {
  const [short, long] = PAPERS[paper];
  const [w, h] = orientation === 'portrait' ? [short, long] : [long, short];
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(frame);
  const doc = frame.contentDocument!;
  doc.title = title;
  const css = doc.createElement('style');
  css.textContent = `@page{size:${w}mm ${h}mm;margin:0}body{margin:0}img{display:block;width:${w}mm;height:${h - 0.2}mm;break-after:page}img:last-child{break-after:auto}`;
  doc.head.appendChild(css);
  const urls = pages.map((p) => URL.createObjectURL(new Blob([p.jpeg], { type: 'image/jpeg' })));
  await Promise.all(
    urls.map((url) => {
      const img = doc.createElement('img');
      img.src = url;
      doc.body.appendChild(img);
      return img.decode().catch(() => {});
    }),
  );
  // Le navigateur prend le nom du document ouvert pour le fichier proposé.
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
  window.setTimeout(() => {
    urls.forEach((u) => URL.revokeObjectURL(u));
    frame.remove();
  }, 60_000);
}
