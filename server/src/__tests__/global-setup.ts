import postgres from 'postgres';
import { runMigrations } from '../db/migrate.js';

/**
 * Base de test dédiée, recréée à chaque lancement (DECISIONS D12) : les règles
 * de droits se testent contre un vrai PostGIS, pas contre des mocks.
 */
const ADMIN_URL = process.env.DATABASE_URL ?? 'postgres://bse:bse@localhost:5433/bse';
export const TEST_DB = 'bse_test';

export async function setup(): Promise<void> {
  const admin = postgres(ADMIN_URL, { max: 1, onnotice: () => {} });
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${TEST_DB} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${TEST_DB}`);
  } catch (err) {
    throw new Error(`PostGIS injoignable (${ADMIN_URL}). Lancez "npm run db:up". ${String(err)}`);
  } finally {
    await admin.end();
  }
  const url = new URL(ADMIN_URL);
  url.pathname = `/${TEST_DB}`;
  process.env.TEST_DATABASE_URL = url.toString();
  await runMigrations(url.toString());
}
