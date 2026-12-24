import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ICON_CATALOG, ICON_CATEGORIES, iconLabel, iconUrl, type IconCategory, type IconEntry } from '../icons';
import { iconFile } from './render';
import { Icon } from '../ui/Icon';

type Tab = IconCategory | 'recent';
/** Préférences de l'appareil (pas des données de partie) : derniers symboles posés, dernier onglet. */
const RECENT_KEY = 'bse.recentIcons';
const TAB_KEY = 'bse.iconTab';
const MAX_RECENT = 12;

function readRecent(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? v.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

/** Retient un symbole posé en tête des « Récents ». */
export function rememberIcon(key: string): void {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([key, ...readRecent().filter((k) => k !== key)].slice(0, MAX_RECENT)));
  } catch {
    /* stockage plein ou interdit : sans importance */
  }
}

/** Ordre dans un onglet : l'infanterie en tête des unités, puis l'ordre du catalogue. */
const FIRST: Record<string, number> = { infantry: -2, 'infantry-motorized': -1 };

/**
 * Sous-roue « Marqueurs » (§4.5, D89) : onglets de catégories qui défilent de
 * gauche à droite (et qu'on change en glissant sur la grille), symboles en
 * grille qui défile de haut en bas, onglet « Récents » et recherche.
 */
export function IconPicker({ onPick, onCancel, start, only = ICON_CATEGORIES }: { onPick: (key: string) => void; onCancel: () => void; /** Catégorie choisie dans la roue (D132). */ start?: IconCategory; /** Onglets proposés, le premier ouvert d'abord. */ only?: readonly IconCategory[] }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<Tab>(() => {
    if (start) return start;
    const saved = localStorage.getItem(TAB_KEY) as Tab | null;
    return saved && (saved === 'recent' || only.includes(saved)) ? saved : only[0]!;
  });
  const TABS = useMemo<readonly Tab[]>(() => ['recent', ...only], [only]);
  const offered = useMemo(() => ICON_CATALOG.filter((e) => e.category !== null && only.includes(e.category)), [only]);
  const recent = useMemo(readRecent, []);
  const tabsRef = useRef<HTMLDivElement>(null);
  const label = (e: IconEntry) => iconLabel(e, t);

  const byTab = useMemo(() => {
    const out = new Map<Tab, IconEntry[]>();
    for (const c of ICON_CATEGORIES) {
      out.set(
        c,
        ICON_CATALOG.filter((e) => e.category === c).sort((a, b) => (FIRST[a.key] ?? 0) - (FIRST[b.key] ?? 0)),
      );
    }
    out.set('recent', recent.map((k) => offered.find((e) => e.key === k)).filter((e): e is IconEntry => !!e));
    return out;
  }, [recent, offered]);

  const needle = q.trim().toLowerCase();
  const items = needle
    ? offered.filter((e) => label(e).toLowerCase().includes(needle) || e.label.toLowerCase().includes(needle))
    : (byTab.get(tab) ?? []);

  const choose = (next: Tab) => {
    setTab(next);
    setQ('');
    localStorage.setItem(TAB_KEY, next);
  };

  // L'onglet choisi reste visible dans la barre qui défile.
  useEffect(() => {
    tabsRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [tab]);

  // Glisser à gauche ou à droite sur la grille : onglet suivant ou précédent.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: React.TouchEvent) => {
    const p = e.touches[0];
    swipe.current = p ? { x: p.clientX, y: p.clientY } : null;
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    const s = swipe.current;
    const p = e.changedTouches[0];
    swipe.current = null;
    if (!s || !p || needle) return;
    const dx = p.clientX - s.x;
    const dy = p.clientY - s.y;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    const i = TABS.indexOf(tab) + (dx < 0 ? 1 : -1);
    if (i >= 0 && i < TABS.length) choose(TABS[i]!);
  };

  return (
    <div className="player-panel icon-picker" role="dialog" aria-label={t('objects.pickIcon')}>
      <div className="topbar">
        <input className="grow" type="search" placeholder={t('objects.search')} aria-label={t('objects.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn btn-icon" onClick={onCancel} aria-label={t('common.close')}>
          ✕
        </button>
      </div>
      <div className="icon-tabs" role="tablist" ref={tabsRef}>
        {TABS.map((k) => (
          <button
            key={k}
            role="tab"
            aria-selected={!needle && tab === k}
            className="icon-tab"
            onClick={() => choose(k)}
            title={t(`objects.iconCategory.${k}`)}
            aria-label={t(`objects.iconCategory.${k}`)}
          >
            {k === 'recent' ? <Icon name="history" /> : t(`objects.iconCategory.${k}`)}
          </button>
        ))}
      </div>
      <div className="icon-scroll" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        {ICON_CATALOG.length === 0 && <p className="dim">{t('objects.noIcons')}</p>}
        {needle && <h3 className="field-label">{t('objects.results')}</h3>}
        {!needle && tab === 'recent' && items.length === 0 && <p className="hint">{t('objects.noRecent')}</p>}
        <div className="icon-grid" role="tabpanel">
          {items.map((e) => (
            <button
              key={e.key}
              className="icon-cell"
              onClick={() => {
                rememberIcon(e.key);
                onPick(e.key);
              }}
            >
              <img src={iconUrl(iconFile(e, 'friend') ?? '')} alt="" loading="lazy" />
              <span>{label(e)}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
