import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { COMMAND_MAX_LEVEL, missionOpen, missionThread, type Mission } from '@bse/shared';
import { MissionCard, type MissionActions } from '../missions/MissionCard';
import { hhmm } from '../objects/render';
import { notificationPermission, requestNotifications } from '../platform/notify';
import { isUnread, threadOf, type ShownMessage, type ThreadKey } from './model';
import type { ChatState } from './useChat';
import { Icon } from '../ui/Icon';
import { ReportForm } from '../moderation/ReportForm';
import { setBlocked, useBlocked } from '../moderation/blocks';

type Tab = 'team' | 'unit' | 'command' | 'orga' | 'staff' | 'dm' | 'listen';

interface Props {
  chat: ChatState;
  /** `marshal` : arbitre (D93), canal orga (avec toutes les équipes) et canal staff. */
  mode: 'player' | 'orga' | 'marshal';
  /** `noOrga` : sortie rapide (D59), personne ne lirait le canal orga. */
  me: { membershipId: string | null; level: number; hasUnit: boolean; noOrga?: boolean };
  /** Coéquipiers, pour les messages privés (joueur). */
  teammates: Array<{ id: string; name: string }>;
  /** Équipes, pour les annonces de l'orga. */
  teams: Array<{ id: string; name: string; color: string }>;
  quickMessages: string[];
  myPosition: [number, number] | null;
  canWrite: boolean;
  onLocate: (lon: number, lat: number) => void;
  onClose?: () => void;
  /** Dans la console : panneau intégré, pas une feuille par-dessus la carte. */
  embedded?: boolean;
  /** Missions reçues (D94), épinglées en haut de leur canal jusqu'au verdict de l'orga. */
  missions?: Mission[];
  missionActions?: MissionActions;
  /** Photos permises par l'orga (profils d'options, D95). */
  canPhoto?: boolean;
  /** Partie du joueur : signaler un message, bloquer son auteur (D108). */
  gameId?: string | null;
}

