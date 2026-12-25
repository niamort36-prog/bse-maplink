import { fileURLToPath } from 'node:url';
import { Brain } from './brain';
import { Camps } from './camps';
import { Discord } from './discord';
import { Store } from './store';
import { Terrain } from './terrain/terrain';
import { openMeteo, Weather } from './weather';
import { createWeb } from './web';

const path = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const port = Number(process.env.COMMANDER_PORT ?? 4100);

let changed = () => {};
const store = new Store(path('../data/state.json'));
const brain = new Brain(process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434', () => store.data.model, () => changed());
const terrain = new Terrain(path('../data/terrain'), () => changed());
const weatherKey = process.env.WEATHER_API_KEY?.trim();
const weather = new Weather(() => changed(), openMeteo(weatherKey), !!weatherKey);
const discord = new Discord(process.env.DISCORD_TOKEN?.trim(), (m) => camps.hear(m), () => changed());
const camps: Camps = new Camps(store, brain, process.env.MAPLINK_URL ?? 'http://localhost:3000', () => changed(), undefined, terrain, Number(process.env.COMMANDER_MAX_SLOPE || 25), discord, weather);
const web = createWeb(camps, { ui: path('../dist/ui'), icons: path('../../web/public/icons') });
changed = web.changed;

web.server.on('error', (err: NodeJS.ErrnoException) => {
  console.error(err.code === 'EADDRINUSE' ? `Le port ${port} est déjà pris : le Commandant IA tourne peut-être déjà.` : err);
  process.exit(1);
});
// Les sessions ne sont reprises qu'une fois le port obtenu : deux copies du programme tiendraient sinon la même.
web.server.listen(port, '127.0.0.1', () => {
  console.log(`Commandant IA : http://127.0.0.1:${port}`);
  void brain.start().then(() => camps.resume());
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    camps.stop();
    process.exit(0);
  });
}
