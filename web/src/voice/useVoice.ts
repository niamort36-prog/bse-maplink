import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import type { Zone } from '@bse/shared';
import type { ChatState } from '../chat/useChat';
import { iconLabel } from '../icons/catalog';
import type { LonLat } from '../objects/geometry';
import { bearing, distance } from '../objects/geometry';
import type { ShownObject } from '../objects/outbox';
import { iconEntry } from '../objects/render';
import type { Fix } from '../platform/geolocation';
import { speak, unlockSpeech } from '../platform/speech';
import { useSettings } from '../state/settings';
import { factionOf, placeOf, spokenBearing, spokenDistance, takeFresh, takeNear, type T } from './announce';

/** Marqueurs dits un par un ; au-delà, leur nombre : un plan posé d'un coup ne parle pas pendant une minute. */
const MAX_SPOKEN = 3;
/** Des marqueurs posés d'affilée arrivent un par un : on attend un peu pour les compter ensemble. */
const BATCH_MS = 1000;

interface Options {
  /** Faux dans un sandbox : rien n'y est réel. */
  enabled: boolean;
  running: boolean;
  me: string | null;
  messages: ChatState['messages'];
  orders: ChatState['orders'];
  objects: readonly ShownObject[];
  zones: readonly Zone[];
  blocked: readonly string[];
  /** Carte brouillée : aucun marqueur affiché, donc aucun annoncé. */
  jammed: boolean;
  fix: Fix | null;
  /** Vrai si l'orga laisse l'outil « suivi » (D95) : sinon ni distance ni direction. */
  bearings: boolean;
  clockSkew: number;
}

/** Annonces vocales (D170) : messages et ordres reçus, marqueurs posés par les autres, marqueurs ennemis proches. */
export function useVoice(o: Options): void {
  const { t: translate, i18n } = useTranslation();
  const t = translate as unknown as T;
  const { voiceMessages, voiceMarkers, voiceNear, distanceUnit, angleUnit } = useSettings();
  const lang = i18n.language.startsWith('en') ? 'en' : 'fr';
  const seen = useRef(new Set<string>());
  const near = useRef(new Set<string>());
  const mounted = useRef(Date.now());
  const batch = useRef<Array<() => void>>([]);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const say = (text: string) => void speak(text, lang);

  const wanted = o.enabled && (voiceMessages || voiceMarkers || voiceNear > 0);
  useEffect(() => (wanted ? unlockSpeech() : undefined), [wanted]);

  const from = (at: LonLat) => {
    if (!o.fix || !o.bearings) return null;
    const me: LonLat = [o.fix.lon, o.fix.lat];
    return t('voice.from', { distance: spokenDistance(distance(me, at), distanceUnit, t, lang), bearing: spokenBearing(bearing(me, at), angleUnit, t) });
  };
  const where = (at: LonLat) => {
    const p = placeOf(o.zones, at);
    return [...p.zones.map((name) => (/^zone\b/i.test(name) ? name : t('voice.zone', { name }))), p.cell && t('voice.cell', { cell: p.cell }), from(at)].filter(Boolean).join(', ');
  };
  const markerName = (m: ShownObject) => {
    const entry = iconEntry(m.style.iconKey);
    const faction = factionOf(m.style, entry);
    return [entry ? iconLabel(entry, translate) : t('voice.marker'), faction && t(`objects.affiliation.${faction}`), m.label].filter(Boolean).join(', ');
  };
  const fresh = <I extends { id: string; createdAt: string }>(items: readonly I[]) =>
    takeFresh(items, seen.current, mounted.current + o.clockSkew, Date.now() + o.clockSkew);

  useEffect(() => {
    if (!o.enabled) return;
    const received = [
      ...fresh(o.messages)
        .filter((m) => m.senderMembershipId !== o.me && !(m.senderMembershipId && o.blocked.includes(m.senderMembershipId)))
        .map((m) => ({ ...m, key: 'voice.message' })),
      ...fresh(o.orders)
        .filter((x) => x.recipients.some((r) => r.membershipId === o.me))
        .map((x) => ({ ...x, key: x.kind === 'stop' ? 'voice.stop' : 'voice.order' })),
    ].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    if (!voiceMessages) return;
    for (const m of received) say([t(m.key, { name: m.senderName, body: m.body }), m.position && where([m.position.lon, m.position.lat])].filter(Boolean).join('. '));
  }, [o.messages, o.orders, o.enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!o.enabled || o.jammed) return;
    const markers = o.objects.flatMap((m) => (m.kind === 'marker' && m.geometry.type === 'Point' ? [{ id: m.id, createdAt: m.createdAt, at: m.geometry.coordinates, marker: m }] : []));
    const placed = fresh(markers);
    const warned = new Set<string>();
    if (voiceNear && o.running && o.bearings && o.fix && o.fix.accuracy <= Math.max(voiceNear, 100)) {
      const hostiles = markers.filter((m) => factionOf(m.marker.style, iconEntry(m.marker.style.iconKey)) === 'hostile');
      // Celui que je viens de poser, je le connais.
      const mine = new Set(placed.filter((m) => m.marker.ownerMembershipId === o.me).map((m) => m.id));
      const entered = takeNear(hostiles, [o.fix.lon, o.fix.lat], voiceNear, near.current).filter((m) => !mine.has(m.id));
      for (const m of entered) warned.add(m.id);
      for (const m of entered.slice(0, MAX_SPOKEN)) say(t('voice.near', { name: markerName(m.marker), from: from(m.at) }));
      if (entered.length > MAX_SPOKEN) say(t('voice.nearMore', { n: entered.length - MAX_SPOKEN }));
    }
    // Un marqueur ennemi posé tout près vient d'être annoncé : pas deux fois.
    const others = placed.filter((m) => m.marker.ownerMembershipId !== o.me && !warned.has(m.id));
    if (!voiceMarkers || !others.length) return;
    batch.current.push(...others.map((m) => () => say([t('voice.placed', { name: markerName(m.marker) }), where(m.at)].filter(Boolean).join(', '))));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const said = batch.current.splice(0);
      if (said.length > MAX_SPOKEN) say(t('voice.placedMany', { n: said.length }));
      else for (const tell of said) tell();
    }, BATCH_MS);
  }, [o.objects, o.fix, o.jammed, o.running, o.enabled, voiceNear]); // eslint-disable-line react-hooks/exhaustive-deps
}
