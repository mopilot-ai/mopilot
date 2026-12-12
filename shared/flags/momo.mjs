// MoMo flags: append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['momo'];

export const DEFS = [
  kill('momo.enabled', 'MoMo (#2139): a kill switch only; MoMo exists just for accounts the server invited (electron/momo/access.cjs)'),
  {
    key: 'momo.outputs',
    default: false,
    owner: 'momo',
    remove: '2027-02-28',
    mode: 'toggle',
    description:
      "MoMo Outputs (#2139, designs/momo-outputs): MoMo's momo_save_file / momo_save_sheet tools and the panel's Outputs list; off, none of it exists for the model or the panel (Reset MoMo still deletes saved files)",
  },
  {
    key: 'momo.stableToolName',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "In the Mac app, MoMo's Claude Code chats keep one tool server name across app restarts (#6243, momo/toolServerName.cjs), so a resumed chat doesn't record its tool list again each time; off, the name is new at every start",
  },
  {
    key: 'momo.routinePreflight',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "Before a MoMo routine's run, its declared sources (sources/hub.cjs SOURCE_IDS) are checked ready (#6243, electron/momo/routines.cjs start): all missing skips a scheduled run (pausing it with a blocked mark, told to MoMo's chat once) or refuses Run now; some missing runs with only the ready ones named in its prompt and the sources hub's scope; off, a run never checks and always starts, as before this flag",
  },
  {
    key: 'momo.home',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "MoMo's home on a Host (M1, designs/momo-m1-home): MoMo's chats, memory, routines and cards live on a machine's Host and keep running with the app closed; off, MoMo runs in the Mac app as before and no client asks a Host for MoMo",
  },
  {
    key: 'momo.routineCards',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "A MoMo routine's result (#6243, electron/momo/routineReport.cjs) goes into its main chat as a note (the mechanism its nudges use), not a message: it shows as MoMo's, starts no model turn and never grows the transcript as a reply would; off, a run's result is still sent as a message that starts a turn, as before this flag",
  },
  {
    key: 'momo.warmOnFollow',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "In the Mac app, a paired phone opening MoMo's main chat starts its Claude Code process at once, as a window showing it does, so the first message doesn't wait for a cold start (#6243, session/warmOnOpen.cjs); off, only a Mac window warms it",
  },
  {
    key: 'momo.hostLink',
    default: false,
    owner: 'momo',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "MoMo's home starts and follows its tasks on the user's other machines by itself (#5474, option B): the owner allows MoMo per machine, and the home reaches it over the end-to-end relay session with a key of its own; off, tasks run only on the home's own machine",
  },
];
