// A worktree's setup and cleanup scripts as the window runs them with the worktree flow on: asking before an unapproved orca.yaml script, and a setup run's output and failure for the chat to show.
import { create } from 'zustand';
import { resolveEnvironment, type PendingScript, type ResolvedEnvironment } from '../lib/environments';
import { native } from '../lib/native';
import { errorText, noteIgnored } from '../lib/ignored';
import { toast } from './core';

export type ScriptKind = 'setup' | 'cleanup';
export type ScriptChoice = 'never' | 'once' | 'always';

/** A setup script under way, or one that failed, in the worktree it is keyed by. */
export interface SetupRun {
  repo: string;
  /** the folder the new chat was asked to start in, while it is starting */
  origin: string | null;
  output: string;
  /** the exit code once it failed; null while it runs */
  failed: number | null;
}

export interface ScriptAsk extends PendingScript {
  key: string;
  repo: string;
  kind: ScriptKind;
  /** asked from Settings, where there is no worktree to run it in: allow it, or not */
  allowOnly: boolean;
}

export const useWorktreeScripts = create<{ runs: Record<string, SetupRun>; asks: ScriptAsk[] }>(() => ({ runs: {}, asks: [] }));

// eslint-disable-next-line no-control-regex
const ESCAPES = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007|\r(?!\n)/g;
/** The last `count` lines of a script's terminal output, without its control sequences. */
export function lastLines(output: string, count: number) {
  return output.replace(ESCAPES, '').trimEnd().split(/\r?\n/).slice(-count).join('\n');
}

const waiting = new Map<string, { answer: Promise<ScriptChoice>; settle: (choice: ScriptChoice) => void }>();

/**
 * Ask whether to run a script. Chats starting side by side with the same script share one question and its "always" or
 * "never"; "run once" allows the one run it was asked for, so the next is asked about again.
 */
export async function askScript(repo: string, kind: ScriptKind, pending: PendingScript, allowOnly = false): Promise<ScriptChoice> {
  const key = `${repo}\n${kind}\n${pending.hash}\n${allowOnly}`;
  for (let asked = waiting.get(key); asked; asked = waiting.get(key)) {
    const choice = await asked.answer;
    if (choice !== 'once') return choice;
  }
  let settle!: (choice: ScriptChoice) => void;
  const answer = new Promise<ScriptChoice>((resolve) => (settle = resolve));
  waiting.set(key, { answer, settle });
  useWorktreeScripts.setState((s) => ({ asks: [...s.asks, { ...pending, key, repo, kind, allowOnly }] }));
  return answer;
}

export function answerScript(key: string, choice: ScriptChoice) {
  useWorktreeScripts.setState((s) => ({ asks: s.asks.filter((a) => a.key !== key) }));
  const asked = waiting.get(key);
  waiting.delete(key);
  asked?.settle(choice);
}

/** Ask about `pending` and remember "always"; null when it must not run. */
export async function approvedScript(repo: string, kind: ScriptKind, pending: PendingScript, allowOnly = false): Promise<string | null> {
  const choice = await askScript(repo, kind, pending, allowOnly);
  if (choice === 'never') return null;
  if (choice === 'always') {
    // refused when the file changed meanwhile or the approval couldn't be saved: what was shown still runs this once
    const why = await native.env
      .approve(repo, kind, pending.hash)
      .then((ok) => (ok ? null : 'the script changed or couldn’t be saved'), errorText);
    if (why) toast(`Couldn't remember the approval: ${why}`, 'error');
  }
  return pending.script;
}

function setRun(dir: string, run: SetupRun | null) {
  useWorktreeScripts.setState((s) => {
    const runs = { ...s.runs };
    if (run) runs[dir] = run;
    else delete runs[dir];
    return { runs };
  });
}

let listening = false;
function hearOutput() {
  if (listening) return;
  listening = true;
  native.env.onScriptOutput(({ cwd, output }) => {
    const run = useWorktreeScripts.getState().runs[cwd];
    if (run && run.failed === null) setRun(cwd, { ...run, output });
  });
}

export interface ScriptRun {
  ran: boolean;
  /** the person was asked first, which can take any length of time */
  asked: boolean;
  /** the exit code a script that ran failed with */
  failed: number | null;
  /** the project's config, which may hold the script, couldn't be read */
  unread: boolean;
  /** `still` said no, so nothing ran */
  stopped: boolean;
}
const NOTHING: ScriptRun = { ran: false, asked: false, failed: null, unread: false, stopped: false };

/**
 * Run the project's setup or cleanup script in the worktree `dir`, asking first about one not yet approved. A setup run
 * shows while it works and stays as a failure to retry; a cleanup failure is a toast, as its chat is going away. Never
 * rejects: the worktree goes on without a script that couldn't run. `caller` is one that shows failures itself, and says
 * after any question (`still`) whether to go on.
 */
export async function runWorktreeScript(
  kind: ScriptKind,
  repo: string,
  dir: string,
  origin: string | null = null,
  caller: { still: () => Promise<boolean> } | null = null,
): Promise<ScriptRun> {
  let env: ResolvedEnvironment;
  try {
    env = await resolveEnvironment(repo);
  } catch (e) {
    if (!caller) toast(`Couldn't read the ${kind} script: ${errorText(e)}`, 'error');
    return { ...NOTHING, unread: true };
  }
  if (env.notice) toast(env.notice, 'error');
  const pending = env.pending?.[kind];
  const asked = !!pending;
  // config that was there but unreadable may be where the script is
  if (caller && env.notice && !env[kind] && !pending) return { ...NOTHING, unread: true };
  const script = pending ? await approvedScript(repo, kind, pending) : env[kind];
  if (caller && !(await caller.still())) return { ...NOTHING, asked, stopped: true };
  if (!script) return { ...NOTHING, asked };
  const setup = kind === 'setup';
  if (setup) {
    hearOutput();
    setRun(dir, { repo, origin, output: '', failed: null });
    // the worktree no longer goes without its setup script
    native.env.clearSkippedSetup(dir).catch((e) => noteIgnored('forget a skipped setup script', e));
  }
  const r = await native.env.runScript(dir, script).catch((e) => ({ exitCode: 127, output: errorText(e) }));
  if (r.exitCode === 0) {
    if (setup) setRun(dir, null);
  } else if (setup) setRun(dir, { repo, origin: null, output: r.output, failed: r.exitCode });
  else if (!caller) toast(`Cleanup script failed (exit ${r.exitCode}): ${lastLines(r.output, 1)}`, 'error');
  return { ...NOTHING, ran: true, asked, failed: r.exitCode === 0 ? null : r.exitCode };
}

export const dismissSetup = (dir: string) => setRun(dir, null);

/** Run a failed setup again, from the project's config as it is now. */
export async function retrySetup(dir: string) {
  const run = useWorktreeScripts.getState().runs[dir];
  if (!run || run.failed === null) return;
  setRun(dir, { ...run, failed: null, output: '' });
  await runWorktreeScript('setup', run.repo, dir);
  // declined, gone or unreadable now: nothing ran, so the failure it replaces stays
  const now = useWorktreeScripts.getState().runs[dir];
  if (now && now.failed === null && now.output === '') setRun(dir, run);
}

/** The setup script running for a chat that is starting in `cwd`. */
export function useRunningSetup(cwd: string | undefined) {
  return useWorktreeScripts((s) => (cwd ? Object.values(s.runs).find((r) => r.origin === cwd && r.failed === null) : undefined));
}
