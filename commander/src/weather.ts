import { z } from 'zod';
import type { LonLat } from '@web/objects/geometry';
import type { Limits, WeatherView } from './protocol';
import { skyAt, skyText, type Air, type Sky } from './sky';

/*
 * Météo de la zone de jeu, par Open-Meteo : gratuit et sans clé pour un usage non commercial, avec une clé pour un abonnement.
 * Commune aux deux camps. Seul part un point arrondi au kilomètre : ni joueur, ni nom, ni partie.
 */
const REFRESH_MS = 10 * 60_000;
const RETRY_MS = 60_000;
/** Au-delà, le relevé ne dit plus le temps qu'il fait. */
const STALE_MS = 90 * 60_000;
const HOURS = 6;

const num = z.number().nullable();
const list = z.array(num);
const schema = z.object({
  current: z.object({ time: z.number(), interval: z.number().positive(), temperature_2m: num, apparent_temperature: num, precipitation: num, weather_code: num, cloud_cover: num, wind_speed_10m: num, wind_gusts_10m: num, wind_direction_10m: num, visibility: num }),
  hourly: z.object({ time: z.array(z.number()), weather_code: list, precipitation: list, wind_gusts_10m: list }),
});

export type Fetcher = (p: LonLat) => Promise<Air>;
export const openMeteo = (key: string | undefined, base?: string): Fetcher => async ([lon, lat]) => {
  const query = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: 'GMT', timeformat: 'unixtime', forecast_hours: String(HOURS),
    current: 'temperature_2m,apparent_temperature,precipitation,weather_code,cloud_cover,wind_speed_10m,wind_gusts_10m,wind_direction_10m,visibility',
    hourly: 'weather_code,precipitation,wind_gusts_10m',
    ...(key && { apikey: key }),
  });
  // L'adresse porte la clé : elle n'entre dans aucun message d'erreur.
  const res = await fetch(`${base ?? (key ? 'https://customer-api.open-meteo.com' : 'https://api.open-meteo.com')}/v1/forecast?${query}`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!res) throw new Error('Open-Meteo injoignable.');
  if (!res.ok) throw new Error(key && [400, 401, 403].includes(res.status) ? 'Clé météo refusée : vérifiez WEATHER_API_KEY dans commander/.env, ou laissez-la vide.' : `Open-Meteo a répondu ${res.status}.`);
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new Error('Réponse d\'Open-Meteo illisible.');
  const { current: c, hourly: h } = parsed.data;
  return {
    at: c.time * 1000, code: c.weather_code, tempC: c.temperature_2m, feelsC: c.apparent_temperature, cloudPct: c.cloud_cover, windKmh: c.wind_speed_10m, gustKmh: c.wind_gusts_10m, windDeg: c.wind_direction_10m, visibilityM: c.visibility,
    // Cumul du dernier intervalle, ramené à l'heure.
    rainMm: c.precipitation === null ? null : (c.precipitation * 3600) / c.interval,
    next: h.time.map((t, i) => ({ at: t * 1000, code: h.weather_code[i] ?? null, rainMm: h.precipitation[i] ?? null, gustKmh: h.wind_gusts_10m[i] ?? null })),
  };
};

const middleOf = (limits: readonly Limits[]): LonLat | null => {
  const pts = limits.flatMap((l) => l.areas.flat());
  if (!pts.length) return null;
  const mid = (v: number[]) => Math.round(((Math.min(...v) + Math.max(...v)) / 2) * 100) / 100;
  return [mid(pts.map((p) => p[0])), mid(pts.map((p) => p[1]))];
};

export class Weather {
  private place: LonLat | null = null;
  private air: Air | null = null;
  private error: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private loading = 0;

  constructor(
    private readonly onChange: () => void,
    private readonly fetcher: Fetcher,
    private readonly hasKey = false,
  ) {}

  /** Limites des camps : elles disent où regarder. */
  need(limits: readonly Limits[]): void {
    const p = middleOf(limits);
    if (!p || (this.place && p[0] === this.place[0] && p[1] === this.place[1])) return;
    this.place = p;
    this.air = null;
    this.error = null;
    void this.load();
  }

  private async load(): Promise<void> {
    const mine = ++this.loading;
    if (this.timer) clearTimeout(this.timer);
    let air: Air | null = null;
    let error: string | null = null;
    try {
      air = await this.fetcher(this.place!);
    } catch (err) {
      error = err instanceof Error ? err.message : 'Météo indisponible.';
    }
    if (mine !== this.loading) return;
    // Une panne garde le dernier relevé, tant qu'il n'est pas trop vieux.
    this.air = air ?? this.air;
    this.error = error;
    this.timer = setTimeout(() => void this.load(), error ? RETRY_MS : REFRESH_MS);
    this.timer.unref();
    this.onChange();
  }

  /** Premier relevé reçu ou manqué : avant, on ne sait pas encore si le ciel est couvert. */
  get tried(): boolean {
    return this.air !== null || this.error !== null;
  }

  sky(now: number): Sky | null {
    return this.place && skyAt(this.place, now, this.air && Math.abs(now - this.air.at) < STALE_MS ? this.air : null);
  }

  view(): WeatherView {
    const sky = this.sky(Date.now());
    return { hasKey: this.hasKey, error: this.error, text: sky && skyText(sky) };
  }

  stop(): void {
    this.loading++;
    if (this.timer) clearTimeout(this.timer);
  }
}
