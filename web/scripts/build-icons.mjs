// Copie le catalogue fourni (assets/icons) dans public/icons et écrit la
// liste des fichiers. L'interprétation des noms (affiliation…) se fait dans
// src/icons/catalog.ts, testée. Les fichiers fournis ne sont jamais renommés.
import { cp, mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const src = fileURLToPath(new URL('../../assets/icons/', import.meta.url));
const dest = fileURLToPath(new URL('../public/icons/', import.meta.url));
const out = fileURLToPath(new URL('../src/generated/icon-files.json', import.meta.url));

await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
let files = [];
try {
  files = (await readdir(src)).filter((f) => /\.(png|svg)$/i.test(f)).sort();
  await cp(src, dest, { recursive: true });
} catch {
  console.warn('assets/icons absent : icônes génériques utilisées.');
}
await mkdir(fileURLToPath(new URL('../src/generated/', import.meta.url)), { recursive: true });
await writeFile(out, JSON.stringify(files, null, 2) + '\n');
console.log(`${files.length} icônes copiées.`);
