// Bots (molly) and Superagent flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['molly', 'superagent'];

export const DEFS = [
  {
    key: 'molly',
    default: false,
    owner: 'molly',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'Bots (designs/molly): named bot chats that keep items, start worker chats, wait on schedules and remember what they learn. While off, nothing of it runs, opens a database, lists a tool or shows UI',
  },
  {
    key: 'molly.asks',
    default: false,
    owner: 'molly',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      "Bots take requests from GitHub and Linear (designs/molly B6): the owner's notifications and Linear comments are read from this computer with their own sign-ins, and a request passes the bot's Who can ask in code. Off, no source is read; requires `molly`",
  },
  {
    key: 'molly.slack',
    default: false,
    owner: 'molly',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'Bots take requests from Slack (designs/molly B7): each bot is its own Slack app connected from this computer over Socket Mode with the tokens the owner pasted. Off, no Slack connection opens; requires `molly`',
  },
  {
    key: 'superagent',
    default: false,
    owner: 'superagent',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'Superagent (S0 and S1): takes work from GitHub, stores each event once, and records what it would accept. While off, nothing of it runs, polls, opens a database or shows UI',
  },
];
