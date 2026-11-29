// The line under a file's code that says what its language server is doing: waiting for the user to start it in this folder, starting, ready, not installed (with the command to install it, which MoPilot never runs), stopped or failed (with Restart), or that its language has none.
import { copyText } from '../../../session/clipboard';
import { trustServer } from './serverTrust';
import type { ServerStatus } from './editor/codeEditor';

/** What the line says, and the title it carries. */
export function serverStatusText(status: ServerStatus): { text: string; title?: string } {
  switch (status.kind) {
    case 'ask':
      return {
        text: `Start the ${status.server} for this folder? It can run this project’s own code.`,
        title:
          'A language server may run this project’s own code (its packages, build scripts or toolchain). Start it only for a folder you trust.',
      };
    case 'none':
      return { text: `No language server for ${status.language}` };
    case 'starting':
      return { text: `Starting ${status.server}…` };
    case 'ready':
      return { text: status.server, title: 'Diagnostics, hover and completion; F12 goes to a definition' };
    case 'shared':
      return { text: `${status.server} works in this file’s other view` };
    case 'missing':
      return { text: `No language server: ${status.server.name} isn’t installed`, title: `To install it: ${status.server.install}` };
    case 'failed':
      return { text: `${status.server} couldn’t start: ${status.message}` };
    case 'stopped':
      return { text: `${status.server} stopped: ${status.message}` };
  }
}

export function FileServerStatus({ status, onRestart }: { status: ServerStatus; onRestart: () => void }) {
  const { text, title } = serverStatusText(status);
  return (
    <div className={`file-server file-server-${status.kind}`} title={title}>
      <span className="file-server-text">{text}</span>
      {status.kind === 'ask' && (
        <button
          type="button"
          className="btn-pill"
          // every editor of the folder waiting on this answer starts (FileCode listens)
          onClick={() => trustServer(status.root, status.serverId)}
        >
          Start
        </button>
      )}
      {status.kind === 'missing' && (
        <button
          type="button"
          className="btn-pill"
          onClick={() => copyText(status.server.install, 'Copied the install command')}
          title={status.server.install}
        >
          Copy install command
        </button>
      )}
      {(status.kind === 'failed' || status.kind === 'stopped' || status.kind === 'missing') && (
        <button type="button" className="btn-pill" onClick={onRestart}>
          {status.kind === 'missing' ? 'Check again' : 'Restart'}
        </button>
      )}
    </div>
  );
}
