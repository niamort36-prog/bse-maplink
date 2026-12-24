import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Map as MlMap } from 'maplibre-gl';
import { captureMap } from '../map/capture';
import { GHOST_ALLIES, GHOST_ZONES } from '../map/ghostLayer';
import type { ShownObject } from '../objects/outbox';
import { safeFileName, saveFile } from '../platform/files';
import { isNative } from '../platform/native';
import type { Ghosts } from '../sandbox/useWaitingGame';
import { useSettings } from '../state/settings';
import { COORD_FORMATS, type CoordFormat } from '../tools/coords';
import { Icon } from '../ui/Icon';
import { pdfOf } from './pdf';
import { printPages, renderSheets } from './render';
import { layoutOf, PAPERS, SCALES, scaleFitting, sheetsFor, type Orientation, type Paper, type View } from './sheet';

/** Terrain visible à l'écran, carte au nord. */
function viewOf(map: MlMap): View {
  const { lng, lat } = map.getCenter();
  const el = map.getContainer();
  const perPx = (40_075_016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** map.getZoom());
  return { center: [lng, lat], width: el.clientWidth * perPx, height: el.clientHeight * perPx };
}

/** Un ordinateur, pas une tablette ni l'app : lui seul sait imprimer directement. */
const canPrint = () => !isNative && window.matchMedia('(min-width: 1000px) and (pointer: fine)').matches;

interface Item {
  id: string;
  label: string;
  detail?: string;
}

