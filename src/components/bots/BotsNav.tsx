// The Bots page's own nav column: a header with New bot, a row per bot with its Needs-you count, the open bot's chats nested under it (a worker opens where it works), and a Groups row once a group exists. Nothing draws while the flag is off or the bots could not be read.
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { Tooltip } from '../ui/Popover';
import { Bot, Plus, Users } from '../ui/icons';
import { useMollyEnabled, useMollyState } from './useMolly';
import { chatRoute } from './parts';
import s from './bots.module.css';

const ROLE: Record<string, string> = { home: 'Home Chat', side: 'Side chat', worker: 'Worker', ask: 'Request', group: 'Group' };

export function BotsNav() {
  const enabled = useMollyEnabled();
  const { state } = useMollyState();
  const route = useStore((st) => st.route);
  if (!enabled || !state?.ok) return null;
  const here = route.name === 'bots';
  const tab = route.name === 'bots' ? (route.tab ?? 'chat') : 'chat';
  const chatId = route.name === 'bots' ? route.chatId : undefined;
  const newHere = here && route.botId === 'new';
  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <span className="sidebar-title static">Bots</span>
        <div className="sidebar-header-actions">
          <Tooltip label="New bot">
            <button
              type="button"
              className={`icon-btn ${newHere ? 'on-tile' : ''}`}
              aria-label="New bot"
              aria-current={newHere ? 'page' : undefined}
              onClick={() => navigate({ name: 'bots', botId: 'new' })}
            >
              <Plus size={16} strokeWidth={1.7} />
            </button>
          </Tooltip>
        </div>
      </div>
      <div className="sidebar-scroll">
        <div className="sidebar-section" aria-label="Bots">
          {state.bots.map((bot) => {
            // with no bot in the route the first is the page's bot, unless the page is Groups, which is its own row
            const open = here && (route.botId === bot.id || (!route.botId && !route.groupId && state.bots[0]?.id === bot.id));
            const chats = open ? bot.chats.filter((chat) => chat.role === 'home' || chat.role === 'worker').slice(0, 4) : [];
            // the row of the chat the page shows is the current one (the Home Chat fills the Chat tab), as a project's open chat
            // is rather than its project; the bot's row is current on its other tabs
            const showing = (chat: (typeof chats)[number]) => (chatId ? chatId === chat.chatId : chat.role === 'home' && tab === 'chat');
            const selected = open && !chats.some(showing);
            return (
              <div key={bot.id}>
                <button
                  type="button"
                  className={`side-row ${selected ? 'selected' : ''}`}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => navigate({ name: 'bots', botId: bot.id, tab: open ? tab : 'chat' })}
                >
                  <span className="side-row-icon">
                    <Bot size={16} strokeWidth={1.7} />
                  </span>
                  <span className="side-row-label">{bot.name}</span>
                  {bot.paused ? <span className={s.meta}>paused</span> : null}
                  {bot.counts.needs_you ? (
                    <>
                      <span className={s.badge} aria-hidden="true">
                        {bot.counts.needs_you}
                      </span>
                      <span className="sr-only">{`, ${bot.counts.needs_you} need you`}</span>
                    </>
                  ) : null}
                </button>
                {chats.map((chat) => {
                  const current = showing(chat);
                  return (
                    <button
                      type="button"
                      key={chat.chatId}
                      className={`side-row ${s.sidebarChat} ${current ? 'selected' : ''}`}
                      aria-current={current ? 'page' : undefined}
                      onClick={() => navigate(chatRoute(bot, chat))}
                    >
                      <span className="side-row-label">
                        {ROLE[chat.role as keyof typeof ROLE]}
                        {chat.item ? ` #${chat.item}` : ''}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
          {/* a row only once a group exists (the New bot page starts the first), so it takes no room before */}
          {state.groups?.length ? (
            <button
              type="button"
              className={`side-row ${here && route.groupId ? 'selected' : ''}`}
              aria-current={here && route.groupId ? 'page' : undefined}
              onClick={() => navigate({ name: 'bots', groupId: 'all' })}
            >
              <span className="side-row-icon">
                <Users size={16} strokeWidth={1.7} />
              </span>
              <span className="side-row-label">Groups</span>
              <span className={s.meta}>{state.groups.length}</span>
            </button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
