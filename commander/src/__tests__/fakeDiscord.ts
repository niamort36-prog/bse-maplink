import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';

/** Faux Discord : la même liaison (identification, événements) et la même API, assez pour le vrai `discord.js`. */
export const BOT = '100000000000000001';
export const SERVER = '100000000000000002';
export const ROLE = '100000000000000003';
export const BLUE_ROOM = '100000000000000011';
export const RED_ROOM = '100000000000000012';
export const OPEN_ROOM = '100000000000000013';
const MESSAGE_CONTENT = 1 << 15;
const VIEW = 1024n;
const WRITE = 2048n;

export async function fakeDiscord() {
  const sockets = new Set<WebSocket>();
  let n = 0;
  const user = (id: string, name: string, bot = false) => ({ id, username: name, global_name: name, discriminator: '0', avatar: null, bot });
  const member = (roles: string[]) => ({ roles, joined_at: '2026-01-01T00:00:00Z', premium_since: null, nick: null, avatar: null, deaf: false, mute: false, flags: 0 });
  /** Privé : fermé à tous, ouvert au bot seul. */
  const room = (id: string, name: string, isPrivate: boolean) => ({
    id, name, type: 0, position: 0, guild_id: SERVER, parent_id: null, topic: null, nsfw: false,
    permission_overwrites: isPrivate ? [{ id: SERVER, type: 0, allow: '0', deny: String(VIEW) }, { id: BOT, type: 1, allow: String(VIEW | WRITE), deny: '0' }] : [],
  });
  const role = (id: string, name: string, permissions: bigint) => ({ id, name, color: 0, hoist: false, position: 0, permissions: String(permissions), managed: false, mentionable: true, flags: 0 });
  const fake = {
    api: '',
    /** Intentions demandées à chaque identification. */
    intents: [] as number[],
    /** Discord refuse-t-il la lecture de tout le salon ? */
    refuseContent: false,
    failWrites: 0,
    sent: [] as Array<{ channelId: string; body: Record<string, unknown> }>,
    say(channelId: string, content: string, extra: { mention?: boolean; roles?: string[]; bot?: boolean; author?: string } = {}) {
      const id = `2${String(++n).padStart(17, '0')}`;
      const author = user(extra.author ?? '300000000000000001', 'Camille', extra.bot);
      const text = extra.mention ? `<@${BOT}> ${content}` : content;
      const d = { id, channel_id: channelId, guild_id: SERVER, author, member: member(extra.roles ?? []), content: text, timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: extra.mention ? [{ ...user(BOT, 'Commandant', true), member: member([]) }] : [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0 };
      for (const s of sockets) s.send(JSON.stringify({ op: 0, t: 'MESSAGE_CREATE', s: ++n, d }));
    },
    close: async () => {
      for (const s of sockets) s.terminate();
      wss.close();
      http.closeAllConnections();
      await new Promise((r) => http.close(r));
    },
  };
  const http = createServer((req, res) => {
    void (async () => {
      let text = '';
      for await (const c of req) text += String(c);
      const json = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (req.headers.authorization !== 'Bot bon-jeton') return json(401, { message: '401: Unauthorized', code: 0 });
      if (req.url!.endsWith('/gateway/bot')) return json(200, { url: `ws://127.0.0.1:${(http.address() as AddressInfo).port}`, shards: 1, session_start_limit: { total: 1000, remaining: 999, reset_after: 0, max_concurrency: 1 } });
      const channelId = /\/channels\/(\d+)\/messages$/.exec(req.url!)?.[1];
      if (!channelId) return json(404, { message: 'Unknown', code: 0 });
      if (fake.failWrites) return json(fake.failWrites, { message: 'Missing Access', code: 50001 });
      const body = JSON.parse(text) as Record<string, unknown>;
      fake.sent.push({ channelId, body });
      json(200, { id: `4${String(++n).padStart(17, '0')}`, channel_id: channelId, author: user(BOT, 'Commandant', true), content: body.content, timestamp: new Date().toISOString(), edited_timestamp: null, tts: false, mention_everyone: false, mentions: [], mention_roles: [], attachments: [], embeds: [], pinned: false, type: 0 });
    })();
  });
  const wss = new WebSocketServer({ server: http });
  wss.on('connection', (s) => {
    s.send(JSON.stringify({ op: 10, d: { heartbeat_interval: 40_000 } }));
    s.on('message', (raw) => {
      const { op, d } = JSON.parse((raw as Buffer).toString('utf8')) as { op: number; d: { intents: number } };
      if (op === 1) s.send(JSON.stringify({ op: 11 }));
      if (op !== 2) return;
      fake.intents.push(d.intents);
      if (fake.refuseContent && d.intents & MESSAGE_CONTENT) return s.close(4014, 'Disallowed intent(s).');
      sockets.add(s);
      s.on('close', () => sockets.delete(s));
      const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}`;
      s.send(JSON.stringify({ op: 0, t: 'READY', s: ++n, d: { v: 10, user: user(BOT, 'Commandant', true), guilds: [{ id: SERVER, unavailable: true }], session_id: 'x', resume_gateway_url: url, application: { id: BOT, flags: 0 } } }));
      const guild = {
        id: SERVER, name: 'Asso', owner_id: '300000000000000009', member_count: 3, large: false, unavailable: false, features: [], emojis: [], stickers: [], threads: [], presences: [], voice_states: [], stage_instances: [], guild_scheduled_events: [], soundboard_sounds: [],
        roles: [role(SERVER, '@everyone', VIEW | WRITE), role(ROLE, 'État-major', 0n)],
        channels: [room(BLUE_ROOM, 'bleus', true), room(RED_ROOM, 'rouges', true), room(OPEN_ROOM, 'general', false)],
        members: [{ ...member([]), user: user(BOT, 'Commandant', true) }],
      };
      s.send(JSON.stringify({ op: 0, t: 'GUILD_CREATE', s: ++n, d: guild }));
    });
  });
  await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));
  fake.api = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  return fake;
}
