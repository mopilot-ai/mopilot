// The sidebar's Bots section: a row per bot with its Needs-you count, its chats nested under it (a worker opens where it works), and a Groups row once a group exists. Nothing draws while the flag is off or no bot exists.
import { navigate } from '../../store/panes';
import { useStore } from '../../store/core';
import { useMollyEnabled, useMollyState } from './useMolly';
import s from './bots.module.css';

const ROLE: Record<string, string> = { home: 'Home Chat', side: 'Side chat', worker: 'Worker', ask: 'Request', group: 'Group' };

export function BotsSection() {
  const enabled = useMollyEnabled();
  const { state } = useMollyState();
  const route = useStore((st) => st.route);
  if (!enabled || !state?.ok || !state.bots.length) return null;
  const here = route.name === 'bots';
  const tab = route.name === 'bots' ? (route.tab ?? 'home') : 'home';
  return (
    <div className={`sidebar-section ${s.sidebarSection}`} aria-label="Bots">
      <div className={s.sidebarHead}>Bots</div>
      {state.bots.map((bot) => {
        const selected = here && (route.botId === bot.id || (!route.botId && state.bots[0]?.id === bot.id));
        return (
          <div key={bot.id}>
            <button
              type="button"
              className={`side-row ${s.sidebarBot} ${selected ? 'selected' : ''}`}
              aria-current={selected ? 'page' : undefined}
              onClick={() => navigate({ name: 'bots', botId: bot.id, tab: selected ? tab : 'home' })}
            >
              <span className={s.dot} aria-hidden="true" />
              <span className="side-row-label">{bot.name}</span>
              {bot.paused ? <span className={s.meta}>paused</span> : null}
              {bot.counts.needs_you ? <span className={s.badge}>{bot.counts.needs_you}</span> : null}
            </button>
            {selected
              ? bot.chats
                  .filter((chat) => chat.role === 'home' || chat.role === 'worker')
                  .slice(0, 4)
                  .map((chat) => (
                    <button
                      type="button"
                      key={chat.chatId}
                      className={`side-row ${s.sidebarChat}`}
                      onClick={() => navigate({ name: 'bots', botId: bot.id, tab: 'chats', chatId: chat.chatId })}
                    >
                      <span className="side-row-label">
                        {ROLE[chat.role as keyof typeof ROLE]}
                        {chat.item ? ` #${chat.item}` : ''}
                      </span>
                    </button>
                  ))
              : null}
          </div>
        );
      })}
      <button
        type="button"
        className={`side-row ${s.sidebarBot} ${here && route.botId === 'new' ? 'selected' : ''}`}
        onClick={() => navigate({ name: 'bots', botId: 'new' })}
      >
        <span className="side-row-label">New bot</span>
      </button>
      {/* a row only once a group exists (the New bot page starts the first), so it takes no room before */}
      {state.groups?.length ? (
        <button
          type="button"
          className={`side-row ${s.sidebarBot} ${here && route.groupId ? 'selected' : ''}`}
          onClick={() => navigate({ name: 'bots', groupId: 'all' })}
        >
          <span className="side-row-label">Groups ({state.groups.length})</span>
        </button>
      ) : null}
    </div>
  );
}
