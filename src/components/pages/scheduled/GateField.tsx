// The Scheduled dialog's "Only run if" rows: the shell command that decides before each scheduled run with Test beside it, one line saying what it does, whether its output joins the prompt, and the Test result (one line, then the output).
import { useRef, useState } from 'react';
import { native } from '../../../lib/native';
import { userError } from '../../../lib/ignored';
import { gateProblem } from '../../../../shared/scheduleGate.mjs';
import { Toggle } from './controls';

type Tested = { kind: string; exitCode: number | null; output: string; message?: string } | { error: string };

/** What the Test result says in one line. */
function verdict(r: Tested): string {
  if ('error' in r) return r.error;
  if (r.kind === 'timeout') return 'Stopped after 60 seconds';
  if (r.kind === 'error') return `Couldn’t run: ${r.message ?? 'it did not start'}`;
  return r.exitCode === 0 ? 'Exit 0: the task would run' : `Exit ${r.exitCode}: the run would be skipped`;
}

export function GateField({
  command,
  withOutput,
  folder,
  machine = '',
  disabled = null,
  untrusted = false,
  onCommand,
  onWithOutput,
}: {
  command: string;
  withOutput: boolean;
  /** the folder the task runs in (the test runs there), '' for the home folder */
  folder: string;
  /** the machine the task runs on (the test runs there), '' for this Mac */
  machine?: string;
  /** why the command can't be used or tested now (the field is shown and kept, not offered), or null */
  disabled?: string | null;
  /** the saved command was changed outside MoPilot: it runs only after the task is saved here */
  untrusted?: boolean;
  onCommand: (v: string) => void;
  onWithOutput: (v: boolean) => void;
}) {
  const [result, setResult] = useState<Tested | null>(null);
  const [testing, setTesting] = useState(false);
  // a result that arrives after the command changed, or after another test began, is not about what is on screen
  const latest = useRef(0);
  const problem = gateProblem(command);
  const change = (v: string) => {
    latest.current += 1;
    setTesting(false);
    setResult(null);
    onCommand(v);
  };
  const test = async () => {
    const mine = ++latest.current;
    setTesting(true);
    setResult(null);
    const r: Tested = await native.automation
      .testGate(command, folder, machine || undefined)
      .catch((e: unknown) => ({ error: userError(e) }));
    if (mine !== latest.current) return;
    setTesting(false);
    setResult(r);
  };
  const has = !!command.trim();
  const needsFolder = !!machine && !folder;
  const line =
    disabled ??
    problem ??
    (untrusted ? 'Changed outside MoPilot. It runs after you save.' : 'Skips the run, and spends no tokens, when it exits non-zero.');
  return (
    <>
      <div className="sched-field">
        <span>Only run if</span>
        <span className="sched-gate-input">
          <input
            className="text-input slim wide mono"
            aria-label="Only run if"
            placeholder={'test -n "$(git status --porcelain)"'}
            value={command}
            readOnly={disabled !== null}
            onChange={(e) => change(e.target.value)}
          />
          <button
            className="btn-pill sched-gate-test"
            disabled={disabled !== null || !has || testing || !!problem || needsFolder}
            aria-busy={testing}
            title={needsFolder ? 'Pick the task’s folder first' : undefined}
            onClick={test}
          >
            Test
          </button>
        </span>
      </div>
      <div className={`sched-field sched-where-note${problem ? ' warn' : ''}`}>{line}</div>
      {has && (
        <>
          {(testing || result) && (
            // one height from the click on, so nothing moves when the answer comes
            <div className="sched-field sched-gate-result" data-testid="sched-gate-result" role="status">
              <strong>{result ? verdict(result) : 'Testing…'}</strong>
              <pre>{result ? ('output' in result && result.output) || 'No output' : ''}</pre>
            </div>
          )}
          <div className="sched-field">
            <span>Add its output to the prompt</span>
            <Toggle on={withOutput} onChange={onWithOutput} label="Add its output to the prompt" disabled={disabled !== null} />
          </div>
        </>
      )}
    </>
  );
}
