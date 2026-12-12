/**
 * Le strict nécessaire du protocole « client » des modules Meshtastic (D73),
 * écrit ici à partir des numéros de champs publics de leurs messages : ToRadio
 * (ce qu'on écrit au module), FromRadio (ce qu'il nous rend), MeshPacket, Data.
 * On évite ainsi d'embarquer leurs bibliothèques (sous GPL). Pur, testé.
 */

/** Adresse « tout le monde » du maillage. */
export const BROADCAST = 0xffffffff;

class Writer {
  private bytes: number[] = [];
  varint(v: number): this {
    let n = v >>> 0;
    while (n > 0x7f) {
      this.bytes.push((n & 0x7f) | 0x80);
      n >>>= 7;
    }
    this.bytes.push(n);
    return this;
  }
  tag(field: number, wire: number): this {
    return this.varint((field << 3) | wire);
  }
  uint(field: number, v: number): this {
    return this.tag(field, 0).varint(v);
  }
  fixed32(field: number, v: number): this {
    this.tag(field, 5);
    const n = v >>> 0;
    this.bytes.push(n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff);
    return this;
  }
  bytesField(field: number, b: Uint8Array): this {
    this.tag(field, 2).varint(b.length);
    for (const x of b) this.bytes.push(x);
    return this;
  }
  done(): Uint8Array {
    return Uint8Array.from(this.bytes);
  }
}

type Field = { field: number; wire: number; num: number; bytes: Uint8Array | null };

/** Lit les champs d'un message (varint, fixed32/64, longueur). Lève une erreur sur des octets tronqués. */
function* fields(buf: Uint8Array): Generator<Field> {
  let i = 0;
  const varint = () => {
    let shift = 0;
    let out = 0;
    for (;;) {
      if (i >= buf.length) throw new Error('trame tronquée');
      const b = buf[i++]!;
      if (shift < 32) out += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return out;
      shift += 7;
    }
  };
  while (i < buf.length) {
    const key = varint();
    const field = Math.floor(key / 8);
    const wire = key & 7;
    if (wire === 0) yield { field, wire, num: varint(), bytes: null };
    else if (wire === 5) {
      if (i + 4 > buf.length) throw new Error('trame tronquée');
      const num = (buf[i]! | (buf[i + 1]! << 8) | (buf[i + 2]! << 16) | (buf[i + 3]! << 24)) >>> 0;
      i += 4;
      yield { field, wire, num, bytes: null };
    } else if (wire === 1) {
      i += 8;
      yield { field, wire, num: 0, bytes: null };
    } else if (wire === 2) {
      const len = varint();
      if (i + len > buf.length) throw new Error('trame tronquée');
      yield { field, wire, num: 0, bytes: buf.subarray(i, i + len) };
      i += len;
    } else throw new Error('type de champ inconnu');
  }
}

/** ToRadio { want_config_id } : le module nous envoie alors son état (ses infos, les nœuds connus…). */
export function wantConfig(id: number): Uint8Array {
  return new Writer().uint(3, id).done();
}

/** ToRadio { packet: MeshPacket { to, channel, decoded: Data { portnum, payload }, id } } : diffusion sur le maillage. */
export function sendPacket(p: { payload: Uint8Array; portnum: number; id: number; channel?: number; to?: number }): Uint8Array {
  const data = new Writer().uint(1, p.portnum).bytesField(2, p.payload).done();
  const packet = new Writer().fixed32(2, p.to ?? BROADCAST);
  if (p.channel) packet.uint(3, p.channel);
  packet.bytesField(4, data).fixed32(6, p.id);
  return new Writer().bytesField(1, packet.done()).done();
}

export type FromRadio =
  | { kind: 'packet'; from: number; portnum: number; payload: Uint8Array; rxTime: number | null }
  | { kind: 'myInfo'; nodeNum: number }
  | { kind: 'nodeInfo'; num: number; longName: string | null; shortName: string | null }
  | { kind: 'configComplete'; id: number }
  | { kind: 'other' };

const text = (b: Uint8Array) => new TextDecoder().decode(b);

/** FromRadio → ce qui nous intéresse ; tout le reste est ignoré. */
export function readFromRadio(buf: Uint8Array): FromRadio {
  for (const f of fields(buf)) {
    if (f.field === 2 && f.bytes) {
      let from = 0;
      let rxTime: number | null = null;
      let data: Uint8Array | null = null;
      for (const g of fields(f.bytes)) {
        if (g.field === 1) from = g.num;
        else if (g.field === 4 && g.bytes) data = g.bytes;
        else if (g.field === 7) rxTime = g.num;
      }
      if (!data) return { kind: 'other' }; // trame chiffrée pour un autre canal
      let portnum = 0;
      let payload = new Uint8Array();
      for (const d of fields(data)) {
        if (d.field === 1) portnum = d.num;
        else if (d.field === 2 && d.bytes) payload = d.bytes.slice();
      }
      return { kind: 'packet', from, portnum, payload, rxTime };
    }
    if (f.field === 3 && f.bytes) {
      for (const g of fields(f.bytes)) if (g.field === 1) return { kind: 'myInfo', nodeNum: g.num };
      return { kind: 'other' };
    }
    if (f.field === 4 && f.bytes) {
      let num = 0;
      let longName: string | null = null;
      let shortName: string | null = null;
      for (const g of fields(f.bytes)) {
        if (g.field === 1) num = g.num;
        else if (g.field === 2 && g.bytes)
          for (const u of fields(g.bytes)) {
            if (u.field === 2 && u.bytes) longName = text(u.bytes);
            else if (u.field === 3 && u.bytes) shortName = text(u.bytes);
          }
      }
      return { kind: 'nodeInfo', num, longName, shortName };
    }
    if (f.field === 7) return { kind: 'configComplete', id: f.num };
  }
  return { kind: 'other' };
}
