/** Page d'un PDF : une image JPEG pleine page, taille du papier en millimètres. */
export interface PdfPage {
  jpeg: Uint8Array<ArrayBuffer>;
  px: [number, number];
  mm: [number, number];
}

const utf16 = (s: string) => `<FEFF${[...Array(s.length).keys()].map((i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;

/** PDF minimal (D127) : des images JPEG telles quelles, une par page. Aucune bibliothèque nécessaire. Pur. */
export function pdfOf(pages: readonly PdfPage[], title: string): Blob {
  const enc = new TextEncoder();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const offsets: number[] = [];
  let size = 0;
  const add = (data: string | Uint8Array<ArrayBuffer>) => {
    const bytes = typeof data === 'string' ? enc.encode(data) : data;
    parts.push(bytes);
    size += bytes.length;
  };
  const object = (id: number, dict: string, stream?: Uint8Array<ArrayBuffer>) => {
    offsets[id] = size;
    add(`${id} 0 obj\n${dict}\n`);
    if (stream) {
      add('stream\n');
      add(stream);
      add('\nendstream\n');
    }
    add('endobj\n');
  };
  const first = 4;
  add('%PDF-1.4\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 3} 0 R`).join(' ')}] >>`);
  object(3, `<< /Title ${utf16(title)} /Producer (BSE MapLink) >>`);
  pages.forEach((p, i) => {
    const id = first + i * 3;
    const [w, h] = p.mm.map((v) => ((v * 72) / 25.4).toFixed(2));
    const draw = enc.encode(`q ${w} 0 0 ${h} 0 0 cm /M Do Q`);
    object(id, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${id + 1} 0 R /Resources << /XObject << /M ${id + 2} 0 R >> >> >>`);
    object(id + 1, `<< /Length ${draw.length} >>`, draw);
    object(id + 2, `<< /Type /XObject /Subtype /Image /Width ${p.px[0]} /Height ${p.px[1]} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.jpeg.length} >>`, p.jpeg);
  });
  const xref = size;
  const count = first + pages.length * 3;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) add(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  add(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}