/** Sandbox → « Imprimer » (D127) : feuilles à cocher sur la vue, échelle, papier, coordonnées et éléments affichés. */
export function PrintPanel({ map, name, objects, ghosts, noGrid, onClose }: { map: MlMap; name: string; objects: readonly ShownObject[]; ghosts: Ghosts | null; noGrid: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const settings = useSettings();
  const [view, setView] = useState<View>(() => viewOf(map));
  const [picture, setPicture] = useState<string | null>(null);
  const [paper, setPaper] = useState<Paper>('A4');
  const [orientation, setOrientation] = useState<Orientation>(() => (view.width > view.height ? 'landscape' : 'portrait'));
  const [chosenScale, setScale] = useState<number | null>(null);
  const [format, setFormat] = useState<CoordFormat>(settings.coordFormat);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [page, setPage] = useState<number | null>(null);
  const [info, setInfo] = useState<{ text: string; bad?: boolean } | null>(null);

  // Le papier a le nord en haut : la carte de l'écran aussi, pour que l'aperçu corresponde.
  useEffect(() => {
    let alive = true;
    let shot = 0;
    if (map.getBearing() || map.getPitch()) map.jumpTo({ bearing: 0, pitch: 0 });
    const look = () => {
      const mine = ++shot;
      setView(viewOf(map));
      // Fond encore en route : l'aperçu se refait une fois la carte complète.
      if (!map.areTilesLoaded()) void map.once('idle', look);
      void captureMap(map, 0.7).then((p) => alive && mine === shot && setPicture(p));
    };
    look();
    map.on('moveend', look);
    map.on('resize', look);
    return () => {
      alive = false;
      map.off('moveend', look);
      map.off('resize', look);
      map.off('idle', look);
    };
  }, [map]);

  const { frame } = layoutOf(paper, orientation);
  const scale = chosenScale ?? scaleFitting(view, frame);
  const { cols, rows, clipped, sheets } = useMemo(() => sheetsFor(view, scale, { ...frame }), [view, scale, frame.w, frame.h]); // eslint-disable-line react-hooks/exhaustive-deps
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    // Peu de feuilles : toutes. Beaucoup : celle du milieu, à compléter.
    setPicked(new Set(cols * rows <= 4 ? sheets.map((s) => s.name) : [sheets[Math.floor((rows - 1) / 2) * cols + Math.floor((cols - 1) / 2)]!.name]));
  }, [cols, rows, scale]); // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = sheets.filter((s) => picked.has(s.name));

  const itemOf = (o: ShownObject): Item => ({ id: o.id, label: o.label || t(`objects.kind.${o.kind}`), detail: `${o.label ? `${t(`objects.kind.${o.kind}`)} · ` : ''}${o.ownerName}` });
  const groups: Array<{ key: 'plan' | 'game'; items: Item[] }> = [
    { key: 'plan', items: objects.map(itemOf) },
    {
      key: 'game',
      items: ghosts
        ? [
            ...(ghosts.snapshot ? [{ id: GHOST_ALLIES, label: t('print.allies') }] : []),
            ...(ghosts.zones.length ? [{ id: GHOST_ZONES, label: t('print.zones') }] : []),
            ...ghosts.objects.map(itemOf),
          ]
        : [],
    },
  ];
  const flip = (ids: string[], hide: boolean) =>
    setHidden((h) => {
      const next = new Set(h);
      for (const id of ids) hide ? next.add(id) : next.delete(id);
      return next;
    });

  const run = async (mode: 'print' | 'download') => {
    setInfo(null);
    setPage(1);
    try {
      const { pages, missing } = await renderSheets({
        map, title: name, paper, orientation, scale, lat0: view.center[1], sheets: chosen, objects: [...objects, ...(ghosts?.objects ?? [])], hidden, format, grid: !noGrid,
        distanceUnit: settings.distanceUnit, angleUnit: settings.angleUnit, language: i18n.language, t, onPage: setPage,
      });
      const title = `${name} 1-${scale}`;
      if (mode === 'print') await printPages(pages, paper, orientation, title);
      else if (!(await saveFile(pdfOf(pages, title), `${safeFileName(title, 'Carte')}.pdf`))) return setInfo({ bad: true, text: t('sandbox.exportFailed') });
      setInfo(missing ? { bad: true, text: t('print.missing') } : mode === 'download' ? { text: t('print.done') } : null);
    } catch {
      setInfo({ bad: true, text: t('print.failed') });
    } finally {
      setPage(null);
    }
  };

  const perPxW = (view.width * 1000) / scale / (cols * frame.w);
  const perPxH = (view.height * 1000) / scale / (rows * frame.h);
  const select = <T extends string | number>(id: string, label: string, value: T, options: Array<[T, string]>, set: (v: T) => void) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(e) => set((typeof value === 'number' ? Number(e.target.value) : e.target.value) as T)}>
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );

  return (
    <div className="player-panel print-panel" role="dialog" aria-label={t('print.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('print.title')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      <div className="print-options">
        {select('print-paper', t('print.paper'), paper, (Object.keys(PAPERS) as Paper[]).map((p) => [p, p]), setPaper)}
        {select('print-orientation', t('print.orientation'), orientation, [['portrait', t('print.portrait')], ['landscape', t('print.landscape')]], setOrientation)}
        {select('print-scale', t('print.scale'), scale, SCALES.map((s) => [s, `1:${s.toLocaleString('fr-FR')}`]), setScale)}
        {!noGrid && select('print-coords', t('tools.coords'), format, COORD_FORMATS.map((f) => [f, t(`tools.formats.${f}`)]), setFormat)}
      </div>

      <p className="hint" style={{ margin: '0.25rem 0' }}>{t('print.pick', { count: chosen.length, total: sheets.length })}{clipped ? ` ${t('print.clipped')}` : ''}</p>
      <div className="print-sheets" style={{ aspectRatio: `${cols * frame.w} / ${rows * frame.h}`, gridTemplateColumns: `repeat(${cols}, 1fr)`, width: `min(100%, calc(32vh * ${((cols * frame.w) / (rows * frame.h)).toFixed(3)}))` }}>
        {picture && <img src={picture} alt="" style={{ width: `${perPxW * 100}%`, height: `${perPxH * 100}%` }} />}
        {sheets.map((s) => (
          <button
            key={s.name}
            aria-pressed={picked.has(s.name)}
            onClick={() => setPicked((p) => new Set(p.has(s.name) ? [...p].filter((n) => n !== s.name) : [...p, s.name]))}
          >
            {s.name}
          </button>
        ))}
      </div>

      {groups.map(({ key, items }) => {
        if (!items.length) return null;
        const shown = items.filter((i) => !hidden.has(i.id)).length;
        return (
          <details className="fold" key={key}>
            <summary>{t(`print.${key}`, { shown, total: items.length })}</summary>
            <button className="btn" onClick={() => flip(items.map((i) => i.id), shown === items.length)}>{t(shown === items.length ? 'sandbox.none' : 'sandbox.all')}</button>
            <ul className="pick-list">
              {items.map((i) => (
                <li key={i.id}>
                  <label className="check">
                    <input type="checkbox" checked={!hidden.has(i.id)} onChange={(e) => flip([i.id], !e.target.checked)} /> <span>{i.label} {i.detail && <span className="dim">{i.detail}</span>}</span>
                  </label>
                </li>
              ))}
            </ul>
          </details>
        );
      })}

      <div className="row-actions import-go">
        {info && <p style={{ margin: 0 }} className={info.bad ? 'error' : 'hint'} role={info.bad ? 'alert' : 'status'}>{info.text}</p>}
        {page !== null ? (
          <p className="hint" role="status">{t('print.working', { n: page, total: chosen.length })}</p>
        ) : (
          <>
            {canPrint() && <button className="btn btn-primary" disabled={!chosen.length} onClick={() => void run('print')}>{t('print.print')}</button>}
            <button className={`btn${canPrint() ? '' : ' btn-primary'}`} disabled={!chosen.length} onClick={() => void run('download')}><Icon name="download" /> {t('print.download')}</button>
          </>
        )}
      </div>
    </div>
  );
}
