import { useState } from 'react';
import { BuildingsPage } from './BuildingsPage';
import { CampsPage } from './CampsPage';
import { send, useApp, useCommand } from './client';
import { GamePage } from './GamePage';

const PAGES = [
  { id: 'buildings', label: 'Bâtiments' },
  { id: 'game', label: 'Partie' },
  { id: 'camps', label: 'Commandants' },
] as const;
type Page = (typeof PAGES)[number]['id'];

export function App() {
  const { view, connected } = useApp();
  const { error, run } = useCommand();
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
        {view && <button className="btn btn-danger" disabled={view.camps.every((c) => c.settings.mode === 'mute')} onClick={() => void run(() => send(null, 'mute'))}>Couper les IA</button>}
      </header>
      {error && <p className="shell-alert error" role="alert">{error}</p>}
      {view?.camps.flatMap((c) =>
        c.alerts.map((a) => (
          <div key={a.id} className="emergency" role="alert">
            <p>
              <strong>Urgence réelle possible{c.state?.profile.team ? ` (${c.state.profile.team.name})` : ''}</strong> {new Date(a.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}, {a.from} : {a.text}
              {a.warned === false && <strong> Le canal orga n'a pas pu être prévenu.</strong>}
            </p>
            <button className="btn" onClick={() => void run(() => send(c.side, 'dismiss', { id: a.id }))}>C'est traité</button>
          </div>
        )),
      )}
      {!connected && (
        <p className="shell-alert error" role="alert">
          Le Commandant IA ne répond plus sur ce PC : relancez-le.
        </p>
      )}
      {view && (page === 'game' ? <GamePage view={view} /> : page === 'buildings' ? <BuildingsPage view={view} /> : <CampsPage view={view} />)}
    </div>
  );
}
