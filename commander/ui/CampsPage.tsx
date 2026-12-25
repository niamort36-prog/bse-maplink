import { useState, type FormEvent } from 'react';
import type { AppView, CampView } from '../src/protocol';
import { BrainPanel } from './BrainPanel';
import { LINK_LABEL, linkStatus, send, useCommand } from './client';
import { DiscordForm, DiscordPanel } from './DiscordForm';
import { InitiativeForm } from './InitiativeForm';
import { PersonaForm } from './PersonaForm';
import { ScenarioForm } from './ScenarioForm';

const LIMITS_LABEL = { playArea: 'Zone de jeu', bounds: 'Emprise de la partie' } as const;

function CampCard({ camp, api, personas, hasToken }: { camp: CampView; api: string; personas: AppView['personas']; hasToken: boolean }) {
  const [form, setForm] = useState({ api, link: '', callsign: '' });
  const { busy, error, run } = useCommand();
  const profile = camp.state?.profile;
  const linked = camp.link !== 'none' && camp.link !== 'lost';

  const join = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(camp.side, 'join', form);
      setForm((f) => ({ ...f, link: '' }));
    });
  };
  const leave = () => {
    if (window.confirm(`Retirer ${profile?.callsign ?? 'ce commandant'} de la partie ? Il faudra une nouvelle invitation pour revenir.`)) void run(() => send(camp.side, 'leave'));
  };
  const field = (name: keyof typeof form, label: string, extra: { type?: string; placeholder?: string; minLength?: number; maxLength?: number } = {}) => (
    <div className="field">
      <label htmlFor={`${camp.side}-${name}`}>{label}</label>
      <input id={`${camp.side}-${name}`} required autoComplete="off" value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} {...extra} />
    </div>
  );

  return (
    <section className="panel">
      <div className="topbar">
        <h2>Commandant {camp.side}</h2>
        <span className="badge" data-status={linkStatus(camp.link)}>{LINK_LABEL[camp.link]}</span>
      </div>
      {camp.error && <p className="notice">{camp.error}</p>}
      {linked ? (
        <>
          {profile && (
            <dl className="facts">
              <dt>Indicatif</dt><dd>{profile.callsign ?? profile.nickname}</dd>
              <dt>Équipe</dt><dd>{profile.team?.name ?? 'Aucune'}</dd>
              <dt>Partie</dt><dd>{profile.game.name}</dd>
              <dt>Limites du terrain</dt>
              <dd>{camp.limits.source ? LIMITS_LABEL[camp.limits.source] : 'Aucune : tracez une zone de jeu ou une emprise dans la console de MapLink.'}</dd>
            </dl>
          )}
          <button className="btn btn-danger" disabled={busy} onClick={leave}>Quitter la partie</button>
        </>
      ) : (
        <form onSubmit={join}>
          {field('api', 'Serveur MapLink', { type: 'url' })}
          {field('link', 'Lien d\'invitation', { placeholder: 'https://…/join/…' })}
          {field('callsign', 'Indicatif', { placeholder: 'Faucon', minLength: 2, maxLength: 20 })}
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Connexion…' : 'Rejoindre la partie'}</button>
        </form>
      )}
      {error && <p className="error" role="alert">{error}</p>}
      <details className="fold">
        <summary>Comportement</summary>
        <PersonaForm side={camp.side} saved={camp.settings.persona} personas={personas} />
      </details>
      <details className="fold">
        <summary>Scénario</summary>
        <ScenarioForm side={camp.side} settings={camp.settings} />
      </details>
      <details className="fold">
        <summary>Initiatives</summary>
        <InitiativeForm side={camp.side} settings={camp.settings} />
      </details>
      <details className="fold">
        <summary>Discord</summary>
        <DiscordForm camp={camp} hasToken={hasToken} />
      </details>
    </section>
  );
}

function WeatherPanel({ weather }: { weather: NonNullable<AppView['weather']> }) {
  return (
    <section className="panel brain">
      <div className="topbar">
        <h2>Météo et lumière</h2>
        <span className="badge" data-status={weather.error ? 'offline' : weather.text ? 'online' : undefined}>{weather.error ? 'Météo indisponible' : weather.text ? 'À jour' : 'En attente'}</span>
      </div>
      <p className="small">{weather.text ?? 'Dès qu\'un commandant rejoint une partie avec une zone de jeu ou une emprise, la météo du lieu apparaît ici.'}</p>
      {weather.error && <p className="notice small">{weather.error} Nouvel essai toutes les minutes ; jour, nuit et lune restent calculés sur ce PC.</p>}
      <p className="small dim">Source : <a href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo</a>, {weather.hasKey ? 'avec votre clé' : 'service gratuit, sans clé'}. Seul part un point arrondi au kilomètre.</p>
    </section>
  );
}

export function CampsPage({ view }: { view: AppView }) {
  return (
    <main className="camps">
      <p className="notice">
        Dans la console de MapLink, créez une invitation de grade <strong>Commandant</strong> pour chaque équipe, puis collez son lien ici. Un seul commandant suffit. Cette page montre les deux
        camps : elle est réservée à l'orga.
      </p>
      <BrainPanel view={view} />
      {view.weather && <WeatherPanel weather={view.weather} />}
      {view.discord && <DiscordPanel discord={view.discord} />}
      <div className="camps-grid">
        {view.camps.map((c) => <CampCard key={c.side} camp={c} api={view.api} personas={view.personas} hasToken={!!view.discord?.hasToken} />)}
      </div>
    </main>
  );
}
