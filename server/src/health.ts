import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { sql } from 'drizzle-orm';

const healthSchema = z.object({
  status: z.enum(['ok', 'degraded']),
  db: z.boolean(),
  postgis: z.string().nullable(),
  serverTime: z.string(),
  version: z.string(),
});

export const healthRoutes: FastifyPluginAsyncZod = async (app) => {
  app.get(
    '/health',
    { schema: { tags: ['système'], summary: 'État du serveur', response: { 200: healthSchema } } },
    async () => {
      let postgis: string | null = null;
      try {
        const rows = await app.db.execute<{ v: string }>(sql`select postgis_lib_version() as v`);
        postgis = rows[0]?.v ?? null;
      } catch {
        postgis = null;
      }
      return {
        status: postgis ? ('ok' as const) : ('degraded' as const),
        db: postgis !== null,
        postgis,
        // Horodatage serveur faisant foi (§7) : les clients s'y recalent.
        serverTime: new Date().toISOString(),
        version: process.env.npm_package_version ?? '0.1.0',
      };
    },
  );
};
