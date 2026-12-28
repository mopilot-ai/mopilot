// Where a Settings search hit lands: the tab its word is on, and the row, group or named part to show there (settingsFocus.ts finds it on the page).
// Every list holds words on screen, which the build translates as it does the pages' own titles; an object's keys are ids, which it leaves alone.
import { KEYWORDS } from './settingsSearch';

/** By page: a tab (or a tab and the page inside it, `extensions:mcps`) and the words found on it. A page's other words are on its first tab. */
const TAB_WORDS: Readonly<Record<string, Readonly<Record<string, readonly string[]>>>> = {
  about: { resources: ['Unused worktrees', 'Saved terminal lines', 'Old downloads', 'Logs'] },
  codex: {
    extensions: ['Plugins', 'Hooks', 'Keep imports in sync', 'Content to sync'],
    'extensions:mcps': ['MCP servers'],
    advanced: [
      'config.toml',
      'Cloud environments',
      'Control from ChatGPT',
      'Remote Control',
      'ChatGPT',
      'Settings folder',
      'Restart Codex',
    ],
  },
  claude: {
    extensions: ['MCP servers', 'Plugins', 'Hooks', 'Skills', 'Install a plugin', 'settings.json'],
    advanced: [
      'Cloud provider',
      'Bedrock',
      'Vertex',
      'Use cloud provider',
      'Artifacts and designs',
      'Claude Design',
      'Connect new sessions to Remote Control',
      'Remote Control',
      'Compact long idle chats before their cache expires',
      'Prompt cache',
      'CLI location',
    ],
  },
  // an agent's own page, installed or not: the list shows only the first few that can be installed
  'other-harnesses': {
    'harness:opencode': ['opencode'],
    'harness:gemini': ['Gemini', 'Gemini CLI'],
    'harness:kimi': ['Kimi Code'],
    'harness:qwen': ['Qwen Code'],
    'harness:copilot': ['Copilot', 'Copilot CLI'],
    'harness:cursor': ['Cursor', 'Cursor CLI'],
    'harness:goose': ['Goose'],
  },
  connections: {
    'this-mac': ['Phone', 'iPhone', 'QR code', 'Connect your phone', 'Control this Mac', 'Allow connections'],
    other: ['SSH', 'Remote hosts', 'Machines', 'Control other devices'],
  },
  momo: { routines: ['Routines'], sources: ['Sources'] },
};

/** The id in `table[section]` whose words hold `word`, every one of them in the table's order. */
const idsOf = (table: typeof TAB_WORDS, section: string, word: string): string[] =>
  Object.entries(table[section] ?? {}).flatMap(([id, words]) => (words.includes(word) ? [id] : []));

/** The tab a search hit on `word` of `section` opens, or undefined when the page has none for it. */
export const tabOfWord = (section: string, word: string | null): string | undefined =>
  word ? idsOf(TAB_WORDS, section, word)[0] : undefined;

/**
 * Words that are not the title of what they find, by page: the word, then the titles the hit lands on (a row's, else a group's), the
 * first that is drawn winning.
 */
