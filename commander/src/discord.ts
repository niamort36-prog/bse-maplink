import type { Client, ClientOptions, TextChannel } from 'discord.js';
import type { ChannelView, DiscordView } from './protocol';

/*
 * Le bot Discord, partagé par les deux camps : il ne fait que porter des textes. Un message n'est lu que dans un salon
 * demandé, et remis avec l'identifiant de ce salon ; c'est `Camps` qui le donne au seul commandant concerné.
 */

export interface DiscordMessage {
  id: string;
  channelId: string;
  authorId: string;
  author: string;
  text: string;
  /** Le bot est mentionné, ou on répond à un de ses messages. */
  mentioned: boolean;
  roles: readonly string[];
}
export interface Wanted {
  channelId: string;
  /** Lire tout le salon demande « Message Content Intent » dans le portail Discord. */
  readAll: boolean;
}
export type Delivery = 'sent' | 'refused' | 'offline';
/** Ce que le reste du module attend de Discord ; doublé dans les tests. */
export interface DiscordPort {
  view: () => DiscordView;
  channel: (id: string) => ChannelView | null;
  /** Salons à écouter. Appelé à chaque changement : ne fait rien si rien n'a changé. */
  want: (channels: readonly Wanted[]) => void;
  send: (channelId: string, text: string, nonce: string) => Promise<Delivery>;
  stop: () => void;
}

const MAX_TEXT = 500;
const RETRY_MS = 30_000;

export class Discord implements DiscordPort {
  private client: Client | null = null;
  private wanted: readonly Wanted[] = [];
  private readAll = false;
  private status: DiscordView['status'] = 'off';
  private error: string | null = null;
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly token: string | undefined,
    private readonly onMessage: (m: DiscordMessage) => void,
    private readonly onChange: () => void,
    private readonly options: Partial<ClientOptions> = {},
  ) {}

  view(): DiscordView {
    return { hasToken: !!this.token, status: this.status, error: this.error, botName: this.client?.user?.username ?? null, appId: this.client?.application?.id ?? null };
  }

  channel(id: string): ChannelView | null {
    if (!this.client?.isReady()) return null;
    const c = this.client.channels.cache.get(id);
    if (!c) return { name: null, server: null, isPublic: false, error: 'Salon introuvable : vérifiez l\'identifiant, et invitez le bot sur ce serveur.' };
    if (!c.isTextBased() || !('guild' in c) || c.isThread()) return { name: null, server: null, isPublic: false, error: 'Ce n\'est pas un salon textuel.' };
    const me = c.guild.members.me;
    const mine = me && c.permissionsFor(me);
    const able = mine?.has('ViewChannel') && mine.has('SendMessages');
    return {
      name: c.name,
      server: c.guild.name,
      isPublic: c.permissionsFor(c.guild.roles.everyone).has('ViewChannel'),
      error: able ? null : 'Le bot n\'a pas le droit de voir ce salon ou d\'y écrire : ajoutez-le aux permissions du salon.',
    };
  }

  want(channels: readonly Wanted[]): void {
    if (JSON.stringify(channels) === JSON.stringify(this.wanted)) return;
    this.wanted = channels;
    const readAll = channels.some((c) => c.readAll);
    if (!channels.length) this.close();
    // Ce que Discord accepte de montrer se demande à la connexion : en changer oblige à se reconnecter.
    else if (!this.client || readAll !== this.readAll) void this.open(readAll);
  }

  async send(channelId: string, text: string, nonce: string): Promise<Delivery> {
    if (!this.client?.isReady() || this.status !== 'online') return 'offline';
    const c = this.client.channels.cache.get(channelId) as TextChannel | undefined;
    if (!c?.isTextBased()) return 'refused';
    try {
      // `nonce` : Discord ne publie pas deux fois le même envoi. Aucune mention ne notifie qui que ce soit.
      await c.send({ content: text, allowedMentions: { parse: [], repliedUser: false }, nonce, enforceNonce: true });
      return 'sent';
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0;
      return status >= 400 && status < 500 ? 'refused' : 'offline';
    }
  }

  stop(): void {
    this.wanted = [];
    this.close();
  }

  private close(): void {
    this.generation++;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    void this.client?.destroy();
    this.client = null;
    this.set('off');
  }

  private set(status: DiscordView['status'], error: string | null = null): void {
    if (status === this.status && error === this.error) return;
    this.status = status;
    this.error = error;
    this.onChange();
  }

  private async open(readAll: boolean): Promise<void> {
    this.close();
    if (!this.token) return;
    const mine = this.generation;
    this.readAll = readAll;
    this.set('connecting');
    // Chargé seulement si on s'en sert.
    const { Client, GatewayIntentBits: I } = await import('discord.js');
    if (mine !== this.generation) return;
    const client = new Client({ ...this.options, intents: [I.Guilds, I.GuildMessages, ...(readAll ? [I.MessageContent] : [])], allowedMentions: { parse: [], repliedUser: false } });
    this.client = client;
    const current = (f: () => void) => () => mine === this.generation && f();
    const online = current(() => this.set('online'));
    const lost = current(() => this.set('offline', 'Liaison avec Discord coupée, nouvel essai en cours.'));
    client.on('clientReady', online).on('shardReady', online).on('shardResume', online).on('shardDisconnect', lost).on('shardReconnecting', lost);
    const refreshed = current(() => this.onChange());
    for (const e of ['channelUpdate', 'channelDelete', 'roleUpdate', 'guildCreate', 'guildDelete', 'guildMemberUpdate'] as const) client.on(e, refreshed);
    // Sans écouteur, une erreur de liaison arrêterait tout le programme.
    client.on('error', lost);
    client.on('messageCreate', (m) => {
      const me = client.user?.id;
      if (mine !== this.generation || !me || m.author.bot || m.webhookId || m.system || !this.wanted.some((w) => w.channelId === m.channelId)) return;
      const named = m.guild?.members.me?.displayName ?? client.user!.username;
      const text = m.cleanContent.replaceAll(`@${named}`, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
      if (!text) return;
      this.onMessage({
        id: m.id, channelId: m.channelId, authorId: m.author.id, author: m.member?.displayName ?? m.author.displayName, text,
        // Taper le nom du bot propose aussi son rôle, qui porte le même nom.
        mentioned: m.mentions.users.has(me) || m.mentions.roles.some((r) => r.tags?.botId === me),
        roles: [...(m.member?.roles.cache.keys() ?? [])],
      });
    });
    try {
      await client.login(this.token);
    } catch (err) {
      if (mine !== this.generation) return;
      // Le message d'origine n'est pas repris : il pourrait contenir un morceau de requête.
      const text = `${(err as { code?: unknown }).code} ${(err as Error).message}`;
      const known = /TokenInvalid|invalid token|401/i.test(text)
        ? 'Jeton Discord refusé : vérifiez DISCORD_TOKEN dans commander/.env, puis relancez.'
        : /disallowed intents|DisallowedIntents/i.test(text)
          ? 'Discord refuse la lecture de tout le salon : activez « Message Content Intent » dans le portail Discord (rubrique Bot), ou choisissez « Quand on le mentionne ».'
          : null;
      this.close();
      this.set(known ? 'error' : 'offline', known ?? 'Discord injoignable, nouvel essai dans 30 s.');
      // Seule une panne se répare toute seule.
      this.timer = setTimeout(() => void this.open(readAll), known ? 10 * RETRY_MS : RETRY_MS);
    }
  }
}
