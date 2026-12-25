import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bulletins, moonAt, readGear, skyAdvice, skyAt, skyText, sunAt, sunProblem, unsure, type Air } from '../sky';
import { openMeteo, Weather } from '../weather';
import { buildSummary, Refs } from '../summary';
import { limitsOf } from '../limits';
import { CENTER, state, uuid, zone } from './helpers';

const PARIS: [number, number] = [2.35, 48.86];
const at = (iso: string) => Date.parse(iso);
const air = (now: number, extra: Partial<Air> = {}): Air => ({ at: now, code: 0, tempC: 12, feelsC: 12, rainMm: 0, cloudPct: 0, windKmh: 5, gustKmh: 10, windDeg: 270, visibilityM: 20_000, next: [], ...extra });

describe('soleil et lune', () => {
  it('retrouve les heures connues à Paris', () => {
    // Solstice d'hiver : lever 08:41, coucher 16:56 (heure de Paris).
    expect(sunAt(PARIS, at('2026-12-21T07:41:00Z')).altitude).toBeCloseTo(-0.8, 0);
    expect(sunAt(PARIS, at('2026-12-21T15:56:00Z')).altitude).toBeCloseTo(-0.8, 0);
    expect(sunAt(PARIS, at('2026-12-21T11:49:00Z')).azimuth).toBeCloseTo(180, -1);
    // Pleine lune du 24 décembre 2026, nouvelle lune du 9.
    expect(moonAt(PARIS, at('2026-12-24T01:28:00Z')).pct).toBeGreaterThan(97);
    expect(moonAt(PARIS, at('2026-12-09T00:52:00Z')).pct).toBeLessThan(3);
  });

  it('distingue jour, crépuscule, nuit claire et nuit sombre', () => {
    const light = (iso: string, cloudPct = 0) => skyAt(PARIS, at(iso), air(at(iso), { cloudPct })).light;
    expect(light('2026-12-24T12:00:00Z')).toBe('day');
    expect(light('2026-12-24T16:15:00Z')).toBe('dusk');
    expect(light('2026-12-24T23:00:00Z')).toBe('moonlit');
    expect(light('2026-12-24T23:00:00Z', 100)).toBe('dark');
    expect(light('2026-12-09T23:00:00Z')).toBe('dark');
    const s = skyAt(PARIS, at('2026-12-24T12:00:00Z'), null);
    expect(new Date(s.nightAt!).toISOString().slice(11, 13)).toBe('16');
    expect(skyText(s)).toContain('Météo inconnue');
    // Soleil de minuit : pas de nuit à annoncer.
    expect(skyAt([18, 78], at('2026-06-21T00:00:00Z'), null)).toMatchObject({ light: 'day', nightAt: null });
  });
});

describe('ce que le commandant en tire', () => {
  const DARK = at('2026-12-09T23:00:00Z');
  const night = (extra: Partial<Air> = {}) => skyAt(PARIS, DARK, air(DARK, extra));

  it('demande le matériel de nuit, puis retient la réponse', () => {
    const s = state({ sky: night() });
    expect(bulletins(s).map((b) => b.key)).toEqual(['night']);
    expect(bulletins(s)[0]!.text).toContain('équipés pour la nuit');
    expect(skyAdvice(s).join('\n')).toContain('INCONNU pour Alpha');
    const known = { ...s, night: { [uuid(50)]: { gear: 'none' as const, text: 'rien' } } };
    expect(unsure(known)).toEqual([]);
    expect(bulletins(known)).toEqual([]);
    expect(skyAdvice(known).join('\n')).toContain('Alpha n\'a RIEN pour la nuit');
  });

  it('ne parle pas de nuit au petit matin ni en plein jour', () => {
    for (const iso of ['2026-12-09T07:10:00Z', '2026-12-09T12:00:00Z']) expect(bulletins(state({ sky: skyAt(PARIS, at(iso), air(at(iso))) }))).toEqual([]);
    const soon = at('2026-12-09T16:05:00Z');
    expect(bulletins(state({ sky: skyAt(PARIS, soon, air(soon)) }))[0]!.text).toMatch(/^Il fera nuit à \d\d:\d\d\./);
  });

  it('prévient de l\'orage prévu et l\'orga avec, mais pas de celui de demain', () => {
    const noon = at('2026-07-09T12:00:00Z');
    const hour = (h: number) => ({ at: noon + h * 3_600_000, code: 95, rainMm: 5, gustKmh: 30 });
    const of = (h: number) => bulletins(state({ sky: skyAt(PARIS, noon, air(noon, { next: [hour(h)] })) }));
    expect(of(1)).toMatchObject([{ key: 'storm', orga: expect.stringContaining('orage') as string }]);
    expect(of(5)).toEqual([]);
  });

  it('adapte ses conseils au brouillard, à la pluie, au vent, au chaud et au froid', () => {
    const noon = at('2026-07-09T12:00:00Z');
    const advice = (extra: Partial<Air>) => skyAdvice(state({ sky: skyAt(PARIS, noon, air(noon, extra)) })).join('\n');
    expect(advice({})).toBe('');
    expect(advice({ visibilityM: 300 })).toContain('Brouillard');
    expect(advice({ code: 63, rainMm: 3 })).toContain('Forte pluie');
    expect(advice({ gustKmh: 70 })).toContain('arbres morts');
    expect(advice({ feelsC: 34 })).toContain('Forte chaleur');
    expect(advice({ feelsC: -2 })).toContain('Froid');
  });

  it('met la lumière et la météo dans le résumé, sans coordonnées', () => {
    const { text } = buildSummary(state({ sky: night({ code: 63, rainMm: 1.2 }) }), { source: null, areas: [] }, new Refs(), new Map(), DARK);
    expect(text).toContain('NUIT SOMBRE');
    expect(text).toContain('1,2 mm/h');
    expect(text).not.toContain('48.8');
  });
});

