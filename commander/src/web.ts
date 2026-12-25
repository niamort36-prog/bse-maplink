import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { z } from 'zod';
import { ApiError } from './api';
import { brainSettingsSchema, buildingsSchema, joinSchema, savePersonaSchema, type Camps } from './camps';
import { settingsSchema } from './profile';
import { SIDES } from './protocol';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};
const PUSH_MS = 500;
const sideSchema = z.enum(SIDES);
const decisionSchema = z.object({ id: z.uuid(), accept: z.boolean() });
const textSchema = z.object({ text: z.string().trim().min(1).max(500) });

/** Commandes de la web app : `POST /api/<nom>`, ou `POST /api/camps/<A|B>/<nom>` pour un camp. */
async function run(camps: Camps, side: (typeof SIDES)[number] | null, name: string, body: unknown): Promise<unknown> {
  if (!side) {
    switch (name) {
      case 'mute':
        return camps.mute();
      case 'brain':
        return camps.configure(brainSettingsSchema.parse(body));
      case 'personas':
        return camps.savePersona(savePersonaSchema.parse(body));
      case 'buildings': {
        const { ids, open } = buildingsSchema.parse(body);
        return camps.terrain?.setOpen(ids, open);
      }
      case 'terrain':
        return camps.terrain?.refresh();
    }
  } else {
    const officer = camps.all[side];
    switch (name) {
      case 'join':
        return camps.join(side, joinSchema.parse(body));
      case 'leave':
        return officer.commander.leave();
      case 'settings':
        return officer.configure(settingsSchema.partial().parse(body));
      case 'talk':
        return officer.talk(textSchema.parse(body).text);
      case 'decide': {
        const { id, accept } = decisionSchema.parse(body);
        return officer.decide(id, accept);
      }
      case 'dismiss':
        return officer.dismissAlert(z.object({ id: z.uuid() }).parse(body).id);
      case 'portrait':
        return { sheet: await camps.portrait(side, z.object({ name: z.string().trim().min(2).max(80) }).parse(body).name) };
    }
  }
  throw new ApiError(404, 'NOT_FOUND', 'Commande inconnue.');
}

async function sendFile(res: ServerResponse, root: string, path: string): Promise<void> {
  const file = resolve(root, `.${path}`);
  const found = file.startsWith(root + sep) && (await stat(file).catch(() => null))?.isFile();
  if (!found) return void res.writeHead(404).end('Introuvable');
  res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'x-content-type-options': 'nosniff' });
  createReadStream(file).pipe(res);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  // Ce type oblige le navigateur à demander l'accord avant un envoi venu d'un autre site, accord jamais donné.
  if (!req.headers['content-type']?.startsWith('application/json')) throw new ApiError(415, 'VALIDATION', 'JSON attendu.');
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req as AsyncIterable<Buffer>) {
    size += c.length;
    if (size > 100_000) throw new ApiError(413, 'VALIDATION', 'Envoi trop gros.');
    chunks.push(c);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    throw new ApiError(400, 'VALIDATION', 'JSON invalide.');
  }
}

/** Serveur de la web app, réservée à l'orga : à n'ouvrir que sur 127.0.0.1. Elle montre les deux camps. */
export function createWeb(camps: Camps, dirs: { ui: string; icons: string }): { server: Server; changed: () => void } {
  const listeners = new Set<ServerResponse>();
  let timer: NodeJS.Timeout | null = null;
  const event = () => `data: ${JSON.stringify(camps.view())}\n\n`;
  // Les positions arrivent souvent : deux envois par seconde au plus. shortcut: tout l'état à chaque fois, à découper au-delà de quelques centaines de joueurs.
  const changed = () => {
    if (listeners.size) timer ??= setTimeout(() => {
      timer = null;
      const text = event();
      for (const res of listeners) res.write(text);
    }, PUSH_MS);
  };

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // Un site malveillant peut faire pointer son nom vers 127.0.0.1 : seul un nom local est servi.
    const host = (req.headers.host ?? '').replace(/:\d+$/, '');
    if (host !== '127.0.0.1' && host !== 'localhost') return void res.writeHead(403).end();
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (req.method === 'GET') {
      if (pathname === '/api/events') {
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(event());
        listeners.add(res);
        req.on('close', () => listeners.delete(res));
        return;
      }
      if (pathname === '/api/terrain') return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(camps.terrain?.mapData() ?? null));
      if (pathname.startsWith('/icons/')) return sendFile(res, dirs.icons, decodeURIComponent(pathname.slice('/icons'.length)));
      return sendFile(res, dirs.ui, pathname === '/' ? '/index.html' : decodeURIComponent(pathname));
    }
    const route = /^\/api\/(?:camps\/([^/]+)\/)?([a-z]+)$/.exec(pathname);
    if (req.method !== 'POST' || !route) return void res.writeHead(404).end();
    const body = await readJson(req);
    const result = await run(camps, route[1] ? sideSchema.parse(route[1]) : null, route[2]!, body);
    if (result === undefined) return void res.writeHead(204).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(result));
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      if (res.headersSent) return void res.destroy();
      const known = err instanceof ApiError ? err : err instanceof z.ZodError ? new ApiError(400, 'VALIDATION', err.issues[0]?.message ?? 'Requête invalide.') : null;
      if (!known) console.error(err);
      // 401 ou réseau : c'est le serveur MapLink qui a répondu, pas la web app.
      const status = known ? (known.status >= 400 && known.status !== 401 ? known.status : 502) : 500;
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code: known?.code ?? 'INTERNAL', message: known?.message ?? 'Erreur interne.' } }));
    });
  });
  // Une durée ou un âge avance même sans événement : le résumé est renvoyé de temps en temps.
  const beat = setInterval(changed, 10_000);
  server.on('close', () => {
    clearInterval(beat);
    if (timer) clearTimeout(timer);
  });
  return { server, changed };
}
