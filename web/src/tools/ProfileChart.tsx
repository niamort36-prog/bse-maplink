import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatDistance } from '../objects/geometry';
import { useSettings } from '../state/settings';
import type { Profile, ProfilePoint } from './profile';

const W = 320;
const H = 120;
const PAD = { l: 34, r: 6, t: 8, b: 18 };

/** Profil altimétrique (distance en X, altitude en Y) ; toucher le graphe montre le point sur la carte. */
export function ProfileChart({ profile, onHover }: { profile: Profile; onHover: (p: ProfilePoint | null) => void }) {
  const { t } = useTranslation();
  const unit = useSettings((s) => s.distanceUnit);
  const [cursor, setCursor] = useState<ProfilePoint | null>(null);
  const total = profile.points.at(-1)!.d || 1;
  // Une marge pour qu'un terrain plat ne remplisse pas tout le cadre.
  const span = Math.max(profile.max - profile.min, 10);
  const zMin = profile.min - span * 0.1;
  const zMax = profile.max + span * 0.1;
  const x = (d: number) => PAD.l + (d / total) * (W - PAD.l - PAD.r);
  const y = (z: number) => PAD.t + (1 - (z - zMin) / (zMax - zMin)) * (H - PAD.t - PAD.b);
  const path = profile.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.d).toFixed(1)} ${y(p.z).toFixed(1)}`).join(' ');
  const area = `${path} L${x(total)} ${H - PAD.b} L${x(0)} ${H - PAD.b} Z`;

  const pick = (clientX: number, rect: DOMRect) => {
    const d = ((clientX - rect.left) / rect.width) * W;
    const dist = ((d - PAD.l) / (W - PAD.l - PAD.r)) * total;
    const p = profile.points.reduce((best, q) => (Math.abs(q.d - dist) < Math.abs(best.d - dist) ? q : best));
    setCursor(p);
    onHover(p);
  };

  return (
    <div className="profile-chart">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={t('tools.profileAria', { min: Math.round(profile.min), max: Math.round(profile.max) })}
        onPointerDown={(e) => pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerMove={(e) => e.buttons && pick(e.clientX, e.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => {
          setCursor(null);
          onHover(null);
        }}
      >
        <path d={area} className="profile-area" />
        <path d={path} className="profile-line" />
        <line x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} className="profile-axis" />
        <text x={PAD.l - 4} y={y(profile.max) + 4} textAnchor="end">{Math.round(profile.max)}</text>
        <text x={PAD.l - 4} y={y(profile.min) + 4} textAnchor="end">{Math.round(profile.min)}</text>
        <text x={PAD.l} y={H - 4}>0</text>
        <text x={W - PAD.r} y={H - 4} textAnchor="end">{formatDistance(total, unit)}</text>
        {cursor && (
          <g>
            <line x1={x(cursor.d)} x2={x(cursor.d)} y1={PAD.t} y2={H - PAD.b} className="profile-cursor" />
            <circle cx={x(cursor.d)} cy={y(cursor.z)} r={3.5} className="profile-dot" />
            <text x={Math.min(x(cursor.d) + 4, W - 70)} y={PAD.t + 10}>{Math.round(cursor.z)} m · {formatDistance(cursor.d, unit)}</text>
          </g>
        )}
      </svg>
    </div>
  );
}
