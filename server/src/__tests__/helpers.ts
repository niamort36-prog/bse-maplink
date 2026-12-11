import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';

export const SUPERADMIN = 'chef@bse.test';

export async function testApp() {
  const url = new URL(process.env.DATABASE_URL ?? 'postgres://bse:bse@localhost:5433/bse');
  url.pathname = '/bse_test';
  const config = loadConfig({
    DATABASE_URL: url.toString(),
    SUPERADMIN_EMAIL: SUPERADMIN,
    INVITE_SECRET: 'x'.repeat(40),
    LOG_LEVEL: 'silent',
  });
  const app = await buildApp(config, { logger: false });
  await app.ready();
  return app;
}

let counter = 0;
export const uniqueEmail = () => `orga${Date.now()}-${counter++}@bse.test`;
