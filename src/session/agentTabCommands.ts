// Main's commands about an agent's own browser tabs, as the window carries them out: open one, show one, close one, or open a view the agent asked for.
import { agentTabRequest } from '../lib/agentTabRequest';
import { closeAgentBrowserTab, openAgentBrowserTab, openBrowserViewTab, selectAgentBrowserTab } from '../store/panes';

export const AGENT_TAB_COMMANDS: Partial<Record<string, (arg: unknown) => unknown>> = {
  'open-agent-browser-tab': (arg) => {
    if (typeof arg === 'string') return openAgentBrowserTab(arg);
    const req = agentTabRequest(arg);
    if (!req) return undefined;
    return openAgentBrowserTab(req.chatId, {
      tabKey: req.tabKey,
      focus: req.focus,
      ...('after' in req ? { after: req.after } : {}),
      ...(req.auto ? { auto: true } : {}),
    });
  },
  'open-browser-view': (arg) => openBrowserViewTab(arg),
  'close-agent-browser-tab': (arg) => {
    const req = agentTabRequest(arg);
    return req ? closeAgentBrowserTab(req.chatId, req.tabKey) : undefined;
  },
  'select-agent-browser-tab': (arg) => {
    const req = agentTabRequest(arg);
    return req ? selectAgentBrowserTab(req.chatId, req.tabKey, req.auto === true) : undefined;
  },
};
