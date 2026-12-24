import { describe, expect, it } from 'vitest';
import { pdfOf } from './pdf';
import { convergence, layoutOf, paperGrid, planeAt, scaleFitting, sheetsFor, zoomFor, type View } from './sheet';

const center: [number, number] = [1.3083, 43.8715];
const view: View = { center, width: 4000, height: 2400 };

describe('carte imprimée (D127)', () => {
  it('au 1:10 000, un kilomètre du terrain fait 100 mm', () => {
    const plane = planeAt(center, center[1], 10_000);
    const [x] = plane.toMm(center[0] + 1000 / ((40_075_016.686 / 360) * Math.cos((center[1] * Math.PI) / 180)), center[1]);
    expect(x).toBeCloseTo(100, 3);
    const back = plane.toLonLat(...plane.toMm(1.32, 43.88));
    expect(back[0]).toBeCloseTo(1.32, 9);
    expect(back[1]).toBeCloseTo(43.88, 9);
    // Le zoom de la carte dessinée donne la même échelle : un monde de 512 px × 2^z.
    expect((512 * 2 ** zoomFor(0, 10_000, 4)) / 4).toBeCloseTo((40_075_016.686 * 1000) / 10_000, 3);
  });

  it('les feuilles couvrent l\'écran et se touchent bord à bord', () => {
    const { frame } = layoutOf('A4', 'portrait');
    const { cols, rows, sheets } = sheetsFor(view, 10_000, frame);
    expect([cols, rows, sheets[0]!.name, sheets.at(-1)!.name]).toEqual([3, 1, 'A1', 'C1']);
    const plane = planeAt(sheets[0]!.center, center[1], 10_000);
    expect(plane.toMm(...sheets[1]!.center)[0]).toBeCloseTo(frame.w, 6);
    expect(sheetsFor({ ...view, width: 1e6 }, 10_000, frame)).toMatchObject({ cols: 6, clipped: true });
    expect(scaleFitting(view, layoutOf('A4', 'landscape').frame)).toBe(20_000);
    expect(scaleFitting({ ...view, width: 1e6 }, frame)).toBe(50_000);
  });

  it('coordonnées des bords dans le format choisi', () => {
    const { frame } = layoutOf('A4', 'portrait');
    const texts = (f: Parameters<typeof paperGrid>[4], scale = 10_000) => paperGrid(center, center[1], scale, frame, f);
    const top = (g: ReturnType<typeof paperGrid>) => g.labels.filter((l) => l.side === 'top').map((l) => l.text);
    // Mêmes repères que la carte d'exemple : 31T CJ, abscisse 64, ordonnées 59 et 60 ; 1°18' et 1°19'.
    expect(texts('mgrs').step).toBe('1 km');
    expect(top(texts('mgrs'))).toContain('64');
    expect(texts('mgrs').labels.filter((l) => l.side === 'left').map((l) => l.text)).toEqual(expect.arrayContaining(['59']));
    expect(top(texts('mgrs', 2500))[0]).toMatch(/^\d{3}$/);
    expect(top(texts('utm')).every((s) => /^36\d 000$|^36\d 500$/.test(s))).toBe(true);
    expect(top(texts('dmm'))).toContain("1°18.4'E");
    expect(top(texts('dms'))).toContain("1°18'30\"E");
    expect(top(texts('latlon'))).toContain('1.310°E');
  });

  it('convergence du quadrillage comme sur la carte d\'exemple : 1,2° ouest', () => {
    expect(convergence(...center)).toBeCloseTo(-1.17, 1);
  });

  it('PDF : une page par feuille, table des objets juste', async () => {
    const page = { jpeg: new Uint8Array([255, 216, 255, 217]), px: [10, 20] as [number, number], mm: [210, 297] as [number, number] };
    const pdf = new TextDecoder('latin1').decode(await pdfOf([page, page], 'Forêt').arrayBuffer());
    expect(pdf).toContain('/Count 2');
    expect(pdf).toContain('/MediaBox [0 0 595.28 841.89]');
    const start = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(start, start + 4)).toBe('xref');
    const offsets = [...pdf.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(pdf.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
  });
});
