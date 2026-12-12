import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ICON_CATALOG, iconUrl } from '../icons';
import { iconFile } from './render';

/** Sous-roue « Marqueurs » (§4.5) : le catalogue fourni dans assets/icons. */
export function IconPicker({ onPick, onCancel }: { onPick: (key: string) => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = ICON_CATALOG.filter((e) => !needle || e.label.toLowerCase().includes(needle));
    // Unités d'abord (l'infanterie en tête), puis mesures de coordination, puis structures.
    // Les « dessins » sont des motifs de trait, pas des marqueurs.
    const units = list.filter((e) => e.kind === 'unit').sort((a, b) => Number(b.key === 'infantry') - Number(a.key === 'infantry'));
    return [
      { title: t('objects.units'), items: units },
      { title: t('objects.controlMeasures'), items: list.filter((e) => e.kind === 'control') },
      { title: t('objects.structures'), items: list.filter((e) => e.kind === 'structure') },
    ];
  }, [q, t]);

  return (
    <div className="player-panel icon-picker" role="dialog" aria-label={t('objects.pickIcon')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <input className="grow" type="search" placeholder={t('objects.search')} aria-label={t('objects.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-icon" onClick={onCancel} aria-label={t('common.close')}>✕</button>
      </div>
      {ICON_CATALOG.length === 0 && <p className="dim">{t('objects.noIcons')}</p>}
      {groups.map(
        (g) =>
          g.items.length > 0 && (
            <section key={g.title}>
              <h3 className="field-label">{g.title}</h3>
              <div className="icon-grid">
                {g.items.map((e) => (
                  <button key={e.key} className="icon-cell" onClick={() => onPick(e.key)}>
                    <img src={iconUrl(iconFile(e, 'friend') ?? '')} alt="" loading="lazy" />
                    <span>{e.label}</span>
                  </button>
                ))}
              </div>
            </section>
          ),
      )}
    </div>
  );
}
