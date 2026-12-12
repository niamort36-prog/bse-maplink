import { describe, expect, it } from 'vitest';
import { decodeMeshMessage, encodeMeshMessage, MESH_MAX_PLAIN, meshMessageFits, meshObjectOf, meshRelaySchema } from '../mesh.js';

const id = '0f8c2b3a-1d2e-4f50-8a9b-0c1d2e3f4a5b';

describe('trames Meshtastic (D73)', () => {
  it('une position tient en 31 octets et revient à l\'identique (au mètre, à la seconde)', () => {
    const at = Date.parse('2026-12-12T10:00:00.700Z');
    const buf = encodeMeshMessage({ kind: 'position', membershipId: id, lon: 2.3981234, lat: 47.0845678, accuracy: 7.4, at });
    expect(buf.length).toBe(31);
    expect(decodeMeshMessage(buf)).toEqual({ kind: 'position', membershipId: id, lon: 2.398123, lat: 47.084568, accuracy: 7, at: Date.parse('2026-12-12T10:00:00Z') });
    const west = encodeMeshMessage({ kind: 'position', membershipId: id, lon: -1.5, lat: -45.25, accuracy: null, at });
    expect(decodeMeshMessage(west)).toMatchObject({ lon: -1.5, lat: -45.25, accuracy: null });
  });

  it('un statut, et rien pour des octets étrangers', () => {
    const buf = encodeMeshMessage({ kind: 'status', membershipId: id, status: 'hit', at: 1_800_000_000_000 });
    expect(decodeMeshMessage(buf)).toEqual({ kind: 'status', membershipId: id, status: 'hit', at: 1_800_000_000_000 });
    expect(decodeMeshMessage(new Uint8Array([1, 2, 3]))).toBeNull();
    const bad = buf.slice();
    bad[0] = 0x92;
    expect(decodeMeshMessage(bad)).toBeNull();
  });

  it('le relais vérifie sa forme', () => {
    expect(meshRelaySchema.safeParse({ kind: 'position', membershipId: id, lon: 2, lat: 47, accuracy: null, at: 1 }).success).toBe(true);
    expect(meshRelaySchema.safeParse({ kind: 'status', membershipId: id, status: 'zombie', at: 1 }).success).toBe(false);
  });

  it("message d'équipe : texte accentué et position jointe ; trop long, il attend le réseau", () => {
    const m = { kind: 'message' as const, membershipId: id, id: '1a2b3c4d-0000-4000-8000-000000000001', body: 'Contact à l\'est, 2 ennemis !', position: { lon: 2.35, lat: 48.85 }, at: 1_800_000_000_000 };
    expect(decodeMeshMessage(encodeMeshMessage(m))).toEqual(m);
    expect(decodeMeshMessage(encodeMeshMessage({ ...m, position: null }))).toEqual({ ...m, position: null });
    expect(meshMessageFits(m)).toBe(true);
    expect(meshMessageFits({ ...m, body: 'é'.repeat(100) })).toBe(false);
  });

  it("marqueur et dessin partagés à l'équipe : recréés à l'identique ; photo, commentaire ou autre partage : pas par radio", () => {
    const marker = {
      id: '1a2b3c4d-0000-4000-8000-000000000002',
      kind: 'marker' as const,
      geometry: { type: 'Point' as const, coordinates: [2.35, 48.85] as [number, number] },
      style: { iconKey: 'hostile/infantry', affiliation: 'hostile' as const, color: '#ff2222' },
      label: 'Groupe ennemi',
      shareScope: 'team' as const,
    };
    const o = meshObjectOf(marker)!;
    expect(o).toMatchObject({ kind: 'marker', label: 'Groupe ennemi', style: { iconKey: 'hostile/infantry', affiliation: 'hostile', color: '#FF2222', showTime: true } });
    const back = decodeMeshMessage(encodeMeshMessage({ kind: 'object', membershipId: id, object: o, at: 1_800_000_000_000 }));
    expect(back).toEqual({ kind: 'object', membershipId: id, object: o, at: 1_800_000_000_000 });
    const zone = meshObjectOf({
      id: '1a2b3c4d-0000-4000-8000-000000000003',
      kind: 'polygon',
      geometry: { type: 'Polygon', coordinates: [[[2.35, 48.85], [2.36, 48.85], [2.36, 48.86], [2.35, 48.85]]] },
      style: { color: '#33aa55', fill: true, fillPattern: 'hatch', fillOpacity: 0.35, dashed: true, width: 2.5 },
      shareScope: 'team',
    })!;
    expect((decodeMeshMessage(encodeMeshMessage({ kind: 'object', membershipId: id, object: zone, at: 1_800_000_000_000 })) as { object: unknown }).object).toEqual(zone);
    const circle = meshObjectOf({ ...marker, id: '1a2b3c4d-0000-4000-8000-000000000004', kind: 'circle', style: { radius: 75.5 } })!;
    expect((decodeMeshMessage(encodeMeshMessage({ kind: 'object', membershipId: id, object: circle, at: 0 })) as { object: { style: { radius: number } } }).object.style.radius).toBe(75.5);
    expect(meshObjectOf({ ...marker, shareScope: 'unit' })).toBeNull();
    expect(meshObjectOf({ ...marker, comment: 'à voir' })).toBeNull();
    // Un long tracé ne tient pas dans un paquet.
    const long = meshObjectOf({ id: marker.id, kind: 'line', geometry: { type: 'LineString', coordinates: Array.from({ length: 40 }, (_, i) => [2 + i / 1000, 48] as [number, number]) }, style: {}, shareScope: 'team' })!;
    expect(encodeMeshMessage({ kind: 'object', membershipId: id, object: long, at: 0 }).length).toBeGreaterThan(MESH_MAX_PLAIN);
  });
});

