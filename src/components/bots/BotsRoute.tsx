// The Bots page: the bot picked in the Bots nav (or the first one), opening on its Home Chat, with its other tabs, the groups of bots, and the first thing a person sees before any bot exists. Every bot's chat lives here rather than in the ordinary chat lists.
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Route } from '../../../shared/model/window';
import type { MollyBot } from '../../../shared/model/molly';
import { native } from '../../lib/native';
import { ignoring } from '../../lib/ignored';
import { navigate } from '../../store/panes';
import { Tooltip } from '../ui/Popover';
import { SquarePen } from '../ui/icons';
import { useTitleBarSlot } from '../titleBar/titleBarSlot';
import { mollyCall, refreshMolly, selectedBot, useMollyEnabled, useMollyState } from './useMolly';
import { BotHomeChat } from './BotHomeChat';
import { BotHome } from './BotHome';
import { BotChats } from './BotChats';
import { BotActivity } from './BotActivity';
import { BotMemory } from './BotMemory';
import { BotSettings } from './BotSettings';
import { NewBot } from './NewBot';
import { BotAgentLine } from './BotAgentLine';
import { initialOf, itemsNeedYou, waitingChats } from './parts';
import { GroupList, GroupRoom } from './BotGroups';
import s from './bots.module.css';

// the route's 'home' tab is the bot's items (named before the Chat tab existed)
const TABS = [
  ['chat', 'Chat'],
  ['home', 'Items'],
  ['chats', 'Chats'],
  ['activity', 'Activity'],
  ['memory', 'Memory'],
  ['settings', 'Settings'],
] as const;

type Tab = (typeof TABS)[number][0];

function BotPage({ bot, tab, chatId }: { bot: MollyBot; tab: Tab; chatId?: string }) {
  const here = (next: Tab) => navigate({ name: 'bots', botId: bot.id, tab: next });
  const [opening, setOpening] = useState(false);
  // a side chat that opens after the person moved to another bot stays in its Chats list rather than pulling them back
  const shown = useRef(true);
  useEffect(() => {
    // set on each mount, so a remount (StrictMode's included) navigates again
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const newChat = async () => {
    setOpening(true);
    try {
      const opened = await mollyCall(() => native.molly.openChat(bot.id, 'side'), 'Could not open a new chat');
      if (shown.current) navigate({ name: 'bots', botId: bot.id, tab: 'chats', chatId: opened.chatId });
    } catch {
      // mollyCall showed why
    } finally {
      setOpening(false);
    }
  };
  // how many things of each tab wait on the owner: items, and the chats that ask them something
  const waiting = waitingChats(bot);
  const counts: Partial<Record<Tab, number>> = {
    chat: waiting.filter((c) => c.role === 'home').length,
    home: itemsNeedYou(bot),
    chats: waiting.filter((c) => c.role !== 'home').length,
  };
  // one bar with the window's own buttons: in the title band, unless a split pane's chat title holds it
  const band = useTitleBarSlot();
  const bar = (
    <div className={band ? `${s.header} ${s.inBand}` : s.header}>
      <span className={s.avatar} aria-hidden="true">
        {initialOf(bot)}
      </span>
      <div className={s.identity}>
        <h1 className={s.title}>{bot.name}</h1>
        <p className={s.purpose} title={bot.purpose || undefined}>
          {bot.purpose || 'No purpose written yet.'}
        </p>
      </div>
      {bot.paused ? <span className={s.status}>Paused</span> : null}
      <nav className={s.tabs} aria-label="Bot">
        {TABS.map(([value, label]) => (
          <button type="button" key={value} className={s.tab} aria-selected={tab === value && !chatId} onClick={() => here(value)}>
            {label}
            {counts[value] ? <span className={s.badge}>{counts[value]}</span> : null}
          </button>
        ))}
      </nav>
      <Tooltip label="New chat">
        <button type="button" className="icon-btn sm" aria-label="New chat" disabled={opening} onClick={() => void newChat()}>
          <SquarePen size={15} strokeWidth={1.7} />
        </button>
      </Tooltip>
    </div>
  );
  return (
    <div className={s.page}>
      {band ? createPortal(bar, band) : bar}
      <BotAgentLine bot={bot} />
      {chatId ? (
        <BotChats bot={bot} chatId={chatId} />
      ) : tab === 'chat' ? (
        <BotHomeChat bot={bot} />
      ) : (
        <div className={s.body}>
          {tab === 'home' ? <BotHome bot={bot} /> : null}
          {tab === 'chats' ? <BotChats bot={bot} /> : null}
          {tab === 'activity' ? <BotActivity bot={bot} /> : null}
          {tab === 'memory' ? <BotMemory key={bot.id} bot={bot} /> : null}
          {tab === 'settings' ? <BotSettings key={bot.id} bot={bot} /> : null}
        </div>
      )}
    </div>
  );
}

export function BotsRoute({ route }: { route: Route }) {
  const enabled = useMollyEnabled();
  const { state, loading } = useMollyState();
  if (!enabled || route.name !== 'bots') return null;
  if (!state) {
    return (
      <div className={s.page}>
        <p className={s.empty}>{loading ? 'Opening your bots…' : 'Bots are not ready yet.'}</p>
      </div>
    );
  }
  if (!state.ok) {
    return (
      <div className={s.page}>
        <div className={`${s.card} ${s.error}`}>
          <h2 className={s.title}>Your bots could not open</h2>
          <p className={s.purpose}>{state.error.message}</p>
          {state.error.code === 'newer' ? null : state.error.code !== 'damaged' ? (
            <div className={s.actions}>
              <button type="button" className={s.button} disabled={loading} onClick={() => void refreshMolly()}>
                Try again
              </button>
            </div>
          ) : (
            <div className={s.actions}>
              <button
                type="button"
                className={s.button}
                onClick={() =>
                  void mollyCall(() => native.molly.revealCopy(), 'Could not show the copy').catch(ignoring('show the kept copy'))
                }
              >
                Show the copy
              </button>
              <button
                type="button"
                className={s.button}
                onClick={() =>
                  void mollyCall(() => native.molly.acknowledge(), 'Could not start again')
                    .then(() => navigate({ name: 'bots' }))
                    .catch(ignoring('start the bots again'))
                }
              >
                Start again
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }
  if (route.groupId) {
    const groups = state.groups ?? [];
    const group = groups.find((g) => g.id === route.groupId);
    return group ? <GroupRoom group={group} bots={state.bots} /> : <GroupList groups={groups} bots={state.bots} />;
  }
  const bot = route.botId === 'new' ? null : selectedBot(state, route.botId);
  if (!bot) {
    return (
      <div className={s.page}>
        <div className={s.body}>
          <NewBot first={state.bots.length === 0} canGroup={state.bots.length >= 2} />
        </div>
      </div>
    );
  }
  // keyed by bot, so a send or New chat still running for one bot never lands on, or holds up, another
  return <BotPage key={bot.id} bot={bot} tab={route.tab ?? 'chat'} chatId={route.chatId} />;
}
