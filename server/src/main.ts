import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { runMigrations } from './db/migrate.js';

const config = loadConfig();
// Au tout premier lancement, PostgreSQL redémarre une fois sa base créée : on
// patiente au lieu de planter (une minute au plus).
for (let attempt = 1; ; attempt++) {
  try {
    await runMigrations(config.DATABASE_URL);
    break;
  } catch (err) {
    const code = (err as { code?: string }).code;
    const transient = code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'ENOTFOUND' || code === '57P03';
    if (!transient || attempt >= 30) throw err;
    console.warn(`Base injoignable (${code}), nouvel essai dans 2 s (${attempt}/30)…`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
const app = await buildApp(config);
// Une promesse oubliée en erreur ne doit pas couper la partie de tout le monde (Node s'arrête par défaut).
process.on('unhandledRejection', (err) => app.log.error(err));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => process.exit(0));
  });
}

await app.listen({ port: config.PORT, host: config.HOST });
