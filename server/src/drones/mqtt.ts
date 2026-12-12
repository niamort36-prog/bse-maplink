import { createServer, type Server } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { Aedes, type AuthenticateError, type Client } from 'aedes';
import { djiOsdPosition } from '@bse/shared';

/** `thing/product/<sn>/osd`, `sys/product/<sn>/status`… → sn. */
const SN = /^(?:thing|sys)\/product\/([^/]+)\//;

/**
 * Serveur MQTT de DJI Pilot 2 (DJI Cloud API, D65). La radiocommande se connecte
 * avec l'identifiant reçu à l'appairage et publie la télémétrie ; on n'en garde
 * que la position de l'aéronef. Aucun message n'est relayé d'un client à un
 * autre : chacun ne reçoit que les réponses adressées à ses propres appareils.
 */
export async function startDroneMqtt(app: FastifyInstance, port: number): Promise<() => Promise<void>> {
  const droneOf = new WeakMap<Client, string>();
  const snsOf = new WeakMap<Client, Set<string>>();

  const broker = await Aedes.createBroker({
    authenticate: (client, username, password, done) => {
      const fail = () => {
        const err = new Error('identifiants refusés') as AuthenticateError;
        (err as { returnCode: number }).returnCode = 4;
        done(err, null);
      };
      if (!username || !password) return fail();
      app.drones
        .checkLink(username, password.toString())
        .then((ok) => {
          if (!ok) return fail();
          droneOf.set(client, username);
          snsOf.set(client, new Set());
          done(null, true);
        })
        .catch(() => fail());
    },
    // Abonnements : ses propres sujets seulement, pas de joker qui écouterait les autres.
    authorizeSubscribe: (client, sub, done) => {
      if (sub.topic.startsWith('#') || /^(?:thing|sys)\/product\/[+#]/.test(sub.topic)) return done(null, null);
      done(null, sub);
    },
    authorizeForward: (client, packet) => {
      const sn = SN.exec(packet.topic)?.[1];
      return sn && snsOf.get(client)?.has(sn) ? packet : null;
    },
  });

  broker.on('publish', (packet, client) => {
    if (!client) return;
    const droneId = droneOf.get(client);
    const sn = SN.exec(packet.topic)?.[1];
    if (!droneId || !sn) return;
    snsOf.get(client)?.add(sn);
    let body: unknown;
    try {
      body = JSON.parse(packet.payload.toString());
    } catch {
      return;
    }
    if (packet.topic.endsWith('/osd')) {
      const pos = djiOsdPosition(body);
      if (pos) void app.drones.updatePosition(droneId, pos).catch((err) => app.log.warn({ err }, 'drone : position'));
      return;
    }
    // La radiocommande annonce ses appareils (update_topo) et attend un accusé.
    if (packet.topic.endsWith('/status')) {
      const msg = body as { tid?: string; bid?: string; method?: string };
      broker.publish(
        {
          cmd: 'publish',
          qos: 0,
          dup: false,
          retain: false,
          topic: `sys/product/${sn}/status_reply`,
          payload: Buffer.from(JSON.stringify({ tid: msg.tid, bid: msg.bid, method: msg.method ?? 'update_topo', timestamp: Date.now(), data: { result: 0 } })),
        },
        () => {},
      );
    }
  });

  const server: Server = createServer(broker.handle);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () => resolve());
  });
  app.log.info(`MQTT des drones à l'écoute sur le port ${port}`);
  return async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await new Promise<void>((r) => broker.close(() => r()));
  };
}
