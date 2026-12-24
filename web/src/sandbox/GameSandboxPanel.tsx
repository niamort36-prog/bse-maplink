import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type GameSandbox, type LiveSnapshot, type PlayerProfile } from '@bse/shared';
import { api, ApiRequestError, type Identity } from '../api/client';
import { buildTree, type OrbatMemberView, type TreeNode } from '../orbat/tree';
import { usePlayerSession } from '../state/playerSession';
import { errorMessage } from '../ui/errors';
import { useAsync } from '../ui/useAsync';

const listSandboxes = (as: Identity) => api<GameSandbox[]>('/me/sandboxes', { as });

/** Membres de l'équipe rangés par unité, à cocher ; `hidden` : ceux qu'on ne propose pas (soi, déjà là). */
function OrbatPicker({ profile, snapshot, hidden, picked, onPick }: { profile: PlayerProfile; snapshot: LiveSnapshot | null; hidden: readonly string[]; picked: string[]; onPick: (ids: string[]) => void }) {
  const { t } = useTranslation();
  const teamId = profile.team?.id ?? '';
  const members = (snapshot?.members ?? []).filter((m) => m.teamId === teamId && !hidden.includes(m.membershipId)).map((m) => ({ ...m, name: m.callsign || m.nickname }));
  const tree = buildTree(snapshot?.units ?? [], members, teamId);
  const everyone = (n: TreeNode): OrbatMemberView[] => [...n.members, ...n.children.flatMap(everyone)];
  const toggle = (ids: string[]) => onPick(ids.every((id) => picked.includes(id)) ? picked.filter((id) => !ids.includes(id)) : [...new Set([...picked, ...ids])]);

  const box = (label: string, ids: string[], strong = false) => (
    <label className="check">
      <input type="checkbox" checked={ids.every((id) => picked.includes(id))} onChange={() => toggle(ids)} /> {strong ? <strong>{label}</strong> : label}
    </label>
  );
  const group = (key: string, label: string, list: OrbatMemberView[], ids: string[], children: TreeNode[] = []) =>
    ids.length > 0 && (
      <li key={key}>
        {box(label, ids, true)}
        <ul className="pick-list">
          {list.map((m) => <li key={m.membershipId}>{box(m.name, [m.membershipId])}</li>)}
          {children.map((c) => group(c.unit.id, c.unit.name, c.members, everyone(c).map((m) => m.membershipId), c.children))}
        </ul>
      </li>
    );
  if (!members.length) return <p className="hint">{t('sandbox.nobody')}</p>;
  return (
    <ul className="pick-list">
      {tree.roots.map((n) => group(n.unit.id, n.unit.name, n.members, everyone(n).map((m) => m.membershipId), n.children))}
      {group('loose', t('sandbox.noUnit'), tree.loose, tree.loose.map((m) => m.membershipId))}
    </ul>
  );
}

/** Dans le sandbox : son hôte invite d'autres membres de l'équipe. */
export function OrbatInvite({ sandboxId, me, snapshot }: { sandboxId: string; me: PlayerProfile; snapshot: LiveSnapshot | null }) {
  const { t, i18n } = useTranslation();
  const list = useAsync(() => listSandboxes('waiting'), [sandboxId]);
  const [picked, setPicked] = useState<string[]>([]);
  const [info, setInfo] = useState<{ text: string; bad?: boolean } | null>(null);
  const send = () => {
    setInfo(null);
    api('/me/sandbox/members', { as: 'player', method: 'POST', body: { membershipIds: picked } }).then(
      () => {
        setPicked([]);
        setInfo({ text: t('sandbox.inviteSent') });
        list.reload();
      },
      (err: unknown) => setInfo({ bad: true, text: errorMessage(err, t, i18n.language) }),
    );
  };
  if (list.error) return <p className="error">{errorMessage(list.error, t, i18n.language)}</p>;
  if (!list.data) return <p className="dim">{t('common.loading')}</p>;
  const here = list.data.find((s) => s.id === sandboxId)?.membershipIds ?? [];
  return (
    <>
      <OrbatPicker profile={me} snapshot={snapshot} hidden={[me.membershipId, ...here]} picked={picked} onPick={setPicked} />
      {picked.length > 0 && <button className="btn btn-primary" onClick={send}>{t('sandbox.inviteSend', { count: picked.length })}</button>}
      {info && <p className={info.bad ? 'error' : 'hint'} role={info.bad ? 'alert' : 'status'}>{info.text}</p>}
    </>
  );
}

/** Menu du joueur → « Sandbox » (D126) : entrer dans ceux de la partie, ou en ouvrir un avec des membres de l'ORBAT. */
export function GameSandboxPanel({ profile, snapshot, onClose }: { profile: PlayerProfile; snapshot: LiveSnapshot | null; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { other, join, show } = usePlayerSession();
  const list = useAsync(() => listSandboxes('player'), [profile.game.id]);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const enter = async (path: string, body?: object) => {
    // Un seul sandbox à la fois sur l'appareil ; celui d'une partie se rouvre d'ici, un autre serait perdu.
    if (other && !other.profile.game.parentId && !confirm(t('sandbox.replaceOther', { name: other.profile.game.name }))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api<{ token: string; profile: PlayerProfile }>(path, { as: 'player', method: 'POST', body });
      join(res.token, res.profile);
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  };
  const open = (id: string) => (other?.profile.game.id === id ? show(true) : void enter(`/me/sandboxes/${id}/open`));
  const shown = error ?? list.error;

  return (
    <div className="player-panel" role="dialog" aria-label={t('sandbox.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('sandbox.title')}</h2>
        <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>
      </div>
      {!!shown && <p className="error" role="alert">{shown instanceof ApiRequestError && shown.status === 404 ? t('stance.unsupported') : errorMessage(shown, t, i18n.language)}</p>}
      <p className="hint" style={{ marginTop: 0 }}>{t('sandbox.gameIntro')}</p>
      {!!list.data?.length && (
        <>
          <h3>{t('sandbox.existing')}</h3>
          <ul className="rows">
            {list.data.map((s) => (
              <li className="row" key={s.id}>
                <div>
                  <strong>{s.name}</strong>
                  <div className="dim">{s.mine ? t('sandbox.yours', { n: s.membershipIds.length }) : t('sandbox.by', { name: s.hostName, n: s.membershipIds.length })}</div>
                </div>
                <button className="btn btn-primary" disabled={busy} onClick={() => open(s.id)}>{t('sandbox.enter')}</button>
              </li>
            ))}
          </ul>
        </>
      )}
      {list.data && (
        <details className="fold" open={list.data.length === 0}>
          <summary>{t('sandbox.newOne')}</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void enter('/me/sandboxes', { name: name.trim() || undefined, membershipIds: picked });
            }}
          >
            <div className="field">
              <label htmlFor="sandbox-name">{t('sandbox.planName')}</label>
              <input id="sandbox-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
            </div>
            <h3>{t('sandbox.inviteOrbat')}</h3>
            <OrbatPicker profile={profile} snapshot={snapshot} hidden={[profile.membershipId]} picked={picked} onPick={setPicked} />
            <button className="btn btn-primary btn-block" disabled={busy}>{t('sandbox.create')}</button>
          </form>
        </details>
      )}
    </div>
  );
}
