import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * Un webhook ne doit pas servir à atteindre le réseau interne du serveur
 * (SSRF) : adresses privées, boucle locale, lien local et métadonnées cloud
 * sont refusées, après résolution DNS. Désactivable en dev et en test.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 128],
  ['::1', 128],
  ['fc00::', 7],
  ['fe80::', 10],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

export function isPrivateAddress(ip: string): boolean {
  // IPv6 qui porte une IPv4 (::ffff:a.b.c.d) : on juge l'IPv4. (Un sous-réseau ::ffff:0:0/96
  // dans la BlockList bloquerait toutes les IPv4.)
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return isPrivateAddress(mapped[1]!);
  const family = isIP(ip);
  if (family === 0) return true;
  return blocked.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

/** Raison du refus, ou null si l'adresse peut être appelée. */
export async function unsafeTarget(url: string, allowPrivate: boolean): Promise<string | null> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return 'Adresse invalide.';
  }
  if (u.protocol !== 'https:' && !(allowPrivate && u.protocol === 'http:')) return 'Le webhook doit être en HTTPS.';
  if (u.username || u.password) return 'Pas d\'identifiants dans l\'adresse : utilisez la signature.';
  if (allowPrivate) return null;
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
  if (addresses.length === 0) return 'Nom de domaine introuvable.';
  if (addresses.some(isPrivateAddress)) return 'Adresse interne refusée.';
  return null;
}
