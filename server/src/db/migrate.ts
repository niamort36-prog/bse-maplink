import { fileURLToPath } from 'node:url';
import path from 'node:path';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';

const here = path.dirname(fileURLToPath(import.meta.url));
/** Dossier des migrations, en source comme une fois compilé (dist/db → ../../drizzle). */
export const MIGRATIONS_DIR = path.resolve(here, '../../drizzle');

export async function runMigrations(url: string): Promise<void> {
  const client = postgres(url, { max: 1, onnotice: () => {} });
  try {
    // PostGIS doit exister avant la première table géométrique.
    await client`CREATE EXTENSION IF NOT EXISTS postgis`;
    await migrate(drizzle(client), { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const url = process.env.DATABASE_URL ?? 'postgres://bse:bse@localhost:5433/bse';
  runMigrations(url)
    .then(() => console.log('Migrations appliquées.'))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}
