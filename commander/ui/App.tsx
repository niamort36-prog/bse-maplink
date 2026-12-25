import { useState } from 'react';
import { CampsPage } from './CampsPage';
import { useApp } from './client';
import { GamePage } from './GamePage';

const PAGES = [
  { id: 'game', label: 'Partie' },
  { id: 'camps', label: 'Commandants' },
] as const;
type Page = (typeof PAGES)[number]['id'];

export function App() {
  const { view, connected } = useApp();
  const [chosen, setChosen] = useState<Page | null>(null);
  // Page d'ouverture choisie une fois pour toutes : le premier commandant qui rejoint ne doit pas chasser du second formulaire.
  if (view && !chosen) setChosen(view.camps.some((c) => c.link !== 'none') ? 'game' : 'camps');
  const page = chosen ?? 'camps';
  return (
    <div className="shell">
      <header className="shell-bar">
        <span className="brand">
          Commandant IA<small>BSE MapLink</small>
        </span>
        <nav className="tabs">
          {PAGES.map((p) => (
            <button key={p.id} className="btn" aria-current={page === p.id ? 'page' : undefined} onClick={() => setChosen(p.id)}>
              {p.label}
            </button>
          ))}
        </nav>
      </header>
      {!connected && (
        <p className="shell-alert error" role="alert">
          Le Commandant IA ne répond plus sur ce PC : relancez-le.
        </p>
      )}
      {view && (page === 'game' ? <GamePage view={view} /> : <CampsPage view={view} />)}
    </div>
  );
}
