import { distance, type LonLat } from '../objects/geometry';

/*
 * Profil altimétrique (§4.7) via le service de calcul altimétrique de la
 * Géoplateforme IGN (elevationLine, ressource RGE ALTI mondiale). Appel
 * direct depuis l'appareil, comme les tuiles : public, sans clé, CORS
 * ouvert, limité à quelques requêtes par seconde — on n'appelle que sur
 * demande. Hors couverture, le service renvoie −99999 : point ignoré.
 */
const ENDPOINT = 'https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevationLine.json';
const RESOURCE = 'ign_rge_alti_wld';
const NO_DATA = -99000;

export interface ProfilePoint {
  /** Distance cumulée depuis le départ, en mètres. */
  d: number;
  z: number;
  lon: number;
  lat: number;
}

export interface Profile {
  points: ProfilePoint[];
  min: number;
  max: number;
  gain: number;
  loss: number;
}

/** Statistiques d'un profil : altitudes extrêmes, dénivelés cumulés. Pur. */
export function profileFrom(samples: ReadonlyArray<{ lon: number; lat: number; z: number }>): Profile | null {
  let d = 0;
  let prev: [number, number] | null = null;
  const points: ProfilePoint[] = [];
  for (const s of samples) {
    if (prev) d += distance(prev, [s.lon, s.lat]);
    prev = [s.lon, s.lat];
    if (s.z > NO_DATA) points.push({ d, z: s.z, lon: s.lon, lat: s.lat });
  }
  if (points.length < 2) return null;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i < points.length; i++) {
    const dz = points[i]!.z - points[i - 1]!.z;
    if (dz > 0) gain += dz;
    else loss -= dz;
  }
  const zs = points.map((p) => p.z);
  return { points, min: Math.min(...zs), max: Math.max(...zs), gain, loss };
}

/** Nombre d'échantillons : ~1 tous les 10 m, entre 20 et 200 (limite raisonnable du service). */
export function samplingFor(line: readonly LonLat[]): number {
  let total = 0;
  for (let i = 1; i < line.length; i++) total += distance(line[i - 1]!, line[i]!);
  return Math.max(20, Math.min(200, Math.round(total / 10)));
}

export async function fetchProfile(line: readonly LonLat[], signal?: AbortSignal): Promise<Profile | null> {
  const params = new URLSearchParams({
    lon: line.map((p) => p[0].toFixed(6)).join('|'),
    lat: line.map((p) => p[1].toFixed(6)).join('|'),
    resource: RESOURCE,
    delimiter: '|',
    sampling: String(samplingFor(line)),
    profile_mode: 'simple',
    indent: 'false',
  });
  const res = await fetch(`${ENDPOINT}?${params.toString()}`, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as { elevations?: Array<{ lon: number; lat: number; z: number }> };
  return profileFrom(data.elevations ?? []);
}
