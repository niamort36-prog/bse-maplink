import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ApplyTerrainResult, Game, Terrain, TerrainSummary } from '@bse/shared';
import { api } from '../api/client';
import { Icon } from '../ui/Icon';
import { useAsync } from '../ui/useAsync';
import { safeFileName, saveFile } from '../platform/files';

type Run = (fn: () => Promise<unknown>) => Promise<void>;

/**
 * Terrains enregistrés (D96) : la partie comme modèle (emprise, réglages, équipes,
 * ORBAT, perks, marqueurs de l'orga, zones, drapeaux), rechargée dans un brouillon.
 * Rangés au compte de l'orga ; un fichier JSON les passe à un autre orga.
 */
export function TerrainsSection({ game, readOnly, run, onApplied }: { game: Game; readOnly: boolean; run: Run; onApplied: () => void }) {
  const { t } = useTranslation();
  const list = useAsync(() => api<TerrainSummary[]>('/terrains'), []);
  const [name, setName] = useState(game.name);
  const [replace, setReplace] = useState('');
  const [report, setReport] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const draft = game.status === 'draft';

  const save = () =>
    run(async () => {
      await api(`/games/${game.id}/terrains`, { method: 'POST', body: { name: name.trim(), terrainId: replace || null } });
      setReport(t('terrains.saved', { name: name.trim() }));
      list.reload();
    });

  const load = (tr: TerrainSummary) => {
    if (!window.confirm(t('terrains.confirmLoad', { name: tr.name }))) return;
    void run(async () => {
      const r = await api<ApplyTerrainResult>(`/games/${game.id}/terrain`, { method: 'POST', body: { terrainId: tr.id } });
      setReport(
        t('terrains.loaded', { name: tr.name, teams: r.teams, units: r.units, zones: r.zones, flags: r.flags, objects: r.objects }) +
          (r.skipped.length ? ` ${t('terrains.skipped', { count: r.skipped.length })}` : ''),
      );
      onApplied();
    });
  };

  const exportOne = (tr: TerrainSummary) =>
    run(async () => {
      const full = await api<Terrain>(`/terrains/${tr.id}`);
      const blob = new Blob([JSON.stringify({ bseTerrain: 1, name: full.name, data: full.data }, null, 2)], { type: 'application/json' });
      await saveFile(blob, `${safeFileName(full.name, 'terrain')}.bse-terrain.json`);
    });

  const importFile = (f: File | undefined) => {
    if (!f) return;
    void run(async () => {
      const parsed = JSON.parse(await f.text()) as { name?: string; data?: unknown };
      await api('/terrains', { method: 'POST', body: { name: parsed.name || f.name.replace(/\..*$/, ''), data: parsed.data } });
      list.reload();
    }).finally(() => {
      if (file.current) file.current.value = '';
    });
  };

  const remove = (tr: TerrainSummary) => {
    if (!window.confirm(t('terrains.confirmDelete', { name: tr.name }))) return;
    void run(async () => {
      await api(`/terrains/${tr.id}`, { method: 'DELETE' });
      list.reload();
    });
  };

  return (
    <section className="panel stack">
      <h2><Icon name="copy" /> {t('terrains.title')}</h2>
      <p className="hint">{t('terrains.hint')}</p>
      <div className="grid-form">
        <label className="field">
          <span className="field-label">{t('terrains.name')}</span>
          <input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">{t('terrains.saveAs')}</span>
          <select value={replace} onChange={(e) => setReplace(e.target.value)}>
            <option value="">{t('terrains.newTerrain')}</option>
            {(list.data ?? []).map((tr) => (
              <option key={tr.id} value={tr.id}>{t('terrains.replace', { name: tr.name })}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="row-actions">
        <button className="btn btn-primary" disabled={!name.trim()} onClick={() => void save()}>{t('terrains.save')}</button>
        <label className="btn">
          {t('terrains.import')}
          <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => importFile(e.target.files?.[0])} />
        </label>
      </div>
      {report && <p className="notice" role="status">{report}</p>}
      {!draft && <p className="hint">{t('terrains.draftOnly')}</p>}
      {list.data?.length === 0 && <p className="dim">{t('terrains.empty')}</p>}
      <ul className="feature-list">
        {(list.data ?? []).map((tr) => (
          <li key={tr.id} className="feature-row">
            <strong>{tr.name}</strong>
            <span className="hint">
              {[
                tr.teams.join(' · '),
                t('terrains.counts', { zones: tr.counts.zones, flags: tr.counts.flags, objects: tr.counts.objects, units: tr.counts.units }),
                tr.modes.length ? tr.modes.map((m) => t(`flags.modeTab.${m}`, { defaultValue: m })).join(', ') : '',
                t('terrains.updated', { date: new Date(tr.updatedAt).toLocaleDateString() }),
              ]
                .filter(Boolean)
                .join(' — ')}
            </span>
            <div className="row-actions">
              <button className="btn" disabled={readOnly || !draft} onClick={() => load(tr)}>{t('terrains.load')}</button>
              <button className="btn" onClick={() => void exportOne(tr)}>{t('terrains.export')}</button>
              <button className="btn btn-danger" onClick={() => remove(tr)}>{t('terrains.delete')}</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
