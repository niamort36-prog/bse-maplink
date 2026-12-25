import nodemailer from 'nodemailer';
import type { Config } from '../config.js';

export type SendMail = (mail: { to: string; subject: string; text: string }) => Promise<unknown>;

/** Envoi d'e-mails par SMTP (mot de passe oublié, D141) ; null si aucun serveur d'envoi n'est réglé. */
export function createMailer(config: Config): SendMail | null {
  if (!config.SMTP_URL) return null;
  const transport = nodemailer.createTransport(config.SMTP_URL);
  return (mail) => transport.sendMail({ from: config.MAIL_FROM, ...mail });
}
