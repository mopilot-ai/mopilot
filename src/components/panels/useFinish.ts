// The finish button's state and steps for one repository in the Changes pane: which action the branch's standing offers, the steps of each with visible progress, the message written when none was typed, and what a failed hook or a rejected push leaves to do. One run at a time.
import { useEffect, useRef, useState } from 'react';
import {
  branchFromSubject,
  diffMaterial,
  fallbackSubject,
  fixConflictsMessage,
  fixHookMessage,
  hookOutput,
  pickAction,
} from '../../../shared/finishFlow.mjs';
import type { FinishRepoState } from '../../../shared/finishFlow.mjs';
import type { FinishStepResult } from '../../lib/native/prMonitor';
import { conflictsSentence } from '../../../shared/gitUnmerged.mjs';
import { noteIgnored } from '../../lib/ignored';
import { commitFailure } from '../../lib/commitFiles';
import { newBranchChoice, rememberNewBranch } from '../../lib/newBranchChoice';
import { visiblePoll } from '../../lib/visiblePoll';
import { toast } from '../../store/core';
import type { DiffFile } from '../diff/DiffView';
import type { PrMonitorApi } from '../thread/usePrMonitor';
import { clearRun, endRun, failureText, goesOn, markStep, runShown, startRun, useFinishRun } from './finishRuns';
import type { FinishEnd, FinishFailure, FinishStep } from './finishRuns';
import { usePaneClosed } from '../../lib/paneClosed';

const hookFailure = (step: 'commit' | 'push', output: string): FinishFailure => ({
  kind: 'fix',
  title: step === 'push' ? 'A git hook stopped the push' : 'A git hook stopped the commit',
  output,
  message: fixHookMessage(output, step),
});
const conflictFailure = (upstream: string, files: string[]): FinishFailure => ({
  kind: 'fix',
  title:
    files.length === 1 ? 'Can’t pull: 1 file conflicts. Nothing changed.' : `Can’t pull: ${files.length} files conflict. Nothing changed.`,
  output: files.join('\n'),
  message: fixConflictsMessage(upstream, files),
});
type CommitResult = { ok: boolean; stdout: string; stderr: string; refused?: true } | null;

export type FinishInput = {
  chatId: string;
  cwd: string;
  api: PrMonitorApi;
  /** the chat's open pull request and the branch it is from, or null */
  pr: { url: string; head: string } | null;
  message: string;
  setMessage: (message: string) => void;
  picked: DiffFile[];
  conflicts: number;
  /** a read key: the listed files and their ticks, so the standing is read again when they change */
  version: string;
  /** commits `message`, with a refusal or a throw answered as null (already told to the user) */
  commit: (message: string) => Promise<CommitResult>;
  /** the listed changes are read again */
  done: () => void;
};

