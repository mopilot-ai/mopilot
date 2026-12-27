// One bot's chats: its Home Chat, side chats and worker chats. A chat opens in this page, so the bot's conversation stays under the bot rather than in the ordinary chat lists.
import { useEffect, useState } from 'react';
import { native } from '../../lib/native';
import { errorText } from '../../lib/ignored';
import { navigate } from '../../store/panes';
import { openThread } from '../../store/threads';
import type { MollyBot } from '../../../shared/model/molly';
import { ThreadView } from '../thread/ThreadView';
import { harnessKindLabel } from '../../harness/defaultHarness';
import { mollyCall } from './useMolly';
import { Status, chatRoute, when } from './parts';
import s from './bots.module.css';

const ROLE: Record<string, string> = { home: 'Home Chat', side: 'Side chat', worker: 'Worker chat', ask: 'Request', group: 'Group chat' };

function BotChat({ bot, chatId }: { bot: MollyBot; chatId: string }) {
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    openThread(chatId).catch((e: unknown) => setError(errorText(e)));
  }, [chatId]);
  const chat = bot.chats.find((c) => c.chatId === chatId);
  return (
    <div className={s.chat}>
      <div className={s.chatHeader}>
        <button type="button" className={s.button} onClick={() => navigate({ name: 'bots', botId: bot.id, tab: 'chats' })}>
          All chats
        </button>
        <span className={s.meta}>
          {ROLE[chat?.role ?? 'side'] ?? 'Chat'}
          {chat?.item ? ` for item #${chat.item}` : ''}
        </span>
      </div>
      {error ? <p className={`${s.card} ${s.error}`}>{error}</p> : <ThreadView threadId={chatId} inPane />}
    </div>
  );
}

export function BotChats({ bot, chatId }: { bot: MollyBot; chatId?: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (chatId) return <BotChat bot={bot} chatId={chatId} />;
  const home = bot.chats.find((c) => c.role === 'home');
  const open = async (role: 'home' | 'side') => {
    // a Home Chat that exists opens in the Chat tab; a first one opens here while main's next view catches up
    if (role === 'home' && home) return navigate(chatRoute(bot, home));
    setBusy(role);
    try {
      const opened = await mollyCall(() => native.molly.openChat(bot.id, role), `Could not open the ${role} chat`);
      if (opened?.chatId) navigate({ name: 'bots', botId: bot.id, tab: 'chats', chatId: opened.chatId });
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className={s.column}>
      <div className={s.actions}>
        <button type="button" className={`${s.button} ${s.primary}`} disabled={busy !== null} onClick={() => void open('home')}>
          {home ? 'Open Home Chat' : `Say hello to ${bot.name}`}
        </button>
        <button type="button" className={s.button} disabled={busy !== null} onClick={() => void open('side')}>
          New side chat
        </button>
      </div>
      {bot.chats.length === 0 ? <p className={s.empty}>No chats yet. Its Home Chat is where {bot.name} speaks first.</p> : null}
      {bot.chats.map((chat) => (
        <button
          type="button"
          key={chat.chatId}
          className={s.card}
          style={{ textAlign: 'left' }}
          onClick={() => navigate(chatRoute(bot, chat))}
        >
          <span className={s.cardTitle}>
            {ROLE[chat.role ?? 'side'] ?? 'Chat'}
            {chat.item ? ` · item #${chat.item}` : ''} {chat.needs ? <Status status="needs_you" /> : null}
          </span>
          <span className={s.meta}>
            {when(chat.at)} · {harnessKindLabel((chat.kind ?? 'codex') as never)}
          </span>
        </button>
      ))}
    </div>
  );
}
