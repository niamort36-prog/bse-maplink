import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useBlocked } from '../moderation/blocks';
import { Icon } from '../ui/Icon';
import { inThread, isUnread, playerChannels, threadOfOrder, type ThreadKey } from './model';
import type { ChatState } from './useChat';

/** Bulles gardées à l'écran : au-delà, la fenêtre complète. */
const SHOWN = 5;

/** Derniers messages d'un canal posés sur la carte (D163), avec une ligne pour répondre. Toucher une bulle ouvre la fenêtre complète. */
export function ChatBubbles({ chat, gameId, me, canWrite, onOpen, onLocate }: {
  chat: ChatState;
  gameId: string;
  me: { membershipId: string; level: number; hasUnit: boolean; noOrga?: boolean };
  canWrite: boolean;
  onOpen: (thread: ThreadKey) => void;
  onLocate: (lon: number, lat: number) => void;
}) {
  const { t } = useTranslation();
  const channels = playerChannels(me);
  const blocked = useBlocked(gameId);
  const [thread, setThread] = useState(() => channels.find((c) => chat.unread.byThread.get(c)) ?? channels[0]!);
  const [text, setText] = useState('');
  const messages = useMemo(() => inThread(chat.messages, thread, me.membershipId, blocked), [chat.messages, thread, me.membershipId, blocked]);
  const items = [
    ...messages.map((m) => ({ ...m, order: false })),
    ...chat.orders.filter((o) => threadOfOrder(o, me.membershipId, channels) === thread).map((o) => ({ ...o, order: true })),
  ].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)).slice(-SHOWN);

  const { markRead } = chat;
  useEffect(() => {
    const ids = messages.filter((m) => !m.pending && isUnread(m, me.membershipId)).map((m) => m.id);
    if (ids.length > 0) markRead(ids);
  }, [messages, me.membershipId, markRead]);

  return (
    <section className="chat-bubbles" aria-label={t('bubbles.title')}>
      <div className="bubble-list" role="log" aria-live="polite">
        {items.map((m) => {
          const mine = m.senderMembershipId === me.membershipId;
          return (
            <div key={m.id} className={`bubble${mine ? ' mine' : ''}${m.order ? ' bubble-order' : ''}`}>
              {m.position && (
                <button aria-label={t('chat.showPosition')} title={t('chat.showPosition')} onClick={() => onLocate(m.position!.lon, m.position!.lat)}><Icon name="pin" /></button>
              )}
              <button className="bubble-text" onClick={() => onOpen(thread)}>
                {m.order && <Icon name="whistle" />} {!mine && <small>{m.senderName}</small>} {m.body} {m.pending && <span title={t('chat.pending')}>⟳</span>}
              </button>
            </div>
          );
        })}
        {items.length === 0 && <p className="bubble dim">{t('chat.empty')}</p>}
      </div>
      <form
        className="bubble-form"
        onSubmit={(e) => {
          e.preventDefault();
          const body = text.trim();
          if (!body || !canWrite) return;
          chat.send({ channel: thread, body, recipientMembershipId: null, teamId: null, position: null });
          setText('');
        }}
      >
        <select aria-label={t('bubbles.channel')} value={thread} onChange={(e) => setThread(e.target.value as typeof thread)}>
          {channels.map((c) => {
            const n = chat.unread.byThread.get(c) ?? 0;
            return <option key={c} value={c}>{t(`chat.channel.${c}`)}{n > 0 ? ` (${n})` : ''}</option>;
          })}
        </select>
        {canWrite && <input value={text} maxLength={500} placeholder={t('chat.placeholder')} aria-label={t('chat.placeholder')} enterKeyHint="send" onChange={(e) => setText(e.target.value)} />}
        <button type="button" className="btn btn-icon" aria-label={t('bubbles.all')} title={t('bubbles.all')} onClick={() => onOpen(thread)}><Icon name="fullscreen" /></button>
      </form>
    </section>
  );
}
