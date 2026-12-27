// "Browser tabs" in the composer's @ menu (BU-09): the chat's in-app browser tabs, from main's agent
// tab state and the pane's titles and URLs, and the tabs in the user's Chrome that the chat's browser
// tools reported (through the narration adapters). Picking one inserts a tab token
// (shared/tabMentions.mjs) that each harness adapter serializes on send. The menu's last row, after the chats and
// files, asks for a Chrome tab no agent has yet: the user picks it in Chrome (store/chromePick.ts).
import { useMemo } from 'react';
import { useStore } from '../../store/core';
import { chatOf } from '../../store/chats';
import { browserTabsSeen, hostOf, type BrowserWhere, type SeenTab } from '../../lib/agentNarration';
import { chatAgentTabs } from '../../lib/agentTabs';
import type { AgentTabView } from '../../lib/native';
import { AppWindow, Globe } from '../ui/icons';
import { useChromePickOffer } from './useChromePickOffer';

export interface BrowserTabOption {
  key: string;
  where: BrowserWhere;
  title: string;
  url: string;
  tabId: string | null;
  browserId: string | null;
  /** the row that asks for a tab rather than naming one */
  pick?: true;
}

const PICK_ROW: BrowserTabOption = {
  key: 'pick',
  where: 'chrome',
  title: 'Pick a Chrome tab…',
  url: '',
  tabId: null,
  browserId: null,
  pick: true,
};
/** What a user types to find it, from the second letter on: one letter, or a word of a file's name, is a search for something else. */
const PICK_WORDS = ['chrome tab', 'browser tab', 'tab'];

type PaneTabLike = { kind: string; agentChat?: string; agentTab?: string; url?: string; title?: string };

/** The tabs the @ menu offers for a query: in-app tabs on a web page first, then the user's Chrome tabs. */
export function browserTabOptions(o: {
  app: { key: string; tabs: AgentTabView[] } | null;
  paneTabs: PaneTabLike[];
  seen: SeenTab[];
  query: string;
  limit?: number;
}): BrowserTabOption[] {
  const out: BrowserTabOption[] = [];
  for (const v of o.app?.tabs ?? []) {
    const pane = o.paneTabs.find((t) => t.kind === 'browser' && t.agentChat === o.app!.key && (t.agentTab ?? null) === v.tabKey);
    const url = pane?.url || v.origin || '';
    if (v.kind !== 'tab' || !/^https?:/.test(url)) continue;
    out.push({ key: `app:${v.tabId}`, where: 'app', title: pane?.title || url, url, tabId: v.tabId, browserId: null });
  }
  for (const t of o.seen) out.push({ key: `${t.where}:${t.tabId}:${t.url}`, ...t });
  const q = o.query.trim().toLowerCase();
  return out.filter((t) => t.title.toLowerCase().includes(q) || t.url.toLowerCase().includes(q)).slice(0, o.limit ?? 6);
}

/**
 * The @ menu's browser tabs for a chat (none for a chat not started yet), and at the end the row that asks for one: for its words, and for a bare "@" in a chat
 * that has MoPilot's connection to Chrome.
 */
export function useBrowserTabMentions(threadId: string | null, query: string): BrowserTabOption[] {
  const agentTabs = useStore((s) => s.agentTabs);
  const paneTabs = useStore((s) => s.paneTabs);
  const turns = useStore((s) => (threadId ? s.runtime[threadId]?.turns : undefined));
  const offer = useChromePickOffer(threadId);
  const typed = query.trim().toLowerCase();
  const pick = offer?.off === null && (typed ? typed.length > 1 && PICK_WORDS.some((w) => w.startsWith(typed)) : offer.ready);
  return useMemo(() => {
    const seen = threadId ? browserTabsSeen((turns ?? []).flatMap((t) => t.items)) : [];
    const tabs = threadId ? browserTabOptions({ app: chatAgentTabs(agentTabs, threadId, chatOf), paneTabs, seen, query }) : [];
    return pick ? [...tabs, PICK_ROW] : tabs;
  }, [threadId, agentTabs, paneTabs, turns, query, pick]);
}

/** The "Browser tabs" section (rows 0…n-1 of the menu's keyboard order), or the row that asks for a tab, which has no label. */
export function BrowserTabRows({
  tabs,
  index,
  setIndex,
  onPick,
}: {
  tabs: BrowserTabOption[];
  index: number;
  setIndex: (n: number) => void;
  onPick: (t: BrowserTabOption) => void;
}) {
  if (!tabs.length) return null;
  return (
    <>
      {!tabs[0].pick && <div className="composer-popup-label">Browser tabs</div>}
      {tabs.map((t, i) => (
        <div
          key={t.key}
          className={`menu-item ${i === index ? 'kbd-active' : ''}`}
          onMouseMove={() => setIndex(i)}
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(t);
          }}
        >
          <span className="menu-icon">{t.where === 'app' ? <AppWindow size={15} /> : <Globe size={15} />}</span>
          <span className="mention-name">{t.title}</span>
          {!t.pick && <span className="mention-path">{`${t.where === 'app' ? 'Built-in browser' : 'Chrome'} · ${hostOf(t.url)}`}</span>}
        </div>
      ))}
    </>
  );
}
