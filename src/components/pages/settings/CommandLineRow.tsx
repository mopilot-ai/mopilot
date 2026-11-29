// Settings → General → Command line tool: puts the `mopilot` command on the PATH, as editors offer (docs/command-line.md), while cli.enabled is on.
import { useEffect, useState } from 'react';
import { Group, Row } from './Controls';
import { native } from '../../../lib/native';
import { isEnabled } from '../../../lib/flags';
import { toast, toastFailure } from '../../../store/core';
import type { CliStatus } from '../../../lib/native/cli';

/** What the row says about the command where it is now. */
export function cliStatusText(s: CliStatus | null): string {
  if (!s) return 'Loading…';
  if (s.conflict) return `Another program's mopilot is at ${s.path}. Remove it to install MoPilot's.`;
  if (!s.installed)
    return 'Run MoPilot from a terminal or a script: mopilot chat list, mopilot chat send, mopilot open. Needs Node.js 22 or later.';
  const notes = [
    `Installed at ${s.path}.`,
    ...(s.onPath || s.restartTerminal ? [] : [`Add ${s.binDir} to your PATH.`]),
    ...(s.restartTerminal ? ['Open a new terminal to use it.'] : []),
    ...(s.node ? [] : ['Install Node.js 22 or later: the command runs on it.']),
    ...(s.listening ? [] : ['The command line is not listening right now.']),
  ];
  return notes.join(' ');
}

export function CommandLineRow() {
  const [status, setStatus] = useState<CliStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    native.cli
      .status()
      .then((s) => live && setStatus(s))
      .catch(toastFailure("Couldn't read the command line tool"));
    return () => {
      live = false;
    };
  }, []);
  if (!isEnabled('cli.enabled')) return null;
  const act = (installing: boolean) => {
    setBusy(true);
    (installing ? native.cli.install() : native.cli.uninstall())
      .then((s) => {
        setStatus(s);
        toast(installing ? 'Installed the mopilot command' : 'Removed the mopilot command');
      })
      .catch(toastFailure(installing ? "Couldn't install the mopilot command" : "Couldn't remove the mopilot command"))
      .finally(() => setBusy(false));
  };
  return (
    <Group title="Command line tool">
      <Row title="mopilot command" desc={cliStatusText(status)}>
        {status?.installed && (
          <button className="btn-pill soft" disabled={busy} onClick={() => act(false)}>
            Remove
          </button>
        )}
        <button className="btn-pill soft" disabled={busy || !status || status.conflict} onClick={() => act(true)}>
          {status?.installed ? 'Reinstall' : 'Install command line tool'}
        </button>
      </Row>
    </Group>
  );
}
