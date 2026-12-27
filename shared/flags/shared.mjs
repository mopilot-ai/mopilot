// Other cross-surface flags (shared.*): code host, fallback, compat, worktrees, dictation, design, perf, prewarm: append new definitions here (docs/shared-files.md "Feature flags").
import { kill } from './helpers.mjs';

/** Key prefixes this file owns (tests/flagDomains.invariant.test.ts: every flag sits in the file of its longest prefix). */
export const PREFIXES = ['shared'];

export const DEFS = [
  kill(
    'shared.codeHost.pages',
    'the pull request page and the Issues page read through the code-host providers (docs/code-hosts.md "Pages"); off, Code Review shows its older view and chats offer no "View PR page" and the sidebar no Issues',
  ),
  {
    key: 'shared.fallback.chain',
    default: true,
    owner: 'harness',
    remove: '2027-04-30',
    mode: 'kill',
    description:
      'the fallback order (#6151, Settings → General): a chat whose agent is out of usage, overloaded, signed out, will not start or lost its model goes on along the order the user saved, and goes back once the first choice recovers. Off, only the usage-limit switches run',
  },
  {
    key: 'shared.compat.updateCard',
    default: true,
    owner: 'host',
    remove: '2027-06-30',
    mode: 'kill',
    description:
      'the compatibility card (#6151, docs/compatibility.md): a machine chat says which side must update when this Mac or the machine’s Host is below a floor the other asks for. Off, only the machine row’s own update lines show',
  },
  {
    key: 'shared.worktrees.flow',
    default: true,
    owner: 'workspaces',
    remove: '2027-03-31',
    mode: 'kill',
    description:
      "the worktree flow ported from Orca (#6219): the worktree's variables in each harness's own commands, orca.yaml scripts with approval, sparse checkout, cleanup, sidebar filters and worktree jump",
  },
  kill('shared.visionFallback', 'a vision model reads the screen for a model that takes text only'),
  kill('shared.dictation.enabled', "dictation on every surface and engine; shared.dictation.local turns off only this Mac's recognizer"),
  kill('shared.dictation.local', "this Mac's own speech recognizer for dictation"),
  kill(
    'shared.dictation.chatgptStream',
    "the ChatGPT login's streaming dictation (live words); off leaves it transcribing whole recordings",
  ),
  kill(
    'shared.design.enabled',
    'design systems kept as files in the project, and the design_* tools every harness gets for them (electron/design)',
  ),
  kill(
    'shared.perf.probe',
    'the streaming performance probes (electron/perf/probe.cjs, src/session/perf.ts; docs/performance/measurement.md): off unless turned on, in an unpackaged build with MOPILOT_FLAGS=shared.perf.probe=1 (the benchmark, development)',
    { default: false },
  ),
  kill(
    'shared.prewarm',
    "a new chat's harness process (and its session where that writes nothing visible) starts while its composer is open",
  ),
];
