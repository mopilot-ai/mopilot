// The Bots page: the bot picked in the sidebar (or the first one), its tabs, the groups of bots, and the first thing a person sees before any bot exists. Every bot's chat lives here rather than in the ordinary chat lists.
import type { Route } from '../../../shared/model/window';
import type { MollyBot } from '../../../shared/model/molly';
import { native } from '../../lib/native';
import { navigate } from '../../store/panes';
import { selectedBot, useMollyEnabled, useMollyState } from './useMolly';
import { BotHome } from './BotHome';
import { BotChats } from './BotChats';
import { BotActivity } from './BotActivity';
import { BotMemory } from './BotMemory';
import { BotSettings } from './BotSettings';
import { NewBot } from './NewBot';
import { GroupList, GroupRoom } from './BotGroups';
import s from './bots.module.css';

const TABS = [
  ['home', 'Home'],
  ['chats', 'Chats'],
  ['activity', 'Activity'],
  ['memory', 'Memory'],
  ['settings', 'Settings'],
] as const;

type Tab = (typeof TABS)[number][0];

function BotPage({ bot, tab, chatId }: { bot: MollyBot; tab: Tab; chatId?: string }) {
  const here = (next: Tab) => navigate({ name: 'bots', botId: bot.id, tab: next });
  return (
    <div className={s.page}>
      <header className={s.header}>
        <span className={s.avatar} aria-hidden="true">
          {bot.name.slice(0, 1).toUpperCase()}
        </span>
        <div>
          <h1 className={s.title}>{bot.name}</h1>
          <p className={s.purpose}>{bot.purpose || 'No purpose written yet.'}</p>
        </div>
        <div className={s.headerActions}>
          {bot.paused ? <span className={s.status}>Paused</span> : null}
          {bot.counts.needs_you ? <span className={s.badge}>{bot.counts.needs_you}</span> : null}
          <button type="button" className={s.button} onClick={() => here('chats')}>
            Chats
          </button>
        </div>
      </header>
      <nav className={s.tabs} aria-label="Bot">
        {TABS.map(([value, label]) => (
          <button type="button" key={value} className={s.tab} aria-selected={tab === value && !chatId} onClick={() => here(value)}>
            {label}
            {value === 'home' && bot.counts.needs_you ? <span className={s.badge}>{bot.counts.needs_you}</span> : null}
          </button>
        ))}
      </nav>
      {chatId ? (
        <BotChats bot={bot} chatId={chatId} />
      ) : (
        <div className={s.body}>
          {tab === 'home' ? <BotHome bot={bot} /> : null}
          {tab === 'chats' ? <BotChats bot={bot} /> : null}
          {tab === 'activity' ? <BotActivity bot={bot} /> : null}
          {tab === 'memory' ? <BotMemory key={`${bot.id}:${bot.soul}`} bot={bot} /> : null}
          {tab === 'settings' ? <BotSettings key={`${bot.id}:${bot.updatedAt}`} bot={bot} /> : null}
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
          <div className={s.actions}>
            <button
              type="button"
              className={s.button}
              onClick={() => void native.molly.acknowledge().then(() => navigate({ name: 'bots' }))}
            >
              Start a new database
            </button>
          </div>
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
  return <BotPage bot={bot} tab={route.tab ?? 'home'} chatId={route.chatId} />;
}
