import { createECDH, createHmac, createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { connect, type ClientHttp2Session } from 'node:http2';
import { sendNotification, WebPushError } from 'web-push';
import type { Config } from '../config.js';

/** Une notification ; `tag` : la nouvelle remplace l'ancienne du même sujet. */
export interface PushMessage {
  title: string;
  body: string;
  tag: string;
}
export interface PushDevice {
  token: string;
  keys: { p256dh: string; auth: string } | null;
}
/** Renvoie `false` si l'appareil n'existe plus (app supprimée, accord retiré) : à oublier. */
export type Send = (device: PushDevice, message: PushMessage) => Promise<boolean>;
export interface Senders {
  web: Send;
  /** null : service pas réglé sur ce serveur (docs/DEPLOY.md). */
  android: Send | null;
  ios: Send | null;
}

/** Une alerte de jeu ne vaut plus rien après dix minutes. */
const TTL_SEC = 600;
const TIMEOUT_MS = 10_000;

const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
function jwt(alg: 'ES256' | 'RS256', key: KeyObject, header: object, claims: object): string {
  const input = `${b64({ alg, typ: 'JWT', ...header })}.${b64(claims)}`;
  return `${input}.${sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`;
}
const now = () => Math.floor(Date.now() / 1000);

/** Clés des notifications du site, tirées du secret du serveur : rien à régler ni à garder. */
export function vapidKeys(secret: string) {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(createHmac('sha256', secret).update('web-push').digest());
  return { publicKey: ecdh.getPublicKey('base64url'), privateKey: ecdh.getPrivateKey('base64url') };
}

function webSender(config: Config): Send {
  // `subject` : contact exigé par la norme ; le site public, jamais une adresse e-mail.
  const vapidDetails = { subject: config.SITE_URL.startsWith('https:') ? config.SITE_URL : 'https://localhost', ...vapidKeys(config.INVITE_SECRET) };
  return async ({ token, keys }, message) => {
    try {
      await sendNotification({ endpoint: token, keys: keys! }, JSON.stringify(message), { TTL: TTL_SEC, urgency: 'high', timeout: TIMEOUT_MS, vapidDetails });
      return true;
    } catch (err) {
      if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) return false;
      throw err;
    }
  };
}

/** Android : Firebase Cloud Messaging, API HTTP v1. */
export function fcmSender(serviceAccount: string, hosts = { api: 'https://fcm.googleapis.com' }): Send {
  const account = JSON.parse(Buffer.from(serviceAccount, 'base64').toString()) as { project_id: string; client_email: string; private_key: string; token_uri: string };
  const key = createPrivateKey(account.private_key);
  let access: { until: number; token: Promise<string> } | null = null;
  const login = async (): Promise<string> => {
    const assertion = jwt('RS256', key, {}, { iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: account.token_uri, iat: now(), exp: now() + 3600 });
    const res = await fetch(account.token_uri, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`Firebase refuse la clé de service (${res.status}).`);
    return ((await res.json()) as { access_token: string }).access_token;
  };
  return async ({ token }, { title, body, tag }) => {
    if (!access || access.until < now()) {
      access = { until: now() + 3000, token: login() };
      access.token.catch(() => (access = null));
    }
    const res = await fetch(`${hosts.api}/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { authorization: `Bearer ${await access.token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ message: { token, notification: { title, body }, android: { priority: 'HIGH', ttl: `${TTL_SEC}s`, notification: { tag, channel_id: 'game' } } } }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.ok) return true;
    if (res.status === 404) return false;
    throw new Error(`Firebase : ${res.status} ${(await res.text()).slice(0, 200)}`);
  };
}

/** iPhone : service de notifications d'Apple (APNs), sans passer par Firebase. */
export function apnsSender(opts: { key: string; keyId: string; teamId: string; topic: string }, host = 'https://api.push.apple.com'): Send {
  const key = createPrivateKey(Buffer.from(opts.key, 'base64').toString());
  let auth = { at: 0, token: '' };
  let session: ClientHttp2Session | null = null;
  const open = () => {
    if (session && !session.closed && !session.destroyed) return session;
    const s = connect(host);
    // Sans écouteur, une coupure arrêterait le serveur ; la demande en cours échoue d'elle-même.
    s.on('error', () => s.destroy());
    s.setTimeout(5 * 60_000, () => s.close());
    s.unref();
    return (session = s);
  };
  return async ({ token }, { title, body, tag }) => {
    // Apple refuse un jeton de plus d'une heure, ou renouvelé plus d'une fois par 20 minutes.
    if (now() - auth.at > 2400) auth = { at: now(), token: jwt('ES256', key, { kid: opts.keyId }, { iss: opts.teamId, iat: now() }) };
    const { status, reason } = await new Promise<{ status: number; reason: string }>((resolve, reject) => {
      const req = open().request({
        ':method': 'POST',
        ':path': `/3/device/${token}`,
        authorization: `bearer ${auth.token}`,
        'apns-topic': opts.topic,
        'apns-push-type': 'alert',
        'apns-priority': '10',
        'apns-expiration': String(now() + TTL_SEC),
        'apns-collapse-id': tag,
      });
      let status = 0;
      let text = '';
      req.setEncoding('utf8');
      req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('Apple ne répond pas.')));
      req.on('response', (h) => (status = Number(h[':status'])));
      req.on('data', (d: string) => (text += d));
      req.on('end', () => resolve({ status, reason: text }));
      req.on('error', reject);
      req.end(JSON.stringify({ aps: { alert: { title, body }, sound: 'default', 'thread-id': tag } }));
    });
    if (status === 200) return true;
    if (status === 410 || reason.includes('BadDeviceToken')) return false;
    throw new Error(`Apple : ${status} ${reason.slice(0, 200)}`);
  };
}

export function createSenders(config: Config, onError: (what: string, err: unknown) => void): Senders {
  // Une clé mal recopiée coupe ce service-là, pas le serveur.
  const make = (what: string, set: boolean, build: () => Send) => {
    if (!set) return null;
    try {
      return build();
    } catch (err) {
      onError(what, err);
      return null;
    }
  };
  return {
    web: webSender(config),
    android: make('FCM_SERVICE_ACCOUNT', !!config.FCM_SERVICE_ACCOUNT, () => fcmSender(config.FCM_SERVICE_ACCOUNT)),
    ios: make('APNS_KEY', !!(config.APNS_KEY && config.APNS_KEY_ID && config.APNS_TEAM_ID), () =>
      apnsSender({ key: config.APNS_KEY, keyId: config.APNS_KEY_ID, teamId: config.APNS_TEAM_ID, topic: 'fr.bravosierraevents.maplink' }),
    ),
  };
}
