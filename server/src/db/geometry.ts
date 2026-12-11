import { customType } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * Colonnes PostGIS en SRID 4326 (§8). On écrit du GeoJSON (converti par
 * ST_GeomFromGeoJSON) ; on relit toujours via ST_AsGeoJSON dans la requête,
 * jamais en décodant le WKB côté Node.
 */
type GeoJsonGeometry = { type: string; coordinates: unknown };

export const geometry = (name: string, kind: 'Point' | 'Polygon' | 'Geometry') =>
  customType<{ data: GeoJsonGeometry; driverData: string }>({
    dataType: () => `geometry(${kind}, 4326)`,
    toDriver: (value) => sql`ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(value)}), 4326)` as never,
  })(name);
