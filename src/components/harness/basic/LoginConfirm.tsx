// A terminal sign-in the agent advertised: the exact command and the variables it sets, started only by Run.
// @plain-copy: user text here names no ACP, CLI, endpoint, Basic or billing type (tests/userCopyJargon.invariant.test.ts)
import type { LoginTerminal } from '../../../session/harness/acp';

/** Characters that would hide or reorder what a command shows: controls and the bidirectional marks. */
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** The command as a shell would take it, nothing in it invisible. */
export const shownCommand = (command: string[]) =>
  command
    .map((a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${a.replaceAll("'", "'\\''")}'`))
    .join(' ')
    .replace(UNSEEN, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

export function LoginConfirm({ asked, run, cancel }: { asked: LoginTerminal; run: () => void; cancel: () => void }) {
  return (
    <div className="basic-login-ask" role="group" aria-label={asked.title}>
      <p className="login-hint">Signing in runs this command:</p>
      <code>{shownCommand(asked.command)}</code>
      {asked.env && (
        <p className="login-hint">
          It also sets{' '}
          {Object.keys(asked.env)
            .map((name) => shownCommand([name]))
            .join(', ')}
          .
        </p>
      )}
      <span className="hs-list">
        <button type="button" className="btn-pill primary" onClick={run}>
          Run
        </button>
        <button type="button" className="btn-pill" onClick={cancel}>
          Cancel
        </button>
      </span>
    </div>
  );
}
