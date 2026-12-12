// Computer use and computer access flags (shared.computerUse.*, shared.computerAccess.*): append new definitions here (docs/shared-files.md "Feature flags").
import { kill, NOT_ON_WINDOWS } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['shared.computerUse', 'shared.computerAccess'];

export const DEFS = [
  kill('shared.computerUse.enabled', 'computer use', NOT_ON_WINDOWS),
  kill('shared.computerUse.unattended', 'computer use while the person is away', NOT_ON_WINDOWS),
  kill('shared.computerUse.parityTools', 'the desktop_* computer-use tools in place of computer_*', NOT_ON_WINDOWS),
  kill(
    'shared.computerUse.hideBeforeAction',
    "while a chat holds the desktop, MoPilot's windows and the apps it may not use are hidden",
    NOT_ON_WINDOWS,
  ),
  {
    key: 'shared.computerUse.windowsHelper',
    default: false,
    owner: 'platform',
    remove: '2027-02-28',
    mode: 'toggle',
    description:
      'the native Windows computer-use helper (native/windows-helper, docs/computer-use-platforms.md): on Windows, with computer use itself on, main launches it over a named pipe; off, Windows says computer use there is in preview and turned off',
  },
  {
    key: 'shared.computerUse.linuxHelper',
    default: false,
    owner: 'platform',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'the observe-only Linux computer-use helper (native/linux-helper, docs/computer-use-platforms.md): on Linux, with computer use itself on, main launches it over a unix socket and offers only the app and window list tools; off, Linux says computer use there is unavailable',
  },
  kill(
    'shared.computerAccess.enabled',
    "computer access (#1364): a kill switch only; the person's own switch (Settings → Computer access) is off by default",
  ),
];
