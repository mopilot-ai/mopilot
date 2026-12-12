// Chat surface flags: append new definitions here (docs/shared-files.md "Feature flags").

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['chat'];

export const DEFS = [
  {
    key: 'chat.replyToMessage',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'Reply on a message: hovering a message offers Reply, which quotes it into the composer, and a quote in a sent message jumps to what it quotes',
  },
  {
    key: 'chat.switchKeepsAccess',
    default: false,
    owner: 'platform',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'A switch never leaves the chat with more access than it had (#6336): Plan stays Plan or the switch says why it cannot, Full access asks before it carries, and a target with no equally safe mode keeps the chat on its current agent until the user taps a choice that names the looser level',
  },
  {
    key: 'chat.approvalTarget',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'An approval card says where its action runs, "<computer> · <folder>" under the command: on the Mac\'s docked card, and on the cards this Mac sends a paired phone',
  },
  {
    key: 'chat.rewindKeepFiles',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description:
      'Rewind that would restore files asks Cancel, Keep files or Restore files, so the conversation can go back with the files left as they are (#6336)',
  },
];
