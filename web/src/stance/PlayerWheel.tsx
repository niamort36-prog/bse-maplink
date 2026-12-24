import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FORMATIONS, STANCE_SPACINGS, type Formation, type StanceInput } from '@bse/shared';
import { RadialMenu, type WheelItem } from '../objects/RadialMenu';
import { formatDistance } from '../objects/geometry';
import { useSettings } from '../state/settings';
import { Icon } from '../ui/Icon';
import { FormationIcon } from './FormationIcon';

/** Roue d'un joueur touché (D121) : un allié, ou soi-même. Une entrée sans action n'apparaît pas. */
export function PlayerWheel({
  x, y, onClose, onSight, onDistance, onDetails, stance,
}: {
  x: number;
  y: number;
  onClose: () => void;
  onSight?: () => void;
  onDistance?: () => void;
  onDetails?: () => void;
  /** Je commande un groupe : secteurs et formations ; `ready` faux tant qu'il n'y a aucun équipier. */
  stance?: { ready: boolean; start: (s: StanceInput) => void };
}) {
  const { t } = useTranslation();
  const unit = useSettings((s) => s.distanceUnit);
  const [shape, setShape] = useState<Formation | null>(null);
  const act = (fn: () => void) => () => {
    onClose();
    fn();
  };
  const spacings = (kind: StanceInput['kind'], of: Formation | null): WheelItem[] =>
    STANCE_SPACINGS.map((spacing) => ({
      id: `d${spacing}`,
      label: formatDistance(spacing, unit),
      icon: of ? <FormationIcon shape={of} /> : <Icon name="sector" />,
      onSelect: act(() => stance?.start({ kind, shape: of, spacing })),
    }));

  // Formation choisie : la roue passe à l'écartement.
  if (shape) return <RadialMenu key={shape} x={x} y={y} items={spacings('formation', shape)} onClose={onClose} />;

  const items: WheelItem[] = [
    ...(onSight ? [{ id: 'sight', label: t('tools.sight'), icon: <Icon name="eye" />, onSelect: act(onSight) }] : []),
    ...(onDistance ? [{ id: 'distance', label: t('stance.distance'), icon: <Icon name="ruler" />, onSelect: act(onDistance) }] : []),
    ...(onDetails ? [{ id: 'details', label: t('stance.details'), icon: <Icon name="list" />, onSelect: act(onDetails) }] : []),
    ...(stance
      ? [
          { id: 'sector', label: t('stance.sector'), icon: <Icon name="sector" />, disabled: !stance.ready, children: spacings('sector', null) },
          {
            id: 'formation', label: t('stance.formation'), icon: <Icon name="group" />, disabled: !stance.ready,
            children: FORMATIONS.map((f) => ({ id: f, label: t(`stance.shape.${f}`), icon: <FormationIcon shape={f} />, onSelect: () => setShape(f) })),
          },
        ]
      : []),
  ];
  return <RadialMenu key="player" x={x} y={y} items={items} onClose={onClose} />;
}
