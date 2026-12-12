import { describe, expect, it } from 'vitest';
import { BROADCAST, readFromRadio, sendPacket, wantConfig } from './proto';

/** Petit encodeur de test, indépendant de celui du module. */
const varint = (n: number) => {
  const out: number[] = [];
  while (n > 0x7f) {
    out.push((n & 0x7f) | 0x80);
    n = Math.floor(n / 128);
  }
  out.push(n);
  return out;
};
const ld = (field: number, b: number[]) => [...varint((field << 3) | 2), ...varint(b.length), ...b];
const u = (field: number, n: number) => [...varint(field << 3), ...varint(n)];
const f32 = (field: number, n: number) => [...varint((field << 3) | 5), n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];

describe('protocole Meshtastic (D73)', () => {
  it('demande de configuration : champ 3 en varint', () => {
    expect([...wantConfig(5)]).toEqual([0x18, 0x05]);
    expect([...wantConfig(300)]).toEqual([0x18, 0xac, 0x02]);
  });

  it('diffusion : MeshPacket vers tous, port privé, charge utile intacte', () => {
    const payload = [1, 2, 3];
    const out = sendPacket({ payload: Uint8Array.from(payload), portnum: 256, id: 0x01020304 });
    const data = [...u(1, 256), ...ld(2, payload)];
    const packet = [...f32(2, BROADCAST), ...ld(4, data), ...f32(6, 0x01020304)];
    expect([...out]).toEqual(ld(1, packet));
  });

  it('lecture : paquet reçu, infos du module, nœud, fin de configuration', () => {
    const data = [...u(1, 256), ...ld(2, [9, 8, 7])];
    const packet = [...f32(1, 0xdeadbeef), ...f32(2, BROADCAST), ...ld(4, data), ...f32(7, 1_800_000_000)];
    expect(readFromRadio(Uint8Array.from([...u(1, 7), ...ld(2, packet)]))).toEqual({
      kind: 'packet',
      from: 0xdeadbeef,
      portnum: 256,
      payload: Uint8Array.from([9, 8, 7]),
      rxTime: 1_800_000_000,
    });
    expect(readFromRadio(Uint8Array.from(ld(3, u(1, 42))))).toEqual({ kind: 'myInfo', nodeNum: 42 });
    const user = [...ld(1, [...new TextEncoder().encode('!abcd')]), ...ld(2, [...new TextEncoder().encode('Équipe Alpha')]), ...ld(3, [...new TextEncoder().encode('ALF')])];
    expect(readFromRadio(Uint8Array.from(ld(4, [...u(1, 99), ...ld(2, user)])))).toEqual({ kind: 'nodeInfo', num: 99, longName: 'Équipe Alpha', shortName: 'ALF' });
    expect(readFromRadio(Uint8Array.from(u(7, 1234)))).toEqual({ kind: 'configComplete', id: 1234 });
    // Paquet chiffré pour un canal que le module ne lit pas : ignoré.
    expect(readFromRadio(Uint8Array.from(ld(2, [...f32(1, 1), ...ld(5, [1, 2])])))).toEqual({ kind: 'other' });
    expect(() => readFromRadio(Uint8Array.from([0x12, 0x09, 0x01]))).toThrow();
  });
});