/** Chat (§4.8) : canaux équipe, escouade, commandement, orga, messages privés. */
export function ChatPanel({ chat, mode, me, teammates, teams, quickMessages, myPosition, canWrite, onLocate, onClose, embedded, missions = [], missionActions, canPhoto, gameId = null }: Props) {
  const { t } = useTranslation();
  const tabs: Tab[] =
    mode === 'orga'
      ? ['orga', 'staff', 'listen']
      : mode === 'marshal'
        ? ['orga', 'staff']
        : (['team', ...(me.hasUnit ? ['unit'] : []), ...(me.level <= COMMAND_MAX_LEVEL ? ['command'] : []), ...(me.noOrga ? [] : ['orga']), 'dm'] as Tab[]);
  const [tab, setTab] = useState<Tab>(tabs[0]!);
  const [peer, setPeer] = useState<string | null>(null);
  const [orgaTeam, setOrgaTeam] = useState<string>('');
  const [text, setText] = useState('');
  const [withPosition, setWithPosition] = useState(false);
  const [notif, setNotif] = useState(notificationPermission());
  const listRef = useRef<HTMLDivElement>(null);
  const blocked = useBlocked(mode === 'player' ? gameId : null);
  const [reporting, setReporting] = useState<string | null>(null);

  const thread: ThreadKey | null = tab === 'dm' ? (peer ? `dm:${peer}` : null) : tab === 'listen' ? null : tab;
  const visible = useMemo(() => {
    if (tab === 'listen') return chat.messages.filter((m) => m.channel !== 'orga' && m.channel !== 'staff');
    if (!thread) return [];
    return chat.messages.filter((m) => threadOf(m, me.membershipId) === thread && !(m.senderMembershipId && blocked.includes(m.senderMembershipId)));
  }, [chat.messages, tab, thread, me.membershipId, blocked]);

  // Ouvrir un fil le marque lu.
  const { markRead } = chat;
  useEffect(() => {
    const ids = visible.filter((m) => !m.pending && isUnread(m, me.membershipId)).map((m) => m.id);
    if (mode === 'orga' || ids.length > 0) markRead(ids);
  }, [visible, me.membershipId, mode, markRead]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [visible.length, tab, peer]);

  const pinned = missions.filter((m) => missionOpen(m) && missionThread(m) === tab);
  const nameOf = (id: string | null) => teammates.find((p) => p.id === id)?.name ?? chat.messages.find((m) => m.senderMembershipId === id)?.senderName ?? '?';
  const teamOf = (id: string | null) => teams.find((x) => x.id === id);

  const submit = (body: string) => {
    const clean = body.trim();
    if (!clean || !canWrite) return;
    const channel = tab === 'listen' ? null : tab;
    if (!channel || (channel === 'dm' && !peer)) return;
    chat.send({
      channel,
      body: clean,
      recipientMembershipId: channel === 'dm' ? peer : null,
      teamId: mode !== 'player' && channel === 'orga' ? orgaTeam || null : null,
      position: withPosition && myPosition ? { lon: myPosition[0], lat: myPosition[1] } : null,
    });
    setText('');
    setWithPosition(false);
  };

  const conversations = useMemo(() => {
    const ids = new Set<string>();
    for (const m of chat.messages) if (m.channel === 'dm') ids.add(threadOf(m, me.membershipId).slice(3));
    return [...ids];
  }, [chat.messages, me.membershipId]);

  const tick = (m: ShownMessage) => {
    if (m.senderMembershipId !== me.membershipId || mode === 'orga') return null;
    if (m.pending) return <span title={t('chat.pending')}>⟳</span>;
    if (m.readBy.length === 0) return <span title={t('chat.sent')}>✓</span>;
    return <span title={t('chat.readBy', { count: m.readBy.length })} style={{ color: 'var(--gold)' }}>✓✓{m.channel !== 'dm' && ` ${m.readBy.length}`}</span>;
  };

  const showComposer = canWrite && tab !== 'listen' && !(tab === 'dm' && !peer);

  return (
    <div className={embedded ? 'chat-panel chat-embedded panel' : 'player-panel chat-panel'} role="dialog" aria-label={t('chat.title')}>
      <div className="topbar" style={{ marginBottom: '0.5rem' }}>
        <h2 style={{ margin: 0, color: 'var(--gold)' }}>{t('chat.title')}</h2>
        {notif === 'default' && (
          <button className="btn" onClick={() => void requestNotifications().then(setNotif)}>{t('chat.enableNotifications')}</button>
        )}
        {onClose && <button className="btn btn-icon" onClick={onClose} aria-label={t('common.close')}>✕</button>}
      </div>

      <div className="chat-tabs" role="tablist">
        {tabs.map((x) => {
          const n = x === 'dm' ? [...chat.unread.byThread].filter(([k]) => k.startsWith('dm:')).reduce((s, [, v]) => s + v, 0) : x === 'listen' ? 0 : chat.unread.byThread.get(x) ?? 0;
          return (
            <button key={x} role="tab" aria-selected={tab === x} className="btn" onClick={() => { setTab(x); setPeer(null); }}>
              {t(`chat.channel.${x}`)}
              {n > 0 && <span className="count-badge">{n}</span>}
            </button>
          );
        })}
      </div>

      {tab === 'dm' && !peer ? (
        <ul className="rows chat-peers">
          {[...new Set([...conversations, ...teammates.map((p) => p.id)])].map((id) => {
            const n = chat.unread.byThread.get(`dm:${id}`) ?? 0;
            return (
              <li key={id} className="row">
                <button className="link-button" onClick={() => setPeer(id)}>
                  {nameOf(id)} {n > 0 && <span className="count-badge">{n}</span>}
                </button>
              </li>
            );
          })}
          {teammates.length === 0 && <li className="row dim">{t('chat.noTeammates')}</li>}
          {mode === 'player' && gameId && blocked.map((id) => (
            <li key={`blocked-${id}`} className="row">
              <span className="dim">{t('moderation.blocked', { name: nameOf(id) })}</span>
              <button className="link-button" onClick={() => setBlocked(gameId, id, false)}>{t('moderation.unblockShort')}</button>
            </li>
          ))}
        </ul>
      ) : (
        <>
          {tab === 'dm' && peer && (
            <button className="link-button" onClick={() => setPeer(null)}>← {nameOf(peer)}</button>
          )}
          {pinned.length > 0 && (
            <div className="mission-pins">
              {pinned.map((m) => (
                <MissionCard key={m.id} mission={m} me={me.membershipId} actions={missionActions} onLocate={onLocate} myPosition={myPosition} canPhoto={canPhoto} />
              ))}
            </div>
          )}
          <div className="chat-list" ref={listRef} role="log" aria-live="polite">
            {visible.length === 0 && <p className="dim">{t('chat.empty')}</p>}
            {visible.map((m) => {
              const mine = mode === 'orga' ? m.senderMembershipId === null : m.senderMembershipId === me.membershipId;
              const staffView = mode !== 'player';
              const team = teamOf(m.teamId);
              return (
                <div key={m.id} className={`chat-msg${mine ? ' mine' : ''}`}>
                  <div className="chat-meta">
                    <strong>{m.senderName}</strong>
                    {staffView && (
                      <span className="dim">
                        {' · '}
                        {team && <><span className="swatch" style={{ background: team.color }} /> {team.name} · </>}
                        {m.channel === 'orga' && !m.teamId ? t('chat.allTeams') : t(`chat.channel.${m.channel}`)}
                        {m.channel === 'dm' && ` → ${nameOf(m.recipientMembershipId)}`}
                      </span>
                    )}
                    <span className="data dim"> {hhmm(m.createdAt)}</span> {tick(m)}
                    {mode === 'player' && gameId && !mine && !m.pending && (
                      <button className="link-button chat-report" aria-label={t('moderation.report')} title={t('moderation.report')} onClick={() => setReporting(reporting === m.id ? null : m.id)}>
                        <Icon name="flag" />
                      </button>
                    )}
                  </div>
                  <div className="chat-body">{m.body}</div>
                  {m.position && (
                    <button className="link-button" onClick={() => onLocate(m.position!.lon, m.position!.lat)}><Icon name="pin" /> {t('chat.showPosition')}</button>
                  )}
                  {reporting === m.id && gameId && (
                    <ReportForm
                      gameId={gameId}
                      kind="message"
                      targetId={m.id}
                      author={m.senderMembershipId ? { membershipId: m.senderMembershipId, name: m.senderName } : null}
                      onDone={() => setReporting(null)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {showComposer && (
        <form
          className="chat-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit(text);
          }}
        >
          {mode !== 'player' && tab === 'orga' && (
            <label className="field">
              <span className="field-label">{t('chat.to')}</span>
              <select value={orgaTeam} onChange={(e) => setOrgaTeam(e.target.value)}>
                <option value="">{t('chat.allTeams')}</option>
                {teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </select>
            </label>
          )}
          {mode === 'player' && quickMessages.length > 0 && (
            <div className="quick-row">
              {quickMessages.map((q) => (
                <button key={q} type="button" className="btn" onClick={() => submit(q)}>{q}</button>
              ))}
            </div>
          )}
          <div className="chat-input-row">
            {mode === 'player' && (
              <button
                type="button"
                className="btn btn-icon"
                aria-pressed={withPosition}
                disabled={!myPosition}
                title={myPosition ? t('chat.attachPosition') : t('chat.noPosition')}
                aria-label={t('chat.attachPosition')}
                onClick={() => setWithPosition((v) => !v)}
              >
                <Icon name="pin" />
              </button>
            )}
            <input
              className="grow"
              value={text}
              maxLength={500}
              placeholder={t('chat.placeholder')}
              aria-label={t('chat.placeholder')}
              onChange={(e) => setText(e.target.value)}
            />
            <button className="btn btn-primary" type="submit" disabled={!text.trim()}>{t('chat.send')}</button>
          </div>
        </form>
      )}
    </div>
  );
}
