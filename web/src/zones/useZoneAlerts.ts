import { useCallback, useRef, useState } from 'react';
import type { ZoneAlert } from '@bse/shared';
import { notify, vibrate } from '../platform/notify';

const SHOW_MS = 20_000;

/** Alertes de zone à l'écran (§3.3) : vibration, notification système si l'app est en fond, disparition seule. */
export function useZoneAlerts() {
  const [alerts, setAlerts] = useState<Array<ZoneAlert & { key: string }>>([]);
  const seq = useRef(0);
  const dismiss = useCallback((key: string) => setAlerts((list) => list.filter((a) => a.key !== key)), []);
  const push = useCallback(
    (a: ZoneAlert) => {
      const key = `${a.zoneId}-${a.at}-${seq.current++}`;
      setAlerts((list) => [{ ...a, key }, ...list].slice(0, 4));
      vibrate([120, 60, 120]);
      void notify(a.zoneName, a.message, `zone-${a.zoneId}`);
      window.setTimeout(() => dismiss(key), SHOW_MS);
    },
    [dismiss],
  );
  return { alerts, push, dismiss };
}
