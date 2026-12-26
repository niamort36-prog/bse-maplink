import { useId, useState, type FormEvent } from 'react';
import { canFight } from '../src/limits';
import type { CampView } from '../src/protocol';
import { send, useCommand } from './client';

export function InitiativeForm({ camp: { side, settings, state } }: { camp: CampView }) {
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

  const zones = (state?.zones ?? []).filter(canFight);
  const { combatZoneId } = settings;
  const missing = combatZoneId !== null && !zones.some((z) => z.id === combatZoneId);

  return (
    <form onSubmit={save}>
      <div className="field">
        <label htmlFor={`${id}-combat`}>Zone de combat</label>
        <select id={`${id}-combat`} value={combatZoneId ?? ''} disabled={busy || !state} onChange={(e) => void run(() => send(side, 'settings', { combatZoneId: e.target.value || null }))}>
          <option value="">Tout le terrain</option>
          {zones.map((z) => (
            <option key={z.id} value={z.id}>{z.name || 'Zone sans nom'}</option>
          ))}
          {missing && <option value={combatZoneId}>Zone introuvable</option>}
        </select>
        <span className="hint">
          {missing && state ? 'La zone choisie n\'existe plus ou cette équipe ne la voit pas : il agit sur tout le terrain.' : state ? 'Une zone tracée dans la console de MapLink et visible de cette équipe. Il n\'enverra personne en dehors.' : 'À choisir une fois la partie rejointe.'}
        </span>
      </div>
      <label className="check">
        <input type="checkbox" checked={settings.usePerks} disabled={busy} onChange={(e) => void run(() => send(side, 'settings', { usePerks: e.target.checked }))} /> Perks : il peut les lancer et dépenser les points de l'équipe (en Validation, vous confirmez chacun)
      </label>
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
