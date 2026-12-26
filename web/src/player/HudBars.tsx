import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Map as MlMap } from 'maplibre-gl';
import { useTranslation } from 'react-i18next';
import type { Connection } from '../live/useLiveGame';
import { MeshLogo } from '../mesh/MeshLogo';
import { cardinal, formatBearing, formatDistance } from '../objects/geometry';
import { useCompass } from '../platform/compass';
import type { GeoState } from '../platform/geolocation';
import { useNetwork } from '../platform/network';
import { useSettings } from '../state/settings';
import { Icon, type IconName } from '../ui/Icon';
import { ConnectionLamp, GpsLamp, Lamp } from './StatusStrip';

/*
 * Disposition en bandeaux (D163), au choix dans les réglages : état, azimut et boutons de carte en haut ; joueur, objectif
 * et outils en bas. Téléphone debout : pas la place, on garde la colonne de boutons.
 */
const roomy = window.matchMedia('(orientation: landscape) and (min-width: 560px), (min-width: 760px) and (min-device-width: 600px) and (min-device-height: 600px)');
const onResize = (fn: () => void) => {
  roomy.addEventListener('change', fn);
  return () => roomy.removeEventListener('change', fn);
};
export function useBars(): boolean {
  const wanted = useSettings((s) => s.mapLayout === 'bars');
  return useSyncExternalStore(onResize, () => roomy.matches) && wanted;
}

/** Largeur du trait d'échelle, en pixels : fixe, c'est la distance écrite qui change. */
export const SCALE_PX = 150;
/** Mètres au sol couverts par `px` pixels au centre de la carte (tuiles de 512 px). */
export const metersAcross = (px: number, lat: number, zoom: number) => (px * 40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom);

/** Graduations du ruban : tous les 5°, un point cardinal tous les 45°, à `x` degrés du centre. */
export function tapeMarks(heading: number, half = 60): Array<{ x: number; label: string | null }> {
  const marks: Array<{ x: number; label: string | null }> = [];
  for (let d = Math.ceil((heading - half) / 5) * 5; d <= heading + half; d += 5) marks.push({ x: d - heading, label: d % 45 === 0 ? cardinal(d) : null });
  // Rien sous l'azimut, au milieu, ni sous un point cardinal.
  return marks.filter((m) => Math.abs(m.x) > 20 && (m.label || !marks.some((o) => o.label && Math.abs(o.x - m.x) < 10)));
}

function Tape({ heading, text }: { heading: number; text: string }) {
  return (
    <svg className="hud-tape" viewBox="-105 0 210 24" aria-hidden>
      {tapeMarks(heading).map((m) => {
        const x = m.x * 1.7;
        return m.label ? <text key={m.x} x={x} y={16.5}>{m.label}</text> : <path key={m.x} d={`M${x} 9v7`} />;
      })}
      <text className="hud-heading" x={0} y={18.5}>{text}</text>
    </svg>
  );
}

/** Arrondis avant l'état React : un déplacement de carte ne redessine le bandeau que si un chiffre change. */
function useMapView(map: MlMap | null) {
  const [view, setView] = useState({ bearing: 0, meters: 0 });
  useEffect(() => {
    if (!map) return;
    const on = () => {
      const bearing = Math.round((map.getBearing() + 360) % 360);
      const meters = metersAcross(SCALE_PX, map.getCenter().lat, map.getZoom());
      const next = { bearing, meters: Number(meters.toPrecision(3)) };
      setView((cur) => (cur.bearing === next.bearing && cur.meters === next.meters ? cur : next));
    };
    on();
    map.on('move', on);
    return () => {
      map.off('move', on);
    };
  }, [map]);
  return view;
}

export function HudButton({ icon, label, onClick, open, pressed, disabled, badge = 0, className = '' }: {
  icon: IconName | 'north';
  label: string;
  onClick: () => void;
  /** Ouvre une fenêtre. */
  open?: boolean;
  /** Se met ou s'enlève. */
  pressed?: boolean;
  disabled?: boolean;
  badge?: number;
  className?: string;
}) {
  return (
    <button className={`hud-btn ${className}`} aria-label={label} title={label} aria-expanded={open} aria-pressed={pressed} disabled={disabled} onClick={onClick}>
      {icon === 'north' ? <strong aria-hidden>N</strong> : <Icon name={icon} size={24} />}
      {badge > 0 && <span className="count-badge">{badge}</span>}
    </button>
  );
}

export function HudTop({ map, geo, economy, connection, waiting, mesh, coords, onCoords, onSay, children }: {
  map: MlMap | null;
  geo: GeoState;
  economy: boolean;
  connection: Connection | null;
  waiting: number;
  /** null : pas de radio ici (sandbox, carte libre). */
  mesh: { on: boolean; open: () => void } | null;
  coords: string | null;
  onCoords: () => void;
  onSay: (text: string) => void;
  /** Boutons de carte, à droite. */
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const angleUnit = useSettings((s) => s.angleUnit);
  const distanceUnit = useSettings((s) => s.distanceUnit);
  const compass = useCompass(true, economy);
  const network = useNetwork(true);
  const view = useMapView(map);
  // Sans boussole ni marche (ordinateur) : l'azimut du haut de la carte.
  const aimed = compass.heading ?? (geo.kind === 'fix' ? geo.fix.heading : null);
  const heading = Math.round(aimed ?? view.bearing) % 360;
  const text = formatBearing(heading, angleUnit === 'mils' ? 'mils' : 'deg');
  const title = `${compass.ask ? t('strip.askCompass') : t(aimed === null ? 'hud.mapAzimuth' : 'hud.azimuth')} : ${text}`;
  const scale = formatDistance(view.meters, distanceUnit);
  return (
    <div className="hud-bar hud-top" role="group" aria-label={t('hud.top')}>
      <div className="hud-row">
        <div className="hud-side">
          <GpsLamp geo={geo} onSay={onSay} size={24} />
          <ConnectionLamp connection={connection} waiting={waiting} onSay={onSay} icon={<Icon name="globe" size={24} />} network={network && t(`strip.net.${network}`, { defaultValue: network })} />
          {mesh && <Lamp icon={<MeshLogo size={24} />} light={mesh.on ? 'ok' : 'off'} text={t(mesh.on ? 'strip.mesh' : 'hud.meshOff')} onTap={mesh.open} />}
          {coords && <button className="hud-coords data" onClick={onCoords} aria-label={`${t('tools.coords')} : ${coords}`}>{coords}</button>}
        </div>
        <div className="hud-azimuth">
          <button title={title} aria-label={title} onClick={compass.ask ?? (() => onSay(title))}><Tape heading={heading} text={text} /></button>
          <div className="hud-scale data" style={{ width: SCALE_PX }} aria-label={t('hud.scale', { d: scale })}><span>{scale}</span></div>
        </div>
        <div className="hud-side hud-end">{children}</div>
      </div>
    </div>
  );
}

export function HudBottom({ left, objective, onObjective, children }: { left: ReactNode; objective: string | null; onObjective: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="hud-bar hud-bottom" role="group" aria-label={t('hud.bottom')}>
      <div className="hud-row">
        <div className="hud-side">{left}</div>
        {objective ? <button className="hud-objective" aria-label={t('hud.objectiveOpen', { text: objective })} title={objective} onClick={onObjective}>{t('hud.objective')} : {objective}</button> : <span />}
        <div className="hud-side hud-end">{children}</div>
      </div>
    </div>
  );
}
