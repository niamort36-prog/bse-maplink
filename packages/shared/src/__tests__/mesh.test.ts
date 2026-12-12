import { describe, expect, it } from 'vitest';
import { decodeMeshMessage, encodeMeshMessage, meshRelaySchema } from '../mesh.js';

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
});