export function useFinish(i: FinishInput) {
  const [repo, setRepo] = useState<FinishRepoState | null>(null);
  const [reread, setReread] = useState(0);
  const { busy, steps, failure } = useFinishRun(i.cwd);
  const [, redraw] = useState(0);
  const [creating, setCreating] = useState(false);
  const read = useRef(0);
  const closed = usePaneClosed();
  useEffect(() => {
    if (closed) return;
    const seq = ++read.current;
    // the standing is read again when the changes or a run's end say so
    void [i.version, reread, busy];
    let mounted = true;
    // a standing that cannot be read leaves the button a plain Commit
    Promise.resolve()
      .then(() => i.api.finishState(i.chatId, i.cwd))
      .then(
        (value) => mounted && read.current === seq && setRepo(value),
        (error) => {
          noteIgnored('read where the branch stands for the finish button', error);
          if (mounted && read.current === seq) setRepo(null);
        },
      );
    return () => {
      mounted = false;
    };
  }, [i.api, i.chatId, i.cwd, i.version, reread, busy, closed]);
  // a push or a pull made elsewhere shows once the window is back
  useEffect(() => (closed ? undefined : visiblePoll('finish-standing', Infinity, () => setReread((n) => n + 1))), [closed]);
  const count = new Set(i.picked.map((f) => f.path)).size;
  // files in conflict are changes too: neither a push nor a pull is the next step while they wait
  const changed = count || i.conflicts;
  // only this branch's own pull request is its View PR
  const prUrl = repo && i.pr?.head === repo.branch ? i.pr.url : null;
  const choice = repo ? pickAction(repo, changed, prUrl) : { primary: changed ? 'commit' : null, menu: [] as string[] };
  const onDefault = !!repo && repo.defaultBranch === repo.branch;
  // the user's last tick for this folder; before that, a folder with a remote gets a branch to review and one without commits in place
  const newBranch = newBranchChoice(i.cwd) ?? !!repo?.hasRemote;
  const setNewBranch = (on: boolean) => {
    rememberNewBranch(i.cwd, on);
    redraw((n) => n + 1);
  };
  // changes on the default branch always make Commit the next step (shared/finishFlow.mjs pickAction)
  const offersBranch = onDefault && count > 0;

  // a message the person begins while one is being written (here or in another pane on this folder) is theirs: nothing is committed until their next click
  const writing = steps.some((s) => s.id === 'write' && s.state === 'run');
  useEffect(() => {
    if (writing && i.message.trim()) clearRun(i.cwd);
  }, [writing, i.message, i.cwd]);

  /** Where the folder stands now, or false when it left `expected`, the branch the button was offered on (switched in a terminal, say): the person is told. */
  const standing = async (expected: string | undefined): Promise<FinishRepoState | null | false> => {
    try {
      const now = await i.api.finishState(i.chatId, i.cwd);
      if (!expected || now?.branch === expected) return now;
      setRepo(now);
      toast(now ? `This folder is on ${now.branch} now. Check, then try again.` : 'This folder is not on a branch now.', 'error');
    } catch (error) {
      noteIgnored('read the branch before a finish step', error);
      // a folder whose standing was never read has a plain Commit, and keeps it
      if (!expected) return null;
      toast('Couldn’t read the branch. Try again.', 'error');
    }
    return false;
  };

  /** The run `id`'s steps, one after another whatever the person looks at meanwhile. */
  const go = async (id: number, action: string): Promise<FinishEnd> => {
    const at = await standing(repo?.branch);
    if (at === false) return 'stopped';
    const mark = (step: FinishStep['id'], state: FinishStep['state']) => markStep(i.cwd, id, step, state);
    const step = async (name: 'branch' | 'push' | 'pull', arg?: string): Promise<FinishStepResult> => {
      mark(name, 'run');
      let result: FinishStepResult;
      try {
        result = await i.api.finishStep(i.chatId, i.cwd, name, arg);
      } catch (error) {
        noteIgnored(`run the ${name} step`, error);
        result = { ok: false, text: `Couldn’t ${name === 'branch' ? 'create the branch' : name}.` };
      }
      mark(name, result.ok ? 'done' : 'fail');
      return result;
    };
    const failed = (r: FinishStepResult & { ok: false }): FinishFailure => {
      if (r.hook) return hookFailure('push', r.hook);
      if (r.conflicts?.length) return conflictFailure(at?.upstream ?? 'The remote branch', r.conflicts);
      return r.rejected ? { kind: 'rejected' } : { kind: 'error', text: r.text };
    };
    if (action === 'push' || action === 'pull') {
      const result = await step(action, at?.branch);
      if (!result.ok) return failed(result);
      toast(action === 'push' ? 'Pushed' : 'Pulled', 'success');
      return 'done';
    }
    let message = i.message.trim();
    if (!message) {
      mark('write', 'run');
      let text: string | null = null;
      try {
        text = await i.api.finishWrite(i.chatId, i.cwd, 'commit', diffMaterial(i.picked).text);
      } catch (error) {
        noteIgnored('write the commit message', error);
      }
      if (!goesOn(i.cwd, id)) return 'stopped';
      // nothing written in time: what the files are, as a plain subject
      message = text ?? fallbackSubject(i.picked);
      mark('write', 'done');
      i.setMessage(message);
      // writing took a while: the branch may be another by now
      if ((await standing(at?.branch)) === false) return 'stopped';
    }
    let branch = at?.branch;
    // from the standing just read: a click made before the pane had read it gets its branch too
    if (at && at.branch === at.defaultBranch && (newBranchChoice(i.cwd) ?? at.hasRemote)) {
      const made = await step('branch', branchFromSubject(message.split('\n')[0]));
      if (!made.ok) return failed(made);
      branch = made.branch;
    }
    mark('commit', 'run');
    const result = await i.commit(message);
    mark('commit', result?.ok ? 'done' : 'fail');
    if (!result) return 'stopped';
    if (!result.ok) {
      const output = hookOutput(result);
      if (output) return hookFailure('commit', output);
      toast(commitFailure(result), 'error');
      return 'stopped';
    }
    if (action === 'commit') return 'done';
    const pushed = await step('push', branch);
    if (!pushed.ok) return failed(pushed);
    toast('Pushed', 'success');
    return 'done';
  };
  const run = async (action: string) => {
    if (action === 'createPr') return setCreating(true);
    if (action === 'commit' || action === 'commitPush') {
      if (i.conflicts > 0) return void toast(`${conflictsSentence(i.conflicts)}.`, 'error');
      if (!count) return;
    }
    const id = startRun(i.cwd);
    if (id === null) return;
    const end = await go(id, action);
    // the card says it where the folder is shown; elsewhere it is said in passing, and the card waits for the way back
    if (typeof end === 'object' && !runShown(i.cwd)) toast(failureText(end), 'error');
    endRun(i.cwd, id, end);
    i.done();
  };
  const fixInChat = async (message: string) => {
    // it goes to this chat as the user's own message; the card stays if it was not sent
    // the store's send path is loaded when asked, so the pane's commit box does not load it
    const { sendMessage } = await import('../../store/send');
    if ((await sendMessage(i.chatId, message, [], { human: true })) !== false) clearRun(i.cwd);
  };
  return {
    repo,
    prUrl,
    choice,
    count,
    busy,
    steps,
    failure,
    newBranch: offersBranch ? newBranch : null,
    setNewBranch,
    creating,
    setCreating,
    run,
    fixInChat,
    dismiss: () => clearRun(i.cwd),
    branch: repo?.branch ?? '',
  };
}
