import { CapacitorHttp } from '@capacitor/core';

/**
 * Requête par la pile réseau d'Android (D66). Écran éteint, Android bride le
 * réseau de la vue web au bout de quelques minutes ; les positions envoyées
 * pendant la partie passent donc par ici quand l'app est en arrière-plan.
 */
export async function nativePost(url: string, token: string, body: unknown): Promise<boolean> {
  try {
    const res = await CapacitorHttp.post({
      url,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      data: body,
      connectTimeout: 10_000,
      readTimeout: 10_000,
    });
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}
