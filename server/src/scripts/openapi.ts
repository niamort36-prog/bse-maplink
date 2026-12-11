import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';

/** Écrit docs/openapi.yaml à partir des routes (§10). */
const app = await buildApp(loadConfig(), { logger: false });
await app.ready();
const target = fileURLToPath(new URL('../../../docs/openapi.yaml', import.meta.url));
await writeFile(target, stringify(app.swagger()));
await app.close();
console.log(`OpenAPI écrit dans ${target}`);
