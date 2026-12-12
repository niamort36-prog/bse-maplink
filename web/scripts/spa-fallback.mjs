// GitHub Pages ne connaît pas les routes de l'app (/join/<jeton>…) : il sert
// 404.html. On y met l'app elle-même, qui lit l'URL et affiche la bonne page.
import { copyFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
await copyFile(`${dist}index.html`, `${dist}404.html`);

// Pages publiques qui doivent répondre 200 (le Play Store vérifie l'adresse des
// règles de confidentialité) : une vraie copie de l'app à leur chemin.
for (const route of ['confidentialite']) {
  await mkdir(`${dist}${route}`, { recursive: true });
  await copyFile(`${dist}index.html`, `${dist}${route}/index.html`);
}
