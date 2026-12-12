import { describe, expect, it } from 'vitest';
import { decodeMeshMessage, encodeMeshMessage } from '@bse/shared';
import { importMeshKey, open, seal } from './crypto';

const keyA = btoa(String.fromCharCode(...Array.from({ length: 16 }, (_, i) => i)));
const keyB = btoa(String.fromCharCode(...Array.from({ length: 16 }, (_, i) => 255 - i)));
const team = '11111111-2222-4333-8444-555555555555';

describe('chiffrement des trames radio (D73)', () => {
  it("l'équipe relit sa trame ; l'adversaire, une autre équipe ou une trame altérée ne donnent rien", async () => {
    const a = await importMeshKey(keyA);
    const msg = encodeMeshMessage({ kind: 'position', membershipId: '0f8c2b3a-1d2e-4f50-8a9b-0c1d2e3f4a5b', lon: 2.35, lat: 48.85, accuracy: 5, at: 1_800_000_000_000 });
    const frame = await seal(a, team, msg);
    expect(frame.length).toBe(2 + 12 + 31 + 16);
    expect(decodeMeshMessage((await open(a, team, frame))!)).toMatchObject({ lon: 2.35, lat: 48.85 });
    expect(await open(await importMeshKey(keyB), team, frame)).toBeNull();
    expect(await open(a, '99999999-2222-4333-8444-555555555555', frame)).toBeNull();
    const bad = frame.slice();
    bad[20] = bad[20]! ^ 1;
    expect(await open(a, team, bad)).toBeNull();
    expect(await open(a, team, new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
