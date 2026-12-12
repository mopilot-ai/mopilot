// App shell, UI and data flags (app.*, ui.*, data.*): append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['app', 'ui', 'data'];

export const DEFS = [
  kill(
    'app.update.stealth',
    'with an update downloaded and nothing running, the app restarts into it after ten unfocused minutes (app/stealthUpdate.cjs)',
  ),
  kill('data.legacyMirror', 'app state is also mirrored to the legacy files (electron/app/appState.cjs)'),
  {
    key: 'ui.emptyHints',
    default: false,
    owner: 'platform',
    remove: '2027-06-30',
    mode: 'toggle',
    description: 'With no chat yet, the new-chat page says the next step under its composer: type a task, or connect a phone',
  },
  {
    key: 'app.menuStatus',
    default: false,
    owner: 'platform',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'The menu-bar item lists chats that need you, running chats with Stop and plan usage per account, with basic harnesses that have a plan reader (#6151); off, no rows are added',
  },
  {
    key: 'app.phoneUsageRing',
    default: false,
    owner: 'platform',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'The phone shows a usage ring on its home and chat headers and a sheet of every plan window (#6224): this Mac offers usage.glance and the other computers’ usage; off, it offers neither the ring nor those',
  },
];
