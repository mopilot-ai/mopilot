// "Run setup script from <repo>?": asked before an orca.yaml script runs for the first time, or after it changed.
import { useId } from 'react';
import { imeComposing } from '../../lib/focus';
import { basename } from '../../lib/paths';
import { answerScript, useWorktreeScripts, type ScriptAsk, type ScriptChoice } from '../../store/worktreeScripts';

export function ScriptApprovalDialog() {
  const ask = useWorktreeScripts((s) => s.asks[0]);
  // each question gets buttons and focus of its own
  return ask ? <Question key={ask.key} ask={ask} /> : null;
}

/** Lines a script's box shows before it scrolls. */
const LINES_SHOWN = 8;

function Question({ ask }: { ask: ScriptAsk }) {
  const label = useId();
  const detail = useId();
  const answer = (choice: ScriptChoice) => answerScript(ask.key, choice);
  // the second click of a double-click lands on whatever question came next, which nobody has read
  const run = (choice: ScriptChoice) => (e: { detail: number }) => {
    if (e.detail < 2) answer(choice);
  };
  const name = basename(ask.repo);
  // runs of blank lines would push the rest out of sight
  const shown = ask.script.replace(/\n(?:[^\S\n]*\n){2,}/g, '\n\n');
  const lines = shown.split('\n').length;
  return (
    <div className="sketch-backdrop" onKeyDown={(e) => e.key === 'Escape' && !imeComposing(e) && answer('never')}>
      <div className="dialog acct-dialog script-dialog" role="alertdialog" aria-labelledby={label} aria-describedby={detail}>
        <div className="dialog-head">
          <span id={label}>
            {ask.changed
              ? `${name}'s ${ask.kind} script changed. ${ask.allowOnly ? 'Allow' : 'Run'} the new version?`
              : `${ask.allowOnly ? 'Allow' : 'Run'} ${ask.kind} script from ${name}?`}
          </span>
        </div>
        <div id={detail} className="acct-dialog-hint">
          <p>
            This repository's orca.yaml runs on this computer when a worktree is {ask.kind === 'setup' ? 'created' : 'removed'}. Only run it
            if you trust {name}.
          </p>
          <pre className="setup-output">{shown}</pre>
          {lines > LINES_SHOWN && <p>{lines} lines. Scroll to read them all.</p>}
        </div>
        <div className="acct-dialog-actions">
          <button className="btn sm" autoFocus onClick={() => answer('never')}>
            {ask.allowOnly ? 'Cancel' : "Don't run"}
          </button>
          <span style={{ flex: 1 }} />
          {!ask.allowOnly && (
            <button className="btn sm" onClick={run('once')}>
              Run once
            </button>
          )}
          <button className="btn primary sm" onClick={run('always')}>
            {ask.allowOnly ? 'Always allow' : 'Always run this script'}
          </button>
        </div>
      </div>
    </div>
  );
}