describe('matériel de nuit annoncé', () => {
  it.each([
    ['on a deux NVG et des frontales', false, 'vision'],
    ['Alpha : on est équipés de lampes', false, 'lamps'],
    ['pas de vision nocturne, mais chacun a sa frontale', true, 'lamps'],
    ['on n\'a rien pour la nuit, pas une lampe', true, 'none'],
    ['négatif', true, 'none'],
    ['oui, tous équipés', true, 'lamps'],
    ['Oui on a des lampes', true, 'lamps'],
    ['Affirmatif, trois thermiques', true, 'vision'],
    ['négatif', false, null],
    ['je vois une lampe à 100 m azimut 10', true, null],
    ['une lampe en face, ennemi !', true, null],
    ['ma lampe est en panne', false, null],
    ['quelqu\'un a une lampe ?', false, null],
    ['on avance', true, null],
  ] as const)('%s (demandé : %s) → %s', (text, asked, gear) => expect(readGear(text, asked)).toBe(gear));
});

describe('service météo', () => {
  const stops: Array<() => void> = [];
  afterEach(() => stops.splice(0).forEach((s) => s()));
  const NOW = Math.floor(Date.now() / 1000);
  const body = {
    current: { time: NOW, interval: 900, temperature_2m: 3, apparent_temperature: 0, precipitation: 0.5, weather_code: 63, cloud_cover: 100, wind_speed_10m: 10, wind_gusts_10m: null, wind_direction_10m: 90, visibility: 4000 },
    hourly: { time: [NOW + 3600], weather_code: [95], precipitation: [4], wind_gusts_10m: [50] },
  };
  async function serve(status: number, reply: unknown) {
    const urls: string[] = [];
    const server = createServer((req, res) => {
      urls.push(req.url!);
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(reply));
    });
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    stops.push(() => server.close());
    return { urls, base: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
  }
  const limits = () => limitsOf([zone(1, 'playArea', CENTER)], null);

  it('lit le relevé et n\'envoie qu\'un point arrondi au kilomètre', async () => {
    const { urls, base } = await serve(200, body);
    const w = new Weather(() => {}, openMeteo(undefined, base));
    stops.push(() => w.stop());
    w.need([{ source: null, areas: [] }]);
    expect(w.tried).toBe(false);
    w.need([limits()]);
    w.need([limits()]);
    await vi.waitFor(() => expect(w.tried).toBe(true));
    // Un seul appel pour la même zone.
    expect(urls).toHaveLength(1);
    const q = new URL(urls[0]!, base).searchParams;
    expect([q.get('latitude'), q.get('longitude'), q.get('apikey')]).toEqual(['45.8', '1.6', null]);
    expect(w.sky(Date.now())!.air).toMatchObject({ rainMm: 2, code: 63, next: [{ code: 95 }] });
    // Relevé trop vieux : on ne prétend plus savoir.
    expect(w.sky(Date.now() + 3 * 3_600_000)!.air).toBeNull();
  });

  it('dit que la clé est refusée sans jamais la montrer, et garde la lumière', async () => {
    const { urls, base } = await serve(401, {});
    const w = new Weather(() => {}, openMeteo('cle-secrete', base), true);
    stops.push(() => w.stop());
    w.need([limits()]);
    await vi.waitFor(() => expect(w.view().error).toContain('Clé météo refusée'));
    expect(urls[0]).toContain('apikey=cle-secrete');
    expect(JSON.stringify(w.view())).not.toContain('cle-secrete');
    expect(w.view().text).toContain('Lumière');
  });
});

it('donne le côté d\'où attaquer quand le soleil est bas', () => {
  // Soir d'été à Paris : soleil bas vers l'ouest.
  const evening = at('2026-07-09T18:30:00Z');
  const s = skyAt(PARIS, evening, air(evening));
  expect(s.glareDeg).toBeGreaterThan(280);
  expect(skyAdvice(state({ sky: s })).join()).toContain('part de l\'ouest de l\'objectif et avance vers l\'est');
  expect(sunProblem(s, 'Attaquez par le sud-est pour garder le soleil dans votre dos.')).toContain('part de l\'ouest');
  expect(sunProblem(s, 'Partez de l\'ouest, soleil dans le dos.')).toBeNull();
  expect(sunProblem(s, 'Attaquez par le sud-est.')).toBeNull();
});
