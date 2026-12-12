// Remote Run Host and machine flags (host.*, hosts.*): append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['host', 'hosts'];

export const DEFS = [
  {
    key: 'host.unattended',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'Remote Run, a machine chat asks a person when the Host says so (X1): the attention word on the chat row and strip, a card\'s clock and who answered, "Sent from" under a message, the run-on menu in groups. On since the Host matrix passed on Claude Code, Codex and the fake ACP agent with no failure (2026-11-15)',
  },
  {
    key: 'host.machinePage',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'Remote Run, the machine page (X2): Settings › Machines opens one page per machine for its status, devices, rules, spending, activity and managed policy; on since its controls were pressed against a real Host over real ssh and the owner agreed after seeing it in both themes (2026-11-16); off, a machine row opens no page',
  },
  {
    key: 'host.local',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'A background Host on this Mac (Remote Run H1): "This Mac · keeps running" is offered as a second place to run, and the quit sheet counts its chats (H2). On since scenario S11 passed with a real app process on a runner; nothing is installed until a chat is started there. While off, nothing of it is installed or shown',
  },
  {
    key: 'hosts.nativeSessions',
    default: false,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "Remote Run, native sessions (#5576, Phase 4): a machine's list also shows the Claude Code and Codex sessions a person started on it outside MoPilot, read-only, to the person's own Macs only; the Host finds them only when it runs with MOPILOT_HOST_NATIVE_SESSIONS=1. On, the Mac's By machine sidebar lists a machine's native sessions among its chats (asked of its Host only while that group is expanded in a visible window) and opens one read-only; the app does not set that variable on a Host yet (a later slice). Off, nothing is asked or drawn; it stays off until the slices are reviewed and run against real harnesses in a VM",
  },
  {
    key: 'host.autoUpdate',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "An older Host reached over SSH receives this app's build when automatic updates are enabled (Remote Run, #2709). The app tries at most three times per build and the Host restarts when idle. The machine's manual Update remains available when the switch is off.",
  },
  {
    key: 'host.phoneDirect',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      "A phone's own enrollment with a Host, introduced by this Mac (Remote Run P2, #2709): machines.enroll, machines.forget and the Mac's switch; on since the real-iPhone S3 run passed (2026-11-16); off, a phone reaches a machine only through this Mac",
  },
  {
    key: 'host.phoneChat',
    default: true,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'A phone follows, sends to, stops and starts a chat on a Host directly, with the Mac asleep (Remote Run X4, #2709); on since the real-iPhone checks with the Mac asleep passed (2026-11-16); off, a machine chat is read through the Mac only',
  },
  {
    key: 'host.phoneUpdate',
    default: false,
    owner: 'host',
    remove: '2027-05-31',
    mode: 'toggle',
    description:
      "\"Update computer\" on a paired phone's machine page (#6151) for a machine whose Host is behind this Mac's app: the Mac tells the phone how the update stands and carries out the press as the row's Update. Off, the phone is told nothing and offers nothing",
  },
  {
    key: 'host.relayUpdate',
    default: false,
    owner: 'host',
    remove: '2027-05-31',
    mode: 'toggle',
    description:
      "Updating a machine with no ssh (added by command) from its row, over its paired relay session (#6151): the app sends MoPilot's published Host release of its version with its release signature and the app's own manifest for that Host, and the Host takes it only when both verify; it does nothing until MoPilot's release public key is in shared/host/releaseKeys.mjs; the new Add by command line also turns the Host's own switch on (`mopilot-host relay-update on`). Off, such a machine's Update says to run the command there",
  },
  {
    key: 'host.codePair',
    default: false,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'Pairing a Mac by an 8-character code (R2b, #5576): the controlling Mac claims the offer, runs the PAKE over the relay and adds the machine (machines.addByCode); off, the app does not offer it and the IPC refuses.',
  },
  kill(
    'host.enabled',
    'Host (#2709): a kill switch only; Host exists for every signed-in account while it is on (electron/host/access.cjs)',
  ),
  {
    key: 'host.cloud',
    default: false,
    owner: 'host',
    remove: '2027-03-31',
    mode: 'toggle',
    description:
      'Cloud machines (Remote Run track C): New cloud machine, the Cloud group and the machine page section; off, none of it is shown and no provider is called',
  },
];
