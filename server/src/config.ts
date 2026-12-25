import { z } from 'zod';

const envSchema = z.object({
  DATABASE_URL: z.string().default('postgres://bse:bse@localhost:5433/bse'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  SUPERADMIN_EMAIL: z.string().default('').transform((s) => s.trim().toLowerCase()),
  INVITE_SECRET: z.string().min(32, 'INVITE_SECRET doit faire au moins 32 caractères.'),
  LOG_LEVEL: z.string().default('info'),
  /* ---------- E-mails (mot de passe oublié, D141) ---------- */
  /** Serveur d'envoi, ex. smtps://utilisateur:motdepasse@smtp.exemple.fr:465 ; vide = mot de passe oublié indisponible. */
  SMTP_URL: z.string().default(''),
  MAIL_FROM: z.string().default('').transform((s) => s.trim() || 'BSE MapLink <no-reply@localhost>'),
  /** Adresse publique du site, pour les liens des e-mails. */
  SITE_URL: z.string().default('http://localhost:5173').transform((s) => s.replace(/\/+$/, '')),
  /* ---------- Notifications app fermée (D144) ---------- */
  /** Clé de compte de service Firebase (fichier JSON en base64) ; vide = pas de notification app fermée sur Android. */
  FCM_SERVICE_ACCOUNT: z.string().default(''),
  /** Clé APNs d'Apple (fichier .p8 en base64), son identifiant et celui de l'équipe ; vides = pas sur iPhone. */
  APNS_KEY: z.string().default(''),
  APNS_KEY_ID: z.string().default(''),
  APNS_TEAM_ID: z.string().default(''),
  /** Autoriser les webhooks vers des adresses internes et en HTTP (dev et tests seulement). */
  WEBHOOK_ALLOW_PRIVATE: z
    .string()
    .default('false')
    .transform((s) => s === 'true' || s === '1'),
  /* ---------- Drones (D65) ---------- */
  /** MediaMTX, joint en interne : lecture HLS (relayée par l'API) et état des flux. */
  MEDIAMTX_HLS_URL: z.string().default('http://localhost:8888'),
  MEDIAMTX_API_URL: z.string().default('http://localhost:9997'),
  /** Port RTMP vu du drone (Tailscale Funnel : 10000). */
  RTMP_PUBLIC_PORT: z.coerce.number().int().default(1935),
  /** Serveur MQTT de DJI Pilot 2 dans l'API ; 0 = désactivé. */
  MQTT_PORT: z.coerce.number().int().default(1883),
  /** Port MQTT vu de la radiocommande, et s'il est chiffré (Funnel : 8443 en TLS). */
  MQTT_PUBLIC_PORT: z.coerce.number().int().default(1883),
  MQTT_PUBLIC_TLS: z
    .string()
    .default('false')
    .transform((s) => s === 'true' || s === '1'),
  /** Licence DJI (developer.dji.com) pour DJI Pilot 2 ; vide = appairage DJI Pilot indisponible. */
  DJI_APP_ID: z.string().default(''),
  DJI_APP_KEY: z.string().default(''),
  DJI_APP_LICENSE: z.string().default(''),
  /* ---------- BravoSierraMortar (D79) ---------- */
  /** Base Firebase de BSM (Realtime Database, lue en REST) ; vide = connecteur coupé. */
  BSM_DB_URL: z.string().default('https://bravosierramortar-default-rtdb.europe-west1.firebasedatabase.app'),
  /* ---------- BSE Médical (D103) ---------- */
  /** Base Firebase de BSE Médical (lue en REST, identité anonyme) ; vide = lecture coupée. */
  MEDIC_DB_URL: z.string().default('https://project-bsm-7d32c-default-rtdb.europe-west1.firebasedatabase.app'),
  /** Clé web publique du projet Firebase de BSE Médical (celle de sa page), pour l'identité anonyme. */
  MEDIC_API_KEY: z.string().default('AIzaSyDMohnSPAJwkefm9q5hUrLdzLxriS9KyQE'),
  /** Adresse de BSE Médical ouverte par le bouton médical. */
  MEDIC_APP_URL: z.string().default('https://project-bsm-7d32c.web.app/index.html'),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Configuration invalide :\n${details}`);
  }
  return parsed.data;
}
