// Linked session orchestration flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['sessions'];

export const DEFS = [
  {
    key: 'sessions.headroomHold',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'New linked sessions wait while their harness has under a tenth of its usage left, with the reason on their card, and start once it has room (electron/session/orchestration/headroom.cjs)',
  },
  {
    key: 'sessions.runningCap',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'At most four of the sessions a chat started run at once; the rest wait their turn with the reason on their card (electron/session/orchestration/runningCap.cjs)',
  },
  {
    key: 'sessions.watchdog',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'A linked session that may have stalled (a repeating call, failures in a row, long quiet, a card left unanswered) says so on its card and to the chat that started it; nothing is stopped or answered (electron/session/orchestration/watchdog.cjs)',
  },
];
