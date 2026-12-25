import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { discordProblem } from '../actions';
import { Discord, type DiscordMessage } from '../discord';
import { message, state } from './helpers';
import { BLUE_ROOM, fakeDiscord, OPEN_ROOM, RED_ROOM, ROLE } from './fakeDiscord';

/* Le vrai `discord.js`, relié à un faux Discord sur ce PC : la CI n'a besoin ni de compte, ni de réseau. */

let fake: Awaited<ReturnType<typeof fakeDiscord>>;
let bot: Discord;
let heard: DiscordMessage[];
const until = (check: () => void) => vi.waitFor(check, { timeout: 5000, interval: 10 });
const open = (token = 'bon-jeton') => (bot = new Discord(token, (m) => heard.push(m), () => {}, { rest: { api: fake.api, retries: 0 } }));

beforeEach(async () => {
  heard = [];
  fake = await fakeDiscord();
});
afterEach(async () => {
  bot.stop();
  await fake.close();
});

describe('bot Discord', () => {
  it('ne se connecte que s\'il a un salon à écouter, et n\'entend que lui', async () => {
    open();
    bot.want([]);
    expect(bot.view().status).toBe('off');
    bot.want([{ channelId: BLUE_ROOM, readAll: false }]);
    await until(() => expect(bot.channel(BLUE_ROOM)).toEqual({ name: 'bleus', server: 'Asso', isPublic: false, error: null }));
    // Sans autorisation spéciale : la lecture de tout le salon n'est pas demandée.
    expect(fake.intents[0]! & (1 << 15)).toBe(0);
    fake.say(RED_ROOM, 'secret rouge', { mention: true });
    fake.say(BLUE_ROOM, 'je suis un bot', { mention: true, bot: true });
    fake.say(BLUE_ROOM, 'on fait quoi ?', { mention: true, roles: [ROLE] });
    await until(() => expect(heard).toHaveLength(1));
    expect(heard[0]).toMatchObject({ channelId: BLUE_ROOM, author: 'Camille', text: 'on fait quoi ?', mentioned: true });
    expect(heard[0]!.roles).toContain(ROLE);
  });

  it('envoie sans pouvoir notifier personne, et sans doublon possible', async () => {
    open();
    bot.want([{ channelId: BLUE_ROOM, readAll: false }]);
    await until(() => expect(bot.view().status).toBe('online'));
    await until(() => expect(bot.channel(BLUE_ROOM)?.name).toBe('bleus'));
    expect(await bot.send(BLUE_ROOM, 'Faucon : @everyone tenez.', 'n1')).toBe('sent');
    expect(fake.sent).toMatchObject([{ channelId: BLUE_ROOM, body: { content: 'Faucon : @everyone tenez.', allowed_mentions: { parse: [] }, nonce: 'n1', enforce_nonce: true } }]);
    fake.failWrites = 403;
    expect(await bot.send(BLUE_ROOM, 'x', 'n2')).toBe('refused');
    fake.failWrites = 503;
    expect(await bot.send(BLUE_ROOM, 'x', 'n3')).toBe('offline');
  });

  it('signale un salon ouvert à tous ou introuvable', async () => {
    open();
    bot.want([{ channelId: OPEN_ROOM, readAll: false }]);
    await until(() => expect(bot.channel(OPEN_ROOM)).toMatchObject({ isPublic: true, error: null }));
    expect(bot.channel('100000000000000099')?.error).toContain('introuvable');
  });

  it('lire tout le salon : le demande à Discord, et explique un refus', async () => {
    open();
    fake.refuseContent = true;
    bot.want([{ channelId: BLUE_ROOM, readAll: true }]);
    await until(() => expect(bot.view()).toMatchObject({ status: 'error', error: expect.stringContaining('Message Content Intent') as string }));
    fake.refuseContent = false;
    bot.want([{ channelId: BLUE_ROOM, readAll: false }]);
    await until(() => expect(bot.view().status).toBe('online'));
  });

  it('jeton refusé : le dit sans le montrer', async () => {
    open('mauvais-jeton');
    bot.want([{ channelId: BLUE_ROOM, readAll: false }]);
    await until(() => expect(bot.view().status).toBe('error'));
    expect(bot.view().error).toContain('DISCORD_TOKEN');
    expect(JSON.stringify(bot.view())).not.toContain('mauvais-jeton');
  });
});

it('rien d\'un joueur ne part vers Discord : nom, case, message recopié', () => {
  const s = state({ messages: [message(1, 'On est coincés derrière le vieux moulin')] });
  expect(discordProblem(s, 'Joueur1 tient la lisière.')).toContain('Joueur1');
  expect(discordProblem(s, 'Alpha est en case B12.')).toContain('quadrillage');
  expect(discordProblem(s, 'Alpha dit : on est coincés derrière le vieux moulin.')).toContain('copie');
  expect(discordProblem(s, 'Alpha tient la lisière.')).toBeNull();
});
