// Settings search: the words each page answers to beyond its name, which pages a query finds and why, and the
// pieces of a name to highlight. Pure; the sidebar draws the results (components/pages/Settings.tsx).
import type { FlagKey } from './flags';

/** What each page holds, in the words someone would type to find it. */
export const KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  accounts: [
    'Sign in',
    'Sign out',
    'Login',
    'API key',
    'API usage',
    'Usage',
    'Estimated cost',
    'Cost',
    'Spend',
    'Price',
    'Set price',
    'Model price',
    'Limits',
    'Credits',
    'Codex credits',
    'Subscription',
    'Pay with',
    'Plan',
    'Switch automatically when one runs out',
    'When every account runs out',
    'Use an API key',
    'Reset cards on Claude',
    'Usage limit resets',
  ],
  general: [
    'Where new chats start',
    'Language',
    'mopilot command',
    'Command line tool',
    'Quick Actions',
    'Services menu',
    'Default permissions',
    'Full access',
    'Task folder',
    'Open files in',
    'Show in menu bar',
    'Confirm before quitting',
    'Expand panels',
    'Show panel button',
    'iOS Simulator',
    'Android Emulator',
    'Terminal position',
    'Run scheduled tasks',
    'Start new chats with',
    'New chats start with',
    'Last used',
    'Thinking effort',
    'New chats use',
    'Use for new chats',
    'Default for new chats',
    'Default harness',
    'Send with',
    'Suggest a next message',
    'When you ask for an unrelated task',
    'Open chats where you left off',
    'Auto (all harnesses) picks for',
    'Auto prefers your subscription',
    'Automatically archive inactive chats',
    'Apply code review fixes automatically',
    'Resume after quota resets',
    'Switch harness at a usage limit',
    'Fallback order',
    'Keep Full access when switching by itself',
    'Automatic switching may use',
    'Follow-up behavior: Queue or Steer',
    'Notifications',
    'Notification quiet hours',
    'Show reasoning',
  ],
  appearance: [
    'Theme',
    'Dark mode',
    'Light mode',
    'Accent color',
    'Background',
    'Foreground',
    'Chat font size',
    'Line height',
    'Chat width',
    'Code font size',
    'Wrap long lines in code blocks',
    'Hide private details',
    'Screen sharing',
  ],
  labs: ['Experimental', 'Beta', 'Bots', 'Early access'],
  mini: ['Floating window', 'Quick Chat shortcut'],
  shortcuts: ['Hotkeys', 'Key bindings'],
  privacy: ['Share usage data', 'Crash reports', 'Telemetry', 'Request log', 'Privacy policy', "Delete data you've shared"],
  harnesses: ['Prefer newest version', 'Use highest installed CLI version'],
  codex: [
    'Models',
    'Reasoning',
    'Web search',
    'Memory',
    'AGENTS.md',
    'Instructions',
    'Pay with API key',
    'Plugins',
    'MCP servers',
    'Hooks',
    'config.toml',
    'Cloud environments',
    'Control from ChatGPT',
    'Remote Control',
    'ChatGPT',
    'Output detail',
    'Reasoning summary',
    'Reasoning efforts',
    'Custom rules',
    'Use memory',
    'Include tool-assisted chats',
    'Delete memories',
    'Keep imports in sync',
    'Content to sync',
    'Settings folder',
    'Restart Codex',
  ],
  claude: [
    'Models',
    'CLAUDE.md',
    'Instructions',
    'Pay with API key',
    'Cloud provider',
    'Bedrock',
    'Vertex',
    'MCP servers',
    'Plugins',
    'Hooks',
    'Skills',
    'Use cloud provider',
    'Artifacts and designs',
    'Connect new sessions to Remote Control',
    'Remote Control',
    'Compact long idle chats before their cache expires',
    'Prompt cache',
    'Claude Design',
    'Install a plugin',
    'settings.json',
    'CLI location',
  ],
  // the vendors' own product names too ("Gemini CLI"), which people search by
  'other-harnesses': [
    'opencode',
    'Gemini',
    'Gemini CLI',
    'Kimi Code',
    'Qwen Code',
    'Copilot',
    'Copilot CLI',
    'Cursor',
    'Cursor CLI',
    'Goose',
    'ACP',
    'MCP servers from its own settings',
    'Per-server MCP switches',
  ],
  computer: [
    'Computer control',
    'Screen Recording',
    'Accessibility',
    'Input Monitoring',
    'Apps',
    "Allow brief switching to the app when background control doesn't work",
    'Use Codex Computer Use in Codex chats',
    'Always allowed',
    'Blocked apps',
    'Block another app',
  ],
  'computer-access': [
    'Remote',
    'Let paired devices use this Mac',
    'Allow computers on this network',
    'Pair a device',
    'Other computers',
    'Access log',
    'Revoke',
  ],
  'computer-history': [
    'Memories',
    'Record activity',
    'Allowed apps',
    'Allowed sites',
    'Passwords and secure fields',
    'Keep memories for',
    'Retention',
  ],
  browser: [
    'Routines',
    'Saved browser steps',
    'Browser profiles',
    'Preferred browser',
    'Open web links in',
    'Open local sites in',
    'Show full URL',
    'Record turn replays',
    'Browsing data',
    'Location',
    'Ask where to save downloads',
    'MoPilot extension',
    'Use Claude in Chrome',
    'Playwright Extension',
    'Connection token',
    'Chrome profile',
    'Cookies',
    'Storage',
    'Site permissions',
    'Site access',
    'Downloads and uploads',
    'Browsing history',
    'Full CDP access',
  ],
  voice: [
    'Dictation engine',
    'Stop after silence',
    'Clean up dictation',
    'Vocabulary',
    'Add words',
    'Microphone',
    'Speech',
    'Language',
    'Voice input hotkey',
    'Recent recordings',
    'Delete all recordings',
  ],
  connections: [
    'Phone',
    'iPhone',
    'QR code',
    'Connect your phone',
    'SSH',
    'Remote hosts',
    'Machines',
    'Control this Mac',
    'Control other devices',
    'Allow connections',
  ],
  connectors: ['Apps', 'GitHub', 'Linear', 'Jira', 'MCP servers', 'Import MCP servers', 'Add MCP server'],
  git: [
    'Branch prefix',
    'Show only last turn changes',
    'Worktree root',
    'Delete old worktrees',
    'Delete branch on archive',
    'Worktrees to keep',
    'Automatic cleanup',
    'Clean up worktrees',
    'Branch merged',
    'No commits or changes',
    'Chat deleted',
    'Not used for',
    'Branches',
  ],
  archived: ['Archive', 'Restore chats'],
  about: [
    'Version',
    'Check for updates',
    'Update automatically',
    'Update channel',
    'Copy diagnostics',
    'Report a bug',
    'Join the community',
    'Discord',
    'Third-party notices',
    'Request log',
    'CLI path',
    'Resources',
    'Unused worktrees',
    'Saved terminal lines',
    'Old downloads',
    'Logs',
  ],
  // two pages that Settings lists only for some: an account MoMo is allowed for, and while Superagent's switch is on
  momo: ['Brain', 'Routines', 'Proactivity', 'Quiet hours', 'Notify', 'Pause MoMo', 'Reset MoMo', 'Sources'],
  superagent: ['Repository', 'Allowed people', 'Observe', 'Pause everything', 'GitHub', 'Rules'],
};

