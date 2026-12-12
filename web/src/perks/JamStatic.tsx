import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { mmss } from './PerkBar';

/**
 * Carte brouillée (D61) : neige d'écran par-dessus la carte, sans bloquer les
 * gestes. Petite toile agrandie et ~12 images/s pour ménager la batterie.
 */
export function JamStatic({ until, now }: { until: string; now: number }) {
  const { t } = useTranslation();
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const w = (c.width = 160);
    const h = (c.height = 300);
    const img = ctx.createImageData(w, h);
    let band = 0;
    let frame = 0;
    let last = 0;
    const draw = (time: number) => {
      frame = requestAnimationFrame(draw);
      if (time - last < 80) return;
      last = time;
      band = (band + 7) % h;
      const d = img.data;
      for (let y = 0; y < h; y++) {
        // Bandes de balayage plus claires, comme un écran qui décroche.
        const boost = Math.abs(y - band) < 6 ? 70 : y % 3 === 0 ? -30 : 0;
        for (let x = 0; x < w; x++) {
          const v = Math.max(0, Math.min(255, Math.random() * 255 + boost));
          const i = (y * w + x) * 4;
          d[i] = d[i + 1] = d[i + 2] = v;
          d[i + 3] = 255;
        }
      }
      ctx.putImageData(img, 0, 0);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <div className="jam-static" role="alert">
      <canvas ref={canvas} aria-hidden />
      <div className="jam-static-label">
        <strong>{t('perks.mapJammed')}</strong>
        <span className="data">{mmss(Date.parse(until) - now)}</span>
      </div>
    </div>
  );
}
