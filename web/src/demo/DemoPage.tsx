import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { CATEGORIES, TOURS, type Step } from './tours';
import shots from './shots.json';
import './demo.css';

type Rect = [x: number, y: number, w: number, h: number];
const rectOf = (step: Step) => (step.target ? (shots as unknown as Record<string, Record<string, Rect>>)[step.shot]?.[step.target] : undefined);
const srcOf = (shot: string) => `${import.meta.env.BASE_URL}demo/${shot}.webp`;

/** Démos de l'accueil (D110) : choix d'une visite, puis lecture pas à pas. Rien n'est envoyé ni modifié. */
export function DemoPage() {
  const { tourId } = useParams();
  const tour = TOURS.find((x) => x.id === tourId);
  return tour ? <TourPlayer key={tour.id} tour={tour} /> : <DemoMenu />;
}

function useText() {
  const { i18n } = useTranslation();
  return (x: { fr: string; en: string }) => (i18n.language === 'en' ? x.en : x.fr);
}

function DemoMenu() {
  const { t } = useTranslation();
  const tx = useText();
  // Au retour d'une visite, sa catégorie est restée ouverte.
  const opened = (useLocation().state as { category?: string } | null)?.category ?? 'intro';
  return (
    <main className="page demo-menu">
      <div className="topbar">
        <h1 style={{ margin: 0 }}>{t('demo.title')}</h1>
        <Link className="btn" to="/">{t('common.back')}</Link>
      </div>
      <p className="dim">{t('demo.intro')}</p>
      <div className="stack">
        {CATEGORIES.map((c) => (
          <details key={c.id} className="panel" open={c.id === opened}>
            <summary>
              <h2>{tx(c.title)}</h2>
              <span className="dim">{tx(c.hint)}</span>
            </summary>
            <ul className="rows">
              {c.tours.map((tour) => (
                <li key={tour.id}>
                  <Link className="btn demo-choice" to={`/demo/${tour.id}`}>
                    {tx(tour.title)}
                    <span className="dim">{t('demo.steps', { count: tour.steps.length })}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
    </main>
  );
}

function TourPlayer({ tour }: { tour: (typeof TOURS)[number] }) {
  const { t } = useTranslation();
  const tx = useText();
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);
  const step = tour.steps[index]!;
  const last = index === tour.steps.length - 1;
  const rect = rectOf(step);
  // Écran pris téléphone couché.
  const wide = step.shot.endsWith('-wide');
  const finish = () => navigate('/demo', { replace: true, state: { category: tour.category } });
  const back = () => (index === 0 ? finish() : setIndex(index - 1));
  const next = () => (last ? finish() : setIndex(index + 1));

  // Les écrans suivants sont chargés d'avance : pas de blanc entre deux étapes.
  useEffect(() => {
    for (const { shot } of tour.steps) new Image().src = srcOf(shot);
  }, [tour]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') next();
      else if (e.key === 'ArrowLeft') back();
      else if (e.key === 'Escape') finish();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  return (
    <main className="demo-tour">
      <div className="demo-stage">
        <div className={`demo-screen${wide ? ' wide' : ''}`}>
          <img src={srcOf(step.shot)} alt={t('demo.screen')} width={wide ? 1200 : 618} height={wide ? 618 : 1200} draggable={false} />
          {rect && <div className="demo-spot" style={{ left: `${rect[0]}%`, top: `${rect[1]}%`, width: `${rect[2]}%`, height: `${rect[3]}%` }} />}
        </div>
      </div>
      <section className="demo-card">
        <div className="demo-head">
          <span className="dim">{tx(tour.title)} · <span className="data">{index + 1}/{tour.steps.length}</span></span>
          {!last && <button className="link-button" onClick={finish}>{t('demo.quit')}</button>}
        </div>
        <div className="demo-text" aria-live="polite">
          <h2>{tx(step.title)}</h2>
          <p>{tx(step.text)}</p>
        </div>
        <div className="demo-nav">
          <button className="btn" onClick={back}>{t('common.back')}</button>
          <button className="btn btn-primary" onClick={next}>{t(last ? 'demo.finish' : 'demo.next')}</button>
        </div>
      </section>
    </main>
  );
}
