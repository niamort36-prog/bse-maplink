import { useId, useState, type FormEvent } from 'react';
import type { Settings } from '../src/profile';
import type { Side } from '../src/protocol';
import { send, useCommand } from './client';

export function InitiativeForm({ side, settings }: { side: Side; settings: Settings }) {
  const id = useId();
  const { busy, error, run } = useCommand();
  const [draft, setDraft] = useState<{ initiativeMinutes?: string; sitrepMinutes?: string; contactMinutes?: string }>({});
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(side, 'settings', Object.fromEntries(Object.entries(draft).map(([k, v]) => [k, Number(v)])));
      setDraft({});
    });
  };
  const minutes = (key: keyof typeof draft, label: string, min: number, max: number, hint: string) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input id={`${id}-${key}`} type="number" required min={min} max={max} value={draft[key] ?? settings[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} />
      <span className="hint">{hint}</span>
    </div>
  );

  return (
    <form onSubmit={save}>
      <label className="check">
        <input type="checkbox" checked={settings.missionPlan} disabled={busy} onChange={(e) => void run(() => send(side, 'settings', { missionPlan: e.target.checked }))} /> Plan de mission : il prépare des étapes, les dessine, suit les arrivées et change de plan au besoin
      </label>
      {minutes('initiativeMinutes', 'Tour d\'initiative (minutes)', 0, 30, 'En Autonome, un chef offensif reprend la situation et décide seul. 0 : jamais.')}
      {minutes('sitrepMinutes', 'Point de situation (minutes)', 0, 60, 'Envoyé à l\'équipe seulement si quelque chose a changé. 0 : jamais.')}
      {minutes('contactMinutes', 'Durée d\'un contact non confirmé (minutes)', 1, 120, 'Un contact ennemi posé par l\'IA est retiré après ce délai si personne ne le confirme.')}
      <button className="btn btn-primary" disabled={busy || !Object.keys(draft).length}>Enregistrer</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
