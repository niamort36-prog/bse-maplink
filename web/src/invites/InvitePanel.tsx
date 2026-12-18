import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { createPortal } from 'react-dom';
import { isInSubtree, LEVEL, type Invite, type Rank, type Team, type Unit } from '@bse/shared';

/** Valeur du choix « Marshall » dans la liste des grades (aucun grade n'a ce niveau). */
const MARSHAL = 0;
import { api, joinUrl, type Identity } from '../api/client';
import { QrCode } from '../ui/QrCode';
import { useAsync } from '../ui/useAsync';
import { errorMessage } from '../ui/errors';

interface Props {
  gameId: string;
  as: Identity;
  /** Niveau de celui qui invite : 1 pour l'orga. */
  viewerLevel: number;
  teams: Team[];
  units: Unit[];
  ranks: Rank[];
  /** Pour un gradé : son unité, pour limiter les choix à sa branche (le serveur tranche de toute façon). */
  viewerUnitId?: string | null;
  readOnly?: boolean;
}

/** Génération, affichage plein écran, impression et révocation des QR (§3.6, §4.9). */
export function InvitePanel({ gameId, as, viewerLevel, teams, units, ranks, viewerUnitId = null, readOnly = false }: Props) {
  const { t, i18n } = useTranslation();
  const invites = useAsync(() => api<Invite[]>(`/games/${gameId}/invites`, { as }), [gameId, as]);
  const [error, setError] = useState<string | null>(null);
  const [shown, setShown] = useState<Invite | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [picked, setTeamId] = useState('');
  const teamId = picked || teams[0]?.id || '';
  const [printing, setPrinting] = useState(false);

  // MARSHAL : choix « Marshall » (arbitre, D93), réservé à l'orga ; ce n'est pas un grade.
  const levels = useMemo(() => {
    const all = [LEVEL.orga, MARSHAL, LEVEL.commander, LEVEL.captain, LEVEL.squadLeader, LEVEL.player] as number[];
    return all.filter((l) => (viewerLevel <= LEVEL.orga ? true : l > viewerLevel));
  }, [viewerLevel]);
  const teamless = (l: number) => l === LEVEL.orga || l === MARSHAL;
  const [level, setLevel] = useState<number>(levels[levels.length - 1] ?? LEVEL.player);

  const rankLabel = (l: number) => (l === MARSHAL ? t('invite.marshal') : l === LEVEL.orga ? t('invite.orgaLevel') : (ranks.find((r) => r.level === l)?.label ?? t('console.rankLevel', { level: l })));
  const teamUnits = units.filter((u) => u.teamId === teamId && (!viewerUnitId || isInSubtree(units, viewerUnitId, u.id)));
  const describe = (inv: Invite) =>
    [
      teams.find((x) => x.id === inv.teamId)?.name,
      rankLabel(inv.marshal ? MARSHAL : inv.level),
      units.find((u) => u.id === inv.unitId)?.name,
    ]
      .filter(Boolean)
      .join(' · ');

  const state = (inv: Invite) => {
    if (inv.revokedAt) return 'revoked';
    if (inv.expiresAt && Date.parse(inv.expiresAt) <= Date.now()) return 'expired';
    if (inv.maxUses !== null && inv.uses >= inv.maxUses) return 'expired';
    return 'active';
  };

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const expires = String(form.get('expiresAt') ?? '');
    const maxUses = String(form.get('maxUses') ?? '');
    const unitId = String(form.get('unitId') ?? '');
    setError(null);
    try {
      const created = await api<Invite>(`/games/${gameId}/invites`, {
        as,
        method: 'POST',
        body: {
          level: level === MARSHAL ? LEVEL.player : level,
          marshal: level === MARSHAL,
          teamId: teamless(level) ? null : teamId || null,
          unitId: teamless(level) ? null : unitId || null,
          expiresAt: expires ? new Date(expires).toISOString() : null,
          maxUses: maxUses ? Number(maxUses) : null,
        },
      });
      invites.reload();
      setShown(created);
    } catch (err) {
      setError(errorMessage(err, t, i18n.language));
    }
  };

  const revoke = async (inv: Invite) => {
    await api(`/invites/${inv.id}/revoke`, { as, method: 'POST' }).catch(() => {});
    invites.reload();
  };

  const copy = async (inv: Invite) => {
    await navigator.clipboard?.writeText(joinUrl(inv.token)).catch(() => {});
    setCopied(inv.id);
    setTimeout(() => setCopied(null), 1500);
  };

  const print = () => {
    setPrinting(true);
    // Laisse le temps aux QR de la planche de se dessiner avant l'impression.
    setTimeout(() => {
      window.print();
      setPrinting(false);
    }, 400);
  };

  const active = (invites.data ?? []).filter((i) => state(i) === 'active');
  const inactive = (invites.data ?? []).filter((i) => state(i) !== 'active');
  const inviteRow = (inv: Invite) => {
    const s = state(inv);
    return (
      <li key={inv.id} className="row" data-state={s}>
        <div>
          <strong>{describe(inv)}</strong>
          <div className="dim data">
            {t(`invite.${s}`)} ·{' '}
            {inv.maxUses !== null ? t('invite.uses', { uses: inv.uses, max: inv.maxUses }) : t('invite.usesUnlimited', { uses: inv.uses })}
            {inv.expiresAt && ` · ${new Date(inv.expiresAt).toLocaleString(i18n.language)}`}
          </div>
        </div>
        <div className="row-actions">
          {s === 'active' && <button className="btn" onClick={() => setShown(inv)}>{t('invite.show')}</button>}
          {s === 'active' && <button className="btn" onClick={() => void copy(inv)}>{copied === inv.id ? t('invite.copied') : t('invite.copy')}</button>}
          {s === 'active' && !readOnly && <button className="btn" onClick={() => void revoke(inv)}>{t('invite.revoke')}</button>}
        </div>
      </li>
    );
  };

  const limits = (
    <>
      <div className="field">
        <label htmlFor="inv-exp">{t('invite.expiresAt')}</label>
        <input id="inv-exp" name="expiresAt" type="datetime-local" />
      </div>
      <div className="field">
        <label htmlFor="inv-max">{t('invite.maxUses')}</label>
        <input id="inv-max" name="maxUses" type="number" min={1} max={1000} inputMode="numeric" />
      </div>
    </>
  );

  return (
    <div className="stack">
      {!readOnly && (
        <form className="panel" onSubmit={submit}>
          <h2>{t('invite.new')}</h2>
          <div className="grid-form">
            <div className="field">
              <label htmlFor="inv-level">{t('invite.level')}</label>
              <select id="inv-level" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
                {levels.map((l) => (
                  <option key={l} value={l}>{rankLabel(l)}</option>
                ))}
              </select>
            </div>
            {level === MARSHAL && <p className="hint" style={{ gridColumn: '1 / -1' }}>{t('invite.marshalHint')}</p>}
            {!teamless(level) && (
              <>
                <div className="field" hidden={teams.length <= 1}>
                  <label htmlFor="inv-team">{t('invite.team')}</label>
                  <select id="inv-team" value={teamId} onChange={(e) => setTeamId(e.target.value)} disabled={teams.length <= 1}>
                    {teams.map((team) => (
                      <option key={team.id} value={team.id}>{team.name}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="inv-unit">{t('invite.unit')}</label>
                  <select id="inv-unit" name="unitId" defaultValue={viewerUnitId ?? ''}>
                    {!viewerUnitId && <option value="">{t('invite.none')}</option>}
                    {teamUnits.map((u) => (
                      <option key={u.id} value={u.id}>{u.name}</option>
                    ))}
                  </select>
                </div>
              </>
            )}
            {as === 'orga' && limits}
          </div>
          {/* Téléphone : les limites facultatives sont repliées pour garder le formulaire court. */}
          {as === 'player' && (
            <details className="fold">
              <summary>{t('invite.limits')}</summary>
              <div className="grid-form">{limits}</div>
            </details>
          )}
          {error && <p className="error" role="alert">{error}</p>}
          <button className="btn btn-primary" type="submit" disabled={!teamless(level) && !teamId}>
            {t('invite.create')}
          </button>
        </form>
      )}

      <section className="panel">
        <div className="topbar" style={{ marginBottom: '0.5rem' }}>
          <h2 style={{ margin: 0 }}>{t('invite.title')}</h2>
          {active.length > 0 && <button className="btn" onClick={print}>{t('invite.print')}</button>}
        </div>
        {invites.data?.length === 0 && <p className="dim">{t('invite.none_yet')}</p>}
        {/* Actives d'abord ; expirées, épuisées et révoquées repliées : la liste reste courte. */}
        <ul className="rows">{active.map(inviteRow)}</ul>
        {inactive.length > 0 && (
          <details className="fold">
            <summary>{t('invite.inactive', { n: inactive.length })}</summary>
            <ul className="rows">{inactive.map(inviteRow)}</ul>
          </details>
        )}
      </section>

      {shown &&
        createPortal(
          // Plein écran blanc, QR maximal : scannable directement sur l'écran du téléphone (§3.6).
          <button className="qr-fullscreen" onClick={() => setShown(null)} aria-label={t('common.close')}>
            <QrCode value={joinUrl(shown.token)} size={Math.min(window.innerWidth, window.innerHeight) * 0.75} />
            <strong>{describe(shown)}</strong>
            <span>{t('invite.fullscreenClose')}</span>
          </button>,
          document.body,
        )}

      {printing &&
        createPortal(
          <div className="print-sheet">
            {active.map((inv) => (
              <div key={inv.id} className="print-card">
                <QrCode value={joinUrl(inv.token)} size={200} />
                <strong>{describe(inv)}</strong>
                <span>{t('invite.scanHint')}</span>
              </div>
            ))}
          </div>,
          document.body,
        )}
    </div>
  );
}