const ROW_LANDS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  accounts: [
    ['Cost', 'Estimated cost'],
    ['Spend', 'Estimated cost'],
    ['Price', 'Estimated cost'],
    ['Set price', 'Estimated cost'],
    ['Model price', 'Estimated cost'],
    // each drawn only for some accounts: a key in use, a credit balance, two subscriptions
    ['API usage', 'API usage'],
    ['Credits', 'Codex credits'],
    ['Codex credits', 'Codex credits'],
    ['Switch automatically when one runs out', 'Switch automatically when one runs out', 'When every account runs out'],
  ],
  appearance: [
    ['Dark mode', 'Mode'],
    ['Light mode', 'Mode'],
    ['Accent color', 'Accent'],
    ['Screen sharing', 'Hide private details'],
  ],
  general: [
    ['New chats start with', 'Start new chats with'],
    ['Last used', 'Start new chats with'],
    ['Where new chats start', 'Where new chats start', 'Start new chats with'],
    ['Default harness', 'New chats use', 'Start new chats with'],
    ['Use for new chats', 'New chats use', 'Start new chats with'],
    ['Default for new chats', 'New chats use', 'Start new chats with'],
    ['Thinking effort', 'Thinking effort', 'Start new chats with'],
    ['Services menu', 'Quick Actions'],
  ],
  privacy: [
    ['Crash reports', 'Share usage data'],
    ['Telemetry', 'Share usage data'],
  ],
  harnesses: [['Use highest installed CLI version', 'Prefer newest version']],
  codex: [
    ['Reasoning', 'Reasoning summary'],
    ['Memory', 'Memory and instructions'],
    ['Instructions', 'AGENTS.md'],
    ['Pay with API key', 'Account'],
    // the servers are a tab of the Plugins section
    ['MCP servers', 'Plugins'],
    ['Remote Control', 'Control from ChatGPT'],
    ['ChatGPT', 'Control from ChatGPT'],
  ],
  claude: [
    ['Pay with API key', 'Account'],
    ['Cloud provider', 'Use cloud provider'],
    ['Bedrock', 'Use cloud provider'],
    ['Vertex', 'Use cloud provider'],
    ['Claude Design', 'Artifacts and designs'],
    ['Remote Control', 'Connect new sessions to Remote Control'],
    ['Prompt cache', 'Compact long idle chats before their cache expires'],
    ['CLI location', 'Version'],
  ],
  // each agent's own servers open from its row
  'other-harnesses': [
    ['MCP servers from its own settings', 'Installed', 'Available to install'],
    ['Per-server MCP switches', 'Installed', 'Available to install'],
  ],
  connections: [
    ['Phone', 'Devices that can control this Mac'],
    ['iPhone', 'Devices that can control this Mac'],
    ['QR code', 'Devices that can control this Mac'],
    ['Connect your phone', 'Connect your phone', 'Devices that can control this Mac'],
    ['Control this Mac', 'Devices that can control this Mac'],
    ['Allow connections', 'Allow connections', 'Devices that can control this Mac'],
    // signed out, one row asks to sign in; without Host the SSH hosts stand alone
    ['SSH', 'SSH hosts', 'Machines', 'Your other computers'],
    ['Remote hosts', 'SSH hosts', 'Machines', 'Your other computers'],
    ['Machines', 'Machines', 'Your other computers', 'SSH hosts'],
    ['Control other devices', 'Machines', 'Your other computers', 'SSH hosts'],
  ],
  // both are buttons of the group
  connectors: [
    ['Import MCP servers', 'MCP servers'],
    ['Add MCP server', 'MCP servers'],
  ],
  computer: [['Apps', 'Always allowed']],
  'computer-history': [
    ['Allowed apps', 'Record activity'],
    ['Allowed sites', 'Record activity'],
    ['Retention', 'Keep memories for'],
  ],
  browser: [
    ['Saved browser steps', 'Routines'],
    ['Browser profiles', 'Browser profiles', 'Data'],
    ['Cookies', 'Browsing data'],
    ['Playwright Extension', 'Playwright Extension', 'Preferred browser'],
    ['Connection token', 'Connection token', 'Preferred browser'],
    ['Chrome profile', 'Chrome profile', 'Preferred browser'],
  ],
  voice: [
    ['Speech', 'Dictation engine'],
    ['Delete all recordings', 'Delete all recordings', 'Recent recordings'],
  ],
  git: [
    ['Branches', 'Branch prefix'],
    ['Clean up worktrees', 'Automatic cleanup'],
  ],
  about: [
    ['Check for updates', 'Update automatically'],
    // drawn only for an account that gets more than one channel
    ['Update channel', 'Update channel', 'Update automatically'],
    ['Report a bug', 'Copy diagnostics'],
    ['Discord', 'Join the community'],
  ],
  superagent: [
    ['GitHub', 'Pause GitHub'],
    ['Rules', '2. Choose what it may start'],
    ['Observe', '3. Read what it would have done'],
  ],
};

/** The same for a group whose title a row also has, or that has no row to stand for it: tried before the rows above. */
const GROUP_LANDS: Readonly<Record<string, readonly (readonly string[])[]>> = {
  accounts: [['Credits', 'Credits']],
  'computer-history': [
    ['Allowed apps', 'Apps'],
    ['Allowed sites', 'Sites'],
  ],
  about: [['CLI path', 'Harnesses']],
};

/** The same for what has no title: the name a part of the page carries (`data-setting`) and the words that land on it, tried last, in this order. */
const PART_WORDS: typeof TAB_WORDS = {
  accounts: {
    'add-account': ['API key', 'Use an API key'],
    'billing-codex': ['Credits', 'Codex credits'],
    'resets-claude': ['Reset cards on Claude'],
    resets: ['Usage limit resets'],
    accounts: [
      'Sign in',
      'Sign out',
      'Login',
      'API usage',
      'Usage',
      'Limits',
      'Subscription',
      'Plan',
      'Reset cards on Claude',
      'Usage limit resets',
    ],
  },
  'other-harnesses': {
    agent: ['opencode', 'Gemini', 'Gemini CLI', 'Kimi Code', 'Qwen Code', 'Copilot', 'Copilot CLI', 'Cursor', 'Cursor CLI', 'Goose'],
    directory: ['ACP'],
  },
};

/**
 * What a search hit on `word` of `section` lands on (lib/settingsFocus.ts), the word itself unless listed above. A language may write
 * two words of a page the same: then the hit may mean the one that is a title, which comes first.
 */
export function landingFor(section: string, word: string, words: Readonly<Record<string, readonly string[]>> = KEYWORDS): string[] {
  const of = (table: typeof ROW_LANDS) => table[section]?.find(([w]) => w === word)?.slice(1) ?? [];
  const found = [
    ...of(GROUP_LANDS).map((title) => `group:${title}`),
    ...of(ROW_LANDS),
    ...idsOf(PART_WORDS, section, word).map((name) => `part:${name}`),
  ];
  const twice = (words[section] ?? []).filter((w) => w === word).length > 1;
  return found.length && !twice ? found : [word, ...found];
}
