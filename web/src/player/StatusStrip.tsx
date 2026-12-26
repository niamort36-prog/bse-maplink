import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useServerStatus } from '../api/useServerStatus';
import type { Connection } from '../live/useLiveGame';
import { visibleInterval } from '../map/power';
import { cardinal, formatBearing, formatDistance } from '../objects/geometry';
import { hhmm } from '../objects/render';
import type { BatteryInfo } from '../platform/battery';
import { useCompass } from '../platform/compass';
import { openLocationSettings, type GeoState } from '../platform/geolocation';
import { useNetwork } from '../platform/network';
import { MeshLogo } from '../mesh/MeshLogo';
import { STRIP_ITEMS, useSettings, type StripItem } from '../state/settings';
import { Icon } from '../ui/Icon';

const landscape = window.matchMedia('(max-height: 500px) and (orientation: landscape)');
const onTurn = (fn: () => void) => {
  landscape.addEventListener('change', fn);
  return () => landscape.removeEventListener('change', fn);
};

const now = () => hhmm(new Date().toISOString());

function Clock() {
  const [time, setTime] = useState(now);
  useEffect(() => visibleInterval(() => setTime(now()), 5_000), []);
  return <span className="data">{time}</span>;
}

type Light = 'ok' | 'wait' | 'bad' | 'off';

/** Voyant : icône et pastille. Toucher dit en toutes lettres ce que la couleur résume. */
export function Lamp({ icon, light, text, onTap }: { icon: ReactNode; light: Light; text: string; onTap: () => void }) {
  return (
    <button className={`strip-lamp ${light}`} aria-label={text} title={text} onClick={onTap}>
      {icon}
      <span className={`strip-dot ${light}`} />
    </button>
  );
}

interface PlugProps {
  waiting?: number;
  onSay: (text: string) => void;
  icon?: ReactNode;
  /** Réseau du téléphone (« 5G »), ajouté au texte. */
  network?: string | null;
}

function Plug({ state, waiting = 0, onSay, icon = <Icon name="plug" size={18} />, network }: PlugProps & { state: Connection | 'checking' }) {
  const { t } = useTranslation();
  const text = [
    state === 'checking' ? t('server.checking') : t(`live.${state}`),
    network,
    waiting > 0 && t('objects.pendingCount', { count: waiting }),
  ].filter(Boolean).join(' · ');
  return <Lamp icon={icon} light={state === 'online' ? 'ok' : state === 'offline' ? 'bad' : 'wait'} text={text} onTap={() => onSay(text)} />;
}

/** Carte libre : pas de temps réel, on montre si le serveur répond. */
const ServerPlug = (props: PlugProps) => <Plug state={useServerStatus()} {...props} />;

export const ConnectionLamp = ({ connection, ...props }: PlugProps & { connection: Connection | null }) => (connection ? <Plug state={connection} {...props} /> : <ServerPlug {...props} />);

/** GPS : le toucher ouvre aussi les réglages quand la position est refusée. */
export function GpsLamp({ geo, onSay, size = 18 }: { geo: GeoState; onSay: (text: string) => void; size?: number }) {
  const { t } = useTranslation();
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const fix = geo.kind === 'fix' ? geo.fix : null;
  const gps = fix ? `${t('strip.gps')} ${t('map.accuracy', { d: formatDistance(fix.accuracy, distanceUnit) })}` : geo.kind === 'denied' ? t('map.geoDenied') : geo.kind === 'locating' ? t('map.locating') : t('map.noFix');
  return (
    <Lamp
      icon={<Icon name="satellite" size={size} />}
      light={fix ? 'ok' : geo.kind === 'locating' ? 'wait' : 'bad'}
      text={gps}
      onTap={() => {
        onSay(gps);
        if (geo.kind === 'denied') openLocationSettings();
      }}
    />
  );
}

interface Props {
  battery: BatteryInfo | null;
  economy: boolean;
  geo: GeoState;
  /** null : hors partie. */
  connection: Connection | null;
  /** Envois en attente de réseau. */
  waiting: number;
  meshOn: boolean;
  /** Texte des coordonnées, null si l'orga les a retirées ou sans position. */
  coords: string | null;
  onCoords: () => void;
  onSay: (text: string) => void;
}

/** Téléphone couché (D134) : tout l'état de l'appareil sur une ligne, à la place de l'encadré du joueur. */
export function StatusStrip(props: Props) {
  const empty = useSettings((s) => STRIP_ITEMS.every((i) => s.stripHidden.includes(i)));
  return useSyncExternalStore(onTurn, () => landscape.matches) && !empty ? <Strip {...props} /> : null;
}

function Strip({ battery, economy, geo, connection, waiting, meshOn, coords, onCoords, onSay }: Props) {
  const { t } = useTranslation();
  const angleUnit = useSettings((s) => s.angleUnit);
  const hidden = useSettings((s) => s.stripHidden);
  const show = (item: StripItem) => !hidden.includes(item);
  const compass = useCompass(show('azimuth'), economy);
  const network = useNetwork(show('network'));
  const fix = geo.kind === 'fix' ? geo.fix : null;
  // Sans boussole : la direction de marche donnée par le GPS.
  const heading = compass.heading ?? fix?.heading ?? null;
  const level = battery && Math.round(battery.level * 100);
  const azimuth = heading === null ? '—' : <><strong>{cardinal(heading)}</strong> {formatBearing(heading, angleUnit)}</>;
  return (
    <div className="status-strip">
      <div className="strip-side">
        {show('battery') && level !== null && battery && (
          <span className={`strip-battery data${battery.charging ? ' charging' : level <= 20 ? ' low' : ''}`} aria-label={t('strip.battery', { level })}>
            <svg width="26" height="13" viewBox="0 0 26 13" aria-hidden>
              <rect x="0.75" y="0.75" width="21.5" height="11.5" rx="2" fill="none" stroke="#e2e5e5" strokeWidth="1.5" />
              <path d="M24.5 4.5v4" stroke="#e2e5e5" strokeWidth="2" strokeLinecap="round" />
              <rect x="3" y="3" width={(17 * level) / 100} height="7" fill="currentColor" />
            </svg>
            {level} %
          </span>
        )}
        {!show('azimuth') ? null : compass.ask ? (
          <button className="strip-azimuth data" aria-label={t('strip.askCompass')} title={t('strip.askCompass')} onClick={compass.ask}><Icon name="compass" /> {azimuth}</button>
        ) : (
          <span className="strip-azimuth data" title={t('strip.azimuth')}><Icon name="compass" /> {azimuth}</span>
        )}
      </div>
      {show('coords') && coords && <button className="strip-coords data" onClick={onCoords} aria-label={`${t('tools.coords')} : ${coords}`}>{coords}</button>}
      <div className="strip-side strip-end">
        {show('network') && network && <span className="strip-net">{t(`strip.net.${network}`, { defaultValue: network })}</span>}
        {show('mesh') && meshOn && <Lamp icon={<MeshLogo size={20} />} light="ok" text={t('strip.mesh')} onTap={() => onSay(t('strip.mesh'))} />}
        {show('gps') && <GpsLamp geo={geo} onSay={onSay} />}
        {show('server') && <ConnectionLamp connection={connection} waiting={waiting} onSay={onSay} />}
        {show('clock') && <Clock />}
      </div>
    </div>
  );
}
