import { useId, useState, type FormEvent } from 'react';
import type { Settings } from '../src/profile';
import type { CampView, DiscordView } from '../src/protocol';
import { send, useCommand } from './client';

const STATUS: Record<DiscordView['status'], string> = { off: 'Aucun salon relié', connecting: 'Connexion…', online: 'Discord en liaison', offline: 'Discord injoignable', error: 'À corriger' };
/** Voir les salons (1024) et envoyer des messages (2048), rien de plus. */
const inviteUrl = (appId: string) => `https://discord.com/oauth2/authorize?client_id=${appId}&scope=bot&permissions=3072`;

export function DiscordPanel({ discord }: { discord: DiscordView }) {
  return (
    <section className="panel brain">
      <div className="topbar">
        <h2>Discord</h2>
        <span className="badge" data-status={discord.status === 'online' ? 'online' : 'offline'}>{discord.hasToken ? STATUS[discord.status] : 'Non configuré'}</span>
      </div>
      {!discord.hasToken && <p className="small dim">Facultatif. Écrivez le jeton de votre bot dans <code>commander/.env</code> (ligne <code>DISCORD_TOKEN=</code>), puis relancez. Ne le collez nulle part ailleurs.</p>}
      {discord.error && <p className="notice small">{discord.error}</p>}
      {discord.hasToken && <p className="small dim">{discord.botName ? `Bot « ${discord.botName} ». ` : ''}Chaque salon doit être privé à son équipe, sinon l'adversaire lit les plans. Seuls les textes de l'IA y partent.</p>}
      {discord.appId && <a href={inviteUrl(discord.appId)} target="_blank" rel="noreferrer">Inviter ce bot sur un serveur Discord</a>}
    </section>
  );
}

export function DiscordForm({ camp, hasToken }: { camp: CampView; hasToken: boolean }) {
  const id = useId();
  const { busy, error, run } = useCommand();
  const { side, settings, discord: { active, channel } } = camp;
  const [draft, setDraft] = useState<Settings['discord'] | null>(null);
  const v = draft ?? settings.discord;
  const set = (patch: Partial<Settings['discord']>) => setDraft({ ...v, ...patch });
  const stale = settings.discord.channelId !== '' && !active;
  const team = camp.state?.profile.team?.name;
  const save = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      await send(side, 'settings', { discord: v });
      setDraft(null);
    });
  };

  if (!hasToken) return <p className="small dim">Ajoutez d'abord le jeton du bot (voir « Discord » en haut de la page).</p>;
  return (
    <form onSubmit={save}>
      {!team && <p className="small dim">Rejoignez d'abord la partie : le salon est choisi pour une équipe précise.</p>}
      {stale && team && <p className="notice small">Ce salon a été choisi pour une autre partie ou une autre équipe : il est coupé. Vérifiez qu'il est bien celui de « {team} », puis confirmez.</p>}
      {channel?.error && <p className="notice small">{channel.error}</p>}
      {channel?.isPublic && <p className="error small" role="alert">Tout le serveur Discord peut lire ce salon : l'adversaire y verrait les plans. Rendez-le privé à l'équipe.</p>}
      {channel?.name && !channel.error && <p className="small">Relié à <strong>#{channel.name}</strong>, sur « {channel.server} ».</p>}
      <div className="field">
        <label htmlFor={`${id}-channel`}>Identifiant du salon</label>
        <input id={`${id}-channel`} inputMode="numeric" autoComplete="off" pattern="\d{17,20}" title="17 à 20 chiffres" value={v.channelId} onChange={(e) => set({ channelId: e.target.value.trim() })} />
        <span className="hint">Dans Discord : Paramètres, Avancés, « Mode développeur », puis clic droit sur le salon, « Copier l'identifiant ». Vide : pas de salon.</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-listen`}>Il répond</label>
        <select id={`${id}-listen`} value={v.listen} onChange={(e) => set({ listen: e.target.value as Settings['discord']['listen'] })}>
          <option value="mention">Quand on le mentionne</option>
          <option value="all">Aux questions, en lisant tout le salon</option>
        </select>
        <span className="hint">{v.listen === 'all' ? 'Demande « Message Content Intent », à activer dans le portail Discord, rubrique Bot.' : 'Il ne voit que les messages qui le mentionnent : une urgence réelle écrite sans le mentionner lui échappe.'}</span>
      </div>
      <div className="field">
        <label htmlFor={`${id}-role`}>Rôle qui donne des directives (facultatif)</label>
        <input id={`${id}-role`} inputMode="numeric" autoComplete="off" pattern="\d{17,20}" title="17 à 20 chiffres" value={v.roleId} onChange={(e) => set({ roleId: e.target.value.trim() })} />
        <span className="hint">Identifiant du rôle. Les autres membres reçoivent une réponse, mais ne peuvent faire donner aucun ordre.</span>
      </div>
      <button className="btn btn-primary" disabled={busy || !team || (!draft && !stale)}>{stale && !draft ? 'Confirmer ce salon' : 'Enregistrer'}</button>
      {error && <p className="error" role="alert">{error}</p>}
    </form>
  );
}