/** Words of rows that a system doesn't draw, by system and page: a hit on one would open the page and show nothing. */
const NOT_ON: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  linux: { general: ['Quick Actions', 'Services menu'] },
  // nor the command line tool (settings/CommandLineRow.tsx)
  win32: { general: ['Quick Actions', 'Services menu', 'mopilot command', 'Command line tool'] },
};

/** The same for rows that a switch (shared/flags) keeps out of a release until they are ready. */
const BEHIND = {
  'cli.enabled': { general: ['mopilot command', 'Command line tool'] },
} satisfies Partial<Record<FlagKey, Record<string, string[]>>>;

/** The words each page answers to on `platform`, as Node names it, with the switches as `on` says. */
export function keywordsOn(platform: string, on: (flag: FlagKey) => boolean = () => true): Readonly<Record<string, readonly string[]>> {
  const off = Object.entries(BEHIND).flatMap(([flag, pages]) => (on(flag as FlagKey) ? [] : [pages]));
  const hidden: Readonly<Record<string, readonly string[]>>[] = Object.hasOwn(NOT_ON, platform) ? [NOT_ON[platform], ...off] : off;
  if (!hidden.length) return KEYWORDS;
  return Object.fromEntries(
    Object.entries(KEYWORDS).map(([page, words]) => [page, words.filter((w) => !hidden.some((pages) => pages[page]?.includes(w)))]),
  );
}

export interface SearchHit<T> {
  item: T;
  /** the page's own words that matched, when its name did not: shown under the name */
  hint: string | null;
  /** the first of those words: the setting to land on; null when the page matched by name */
  target: string | null;
}

/** At most this many matched words under a page's name. */
const HINTS = 2;

/**
 * The pages a query finds, in sidebar order: by name, group or keyword, case-insensitively. A page found by name
 * shows no hint; one found only through its keywords shows the words that matched. An empty query finds everything.
 */
export function searchSettings<T extends { id: string; label: string; group: string }>(
  items: readonly T[],
  query: string,
  keywords: Readonly<Record<string, readonly string[]>> = KEYWORDS,
): SearchHit<T>[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.map((item) => ({ item, hint: null, target: null }));
  return items.flatMap<SearchHit<T>>((item) => {
    if (item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q)) return [{ item, hint: null, target: null }];
    const words = (keywords[item.id] ?? []).filter((k) => k.toLowerCase().includes(q));
    return words.length ? [{ item, hint: words.slice(0, HINTS).join(' · '), target: words[0] }] : [];
  });
}

/** A text cut where the query appears, so the matches can be marked. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  const q = query.trim().toLowerCase();
  if (!q) return [{ text, hit: false }];
  const parts: { text: string; hit: boolean }[] = [];
  const low = text.toLowerCase();
  let at = 0;
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
    if (i > at) parts.push({ text: text.slice(at, i), hit: false });
    parts.push({ text: text.slice(i, i + q.length), hit: true });
    at = i + q.length;
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false });
  return parts;
}
