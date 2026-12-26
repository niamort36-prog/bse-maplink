import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isOrgaAlert, ORGA_ALERT_PREFIX, type Message } from '@bse/shared';
import { hhmm } from '../objects/render';
import { readCache, writeCache } from '../offline/localCache';
import { beep } from '../platform/sound';

/** Alertes envoyées par les joueurs (D163), en tête du direct jusqu'à « Traité ». Le message reste dans le canal orga. */
export function OrgaAlerts({ gameId, messages, onLocate }: { gameId: string; messages: readonly Message[]; onLocate: (lon: number, lat: number) => void }) {
  const { t } = useTranslation();
  const key = `bse.orgaAlerts.${gameId}`;
  // shortcut: « Traité » ne vaut que sur cet appareil, à garder au serveur si plusieurs orgas se les partagent
  const [done, setDone] = useState<string[]>(() => readCache<string[]>(key, []));
  const open = messages.filter((m) => m.senderMembershipId && isOrgaAlert(m) && !done.includes(m.id));
  const seen = useRef(0);
  useEffect(() => {
    if (open.length > seen.current) beep(true);
    seen.current = open.length;
  }, [open.length]);
  return open.map((m) => (
    <div key={m.id} className="panel live-alert orga-alert" role="alert">
      <strong>{t('orgaAlert.console')} — {m.senderName} <span className="data">{hhmm(m.createdAt)}</span></strong>
      <span className="orga-alert-body">{m.body.slice(ORGA_ALERT_PREFIX.length).trim()}</span>
      {m.position && <button className="btn" onClick={() => onLocate(m.position!.lon, m.position!.lat)}>{t('chat.showPosition')}</button>}
      <button className="btn" onClick={() => {
        const next = [...done, m.id];
        setDone(next);
        writeCache(key, next);
      }}>{t('orgaAlert.done')}</button>
    </div>
  ));
}
