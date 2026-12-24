import { useRef, useState, type FormEvent } from 'react';
import { MapImportPanel } from '../mapimport/MapImportPanel';
import { useTranslation } from 'react-i18next';
import { WEBHOOK_EVENTS, type Game, type Team, type Webhook, type WebhookEvent } from '@bse/shared';
import { api, apiBase, apiDownload } from '../api/client';
import { useAsync } from '../ui/useAsync';
import { MortarLinkPanel } from '../mortar/MortarLinkPanel';
import { MedicLinkPanel } from '../medic/MedicLinkPanel';

interface Props {
  game: Game;
  teams: Team[];
  readOnly: boolean;
  run: (fn: () => Promise<unknown>) => Promise<void>;
  onSaved?: (g: Game) => void;
}

/**
 * Onglet « Intégrations » d'une partie (§10) : webhooks sortants signés,
 * exports (GeoJSON, GPX, KML, CoT) et import de zones en GeoJSON.
 */
export function IntegrationsTab({ game, teams, readOnly, run, onSaved }: Props) {
  const { t, i18n } = useTranslation();
  const hooks = useAsync(() => api<Webhook[]>(`/games/${game.id}/webhooks`), [game.id]);
  const [events, setEvents] = useState<Set<WebhookEvent>>(new Set(['game.status', 'zone.enter', 'zone.exit', 'perk.activated']));
  const [secret, setSecret] = useState<string | null>(null);
  const [ping, setPing] = useState<Record<string, string>>({});
  const [perspective, setPerspective] = useState('');
  const [imported, setImported] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const toggle = (e: WebhookEvent) =>
    setEvents((prev) => {
      const next = new Set(prev);
      if (next.has(e)) next.delete(e);
      else next.add(e);
      return next;
    });

  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const url = String(new FormData(form).get('url'));
    void run(async () => {
      const res = await api<{ webhook: Webhook; secret: string }>(`/games/${game.id}/webhooks`, { method: 'POST', body: { url, events: [...events] } });
      setSecret(res.secret);
      form.reset();
      hooks.reload();
    });
  };

  const setActive = (h: Webhook, active: boolean) =>
    run(async () => {
      await api(`/games/${game.id}/webhooks/${h.id}`, { method: 'PATCH', body: { active } });
      hooks.reload();
    });
  const remove = (h: Webhook) =>
    confirm(t('integrations.confirmDelete', { url: h.url })) &&
    run(async () => {
      await api(`/games/${game.id}/webhooks/${h.id}`, { method: 'DELETE' });
      hooks.reload();
    });
  const test = (h: Webhook) =>
    run(async () => {
      setPing((p) => ({ ...p, [h.id]: '…' }));
      const res = await api<{ status: number | null; error: string | null }>(`/games/${game.id}/webhooks/${h.id}/ping`, { method: 'POST' });
      setPing((p) => ({ ...p, [h.id]: res.error ?? `HTTP ${res.status}` }));
      hooks.reload();
    });

  const download = (path: string, name: string) => run(() => apiDownload(`/games/${game.id}/export/${path}`, name));

  const importFile = (file: File) =>
    run(async () => {
      setImported(null);
      const body: unknown = JSON.parse(await file.text());
      const res = await api<{ created: number; skipped: number }>(`/games/${game.id}/zones/import`, { method: 'POST', body });
      setImported(t('integrations.imported', res));
    });

  const date = (iso: string | null) => (iso ? new Date(iso).toLocaleString(i18n.language) : '—');

  return (
    <div style={{ display: 'grid', gap: '1rem', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', alignItems: 'start' }}>
      <div className="stack">
        <MortarLinkPanel game={game} teams={teams} readOnly={readOnly} run={run} onSaved={onSaved} />
        <MedicLinkPanel game={game} teams={teams} readOnly={readOnly} run={run} onSaved={onSaved} />
      </div>
      <section className="panel">
        <h2>{t('integrations.webhooks')}</h2>
        <p className="hint">{t('integrations.webhooksHint')}</p>
        {secret && (
          <div className="notice" role="status">
            <p><strong>{t('integrations.secretOnce')}</strong></p>
            <code className="secret">{secret}</code>
            <button className="btn" type="button" onClick={() => setSecret(null)}>{t('apiKeys.hide')}</button>
          </div>
        )}
        <ul className="rows">
          {hooks.data?.map((h) => (
            <li key={h.id} className="row" style={{ alignItems: 'flex-start', opacity: h.active ? 1 : 0.6 }}>
              <div style={{ minWidth: 0 }}>
                <code style={{ wordBreak: 'break-all' }}>{h.url}</code>
                <div className="small">{h.events.map((e) => t(`integrations.event.${e}`)).join(' · ')}</div>
                <div className="dim small">
                  {h.active ? t('integrations.active') : t('integrations.inactive')} · {t('integrations.last')} {date(h.lastDeliveryAt)}
                  {h.lastStatus !== null && ` (HTTP ${h.lastStatus})`}
                  {h.lastError && ` · ${h.lastError}`}
                  {h.failures > 0 && ` · ${t('integrations.failures', { count: h.failures })}`}
                  {ping[h.id] && ` · ${t('integrations.test')} : ${ping[h.id]}`}
                </div>
              </div>
              {!readOnly && (
                <div className="row-actions">
                  <button className="btn" onClick={() => void test(h)}>{t('integrations.test')}</button>
                  <button className="btn" onClick={() => void setActive(h, !h.active)}>{h.active ? t('integrations.disable') : t('integrations.enable')}</button>
                  <button className="btn btn-danger" onClick={() => void remove(h)}>{t('integrations.delete')}</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {!readOnly && (
          <form onSubmit={create} style={{ marginTop: '1rem' }}>
            <div className="field">
              <label htmlFor="hook-url">{t('integrations.url')}</label>
              <input id="hook-url" name="url" type="url" required placeholder="https://exemple.fr/bse" />
            </div>
            <fieldset className="field">
              <legend>{t('integrations.events')}</legend>
              <div className="event-grid">
                {WEBHOOK_EVENTS.map((e) => (
                  <label key={e} className="check">
                    <input type="checkbox" checked={events.has(e)} onChange={() => toggle(e)} /> {t(`integrations.event.${e}`)}
                  </label>
                ))}
              </div>
            </fieldset>
            <button className="btn btn-primary" type="submit" disabled={events.size === 0}>{t('integrations.add')}</button>
          </form>
        )}
      </section>

      <div className="stack">
        <section className="panel">
          <h2>{t('integrations.exports')}</h2>
          <p className="hint">{t('integrations.exportsHint')}</p>
          <div className="row-actions">
            <button className="btn" onClick={() => void download('geojson?layers=zones,objects,members,tracks', 'partie.geojson')}>GeoJSON</button>
            <button className="btn" onClick={() => void download('gpx', 'partie.gpx')}>GPX</button>
            <button className="btn" onClick={() => void download('kml', 'partie.kml')}>KML</button>
            <button className="btn" onClick={() => void download('kmz', `${game.name}.kmz`)}>{t('integrations.kmz')}</button>
          </div>
          <div className="field" style={{ marginTop: '1rem' }}>
            <label htmlFor="cot-side">{t('integrations.cotPerspective')}</label>
            <select id="cot-side" value={perspective} onChange={(e) => setPerspective(e.target.value)}>
              <option value="">{t('integrations.neutral')}</option>
              {teams.map((tm) => <option key={tm.id} value={tm.id}>{tm.name}</option>)}
            </select>
          </div>
          <button className="btn" onClick={() => void download(`cot${perspective ? `?perspective=${perspective}` : ''}`, 'partie.cot.xml')}>{t('integrations.cot')}</button>
        </section>

        {!readOnly && (
          <section className="panel">
            <h2>{t('integrations.import')}</h2>
            <p className="hint">{t('integrations.importHint')}</p>
            <input
              ref={fileInput}
              type="file"
              accept=".geojson,.json,application/geo+json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void importFile(f).finally(() => fileInput.current && (fileInput.current.value = ''));
              }}
            />
            {imported && <p className="notice" role="status">{imported}</p>}
          </section>
        )}

        {!readOnly && <MapImportPanel gameId={game.id} teams={teams} />}

        <section className="panel">
          <h2>{t('integrations.api')}</h2>
          <p className="hint">{t('integrations.apiHint')}</p>
          <p className="small">
            <code>gameId = {game.id}</code>
          </p>
          <a className="btn" href={`${apiBase()}/api/docs`} target="_blank" rel="noreferrer">{t('apiKeys.docs')}</a>
        </section>
      </div>
    </div>
  );
}
