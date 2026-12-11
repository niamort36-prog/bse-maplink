import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from './schema.js';

export type Db = ReturnType<typeof createDb>['db'];

export function createDb(url: string) {
  const sqlClient = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzle(sqlClient, { schema });
  return { db, sql: sqlClient };
}
