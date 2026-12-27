// The Bots page's own nav column: a header with New bot, a row per bot (which opens its Home Chat) with its status dot and Needs-you count, the open bot's workers nested under it by item title, and a Groups row once a group exists. Nothing draws while the flag is off or the bots could not be read.
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { waitingLabel } from '../../lib/tasks';
import { Tooltip } from '../ui/Popover';
import { Bot, Plus, Users } from '../ui/icons';
import { useMollyEnabled, useMollyState } from './useMolly';
import { atWork, chatRoute, needsYou } from './parts';
import styles from './bots.module.css';
import type { MollyBot } from '../../../shared/model/molly';

/** A worker's row names the item it works on; a worker whose item is not in the view keeps its number. */
function workerLabel(bot: MollyBot, item: number | null): string {
  const found = item ? [...bot.items, ...bot.closed].find((it) => it.number === item) : undefined;
  return found?.title || (item ? `Worker #${item}` : 'Worker');
}

/** The bot's row status as the sidebar draws it: waiting while it needs the owner, working while it has live work, else none. */
export function botMark(bot: MollyBot): { status: 'waiting' | 'working'; label: string } | null {
  if (needsYou(bot)) return { status: 'waiting', label: 'Needs you' };
  if (bot.paused) return null;
  if (atWork(bot)) return { status: 'working', label: 'Working' };
  return null;
}

export function BotsNav() {
  const enabled = useMollyEnabled();
  const { state } = useMollyState();
  const route = useStore((st) => st.route);
  if (!enabled || !state?.ok) return null;
  const here = route.name === 'bots';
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
            // the bot's row stands for its Home Chat (its conversation with the owner), so only work it runs nests under it
            // a worker that waits on the owner comes first, so it is never past the last row
            const workers = open
              ? bot.chats
                  .filter((chat) => chat.role === 'worker')
                  .sort((a, b) => Number(!!b.needs) - Number(!!a.needs))
                  .slice(0, 4)
              : [];
            // a worker open in the page marks its own row, as a project's open chat does rather than its project
            const selected = open && !workers.some((chat) => chat.chatId === chatId);
            const mark = botMark(bot);
            return (
              <div key={bot.id}>
                <button
                  type="button"
                  className={`side-row ${selected ? 'selected' : ''}`}
                  aria-current={selected ? 'page' : undefined}
                  onClick={() => navigate({ name: 'bots', botId: bot.id, tab: 'chat' })}
                >
                  <span className="side-row-icon">
                    <Bot size={16} strokeWidth={1.7} />
                  </span>
                  <span className={`side-row-label ${styles.navName}`}>{bot.name}</span>
                  {bot.paused ? <span className={`${styles.meta} ${styles.navFlag}`}>paused</span> : null}
                  {needsYou(bot) ? (
                    <>
                      <span className={`${styles.badge} ${styles.navFlag}`} aria-hidden="true">
                        {needsYou(bot)}
                      </span>
                      <span className="sr-only">{`, ${waitingLabel(needsYou(bot))}`}</span>
                    </>
                  ) : null}
                  {mark ? (
                    <Tooltip label={mark.label}>
                      <span className={`row-dot ${mark.status}`} role="img" aria-label={mark.label} />
                    </Tooltip>
                  ) : null}
                </button>
                {workers.length ? (
                  <div className="side-children" role="group" aria-label={`${bot.name}'s workers`}>
                    {workers.map((chat) => {
                      const current = chat.chatId === chatId;
                      const label = workerLabel(bot, chat.item);
                      return (
                        <button
                          type="button"
                          key={chat.chatId}
                          className={`side-row linked-child ${styles.sidebarChat} ${current ? 'selected' : ''}`}
                          aria-current={current ? 'page' : undefined}
                          title={label}
                          onClick={() => navigate(chatRoute(bot, chat))}
                        >
                          <span className="side-row-label">{label}</span>
                          {chat.needs ? <span className="row-dot waiting" role="img" aria-label="Needs you" /> : null}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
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
              <span className={styles.meta}>{state.groups.length}</span>
            </button>
          ) : null}
        </div>
      </div>
    </aside>
  );
}
