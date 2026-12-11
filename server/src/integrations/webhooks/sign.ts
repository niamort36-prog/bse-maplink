import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Signature d'un webhook (§10) : HMAC-SHA256 de « <timestamp>.<corps> » avec
 * le secret du webhook. Le destinataire refait le calcul, et refuse un
 * horodatage trop vieux (rejeu).
 */
export function sign(secret: string, timestamp: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export function verify(secret: string, timestamp: string, body: string, signature: string, now = Date.now(), toleranceSec = 300): boolean {
  if (Math.abs(now / 1000 - Number(timestamp)) > toleranceSec) return false;
  const expected = Buffer.from(sign(secret, timestamp, body));
  const given = Buffer.from(signature);
  return expected.length === given.length && timingSafeEqual(expected, given);
}
