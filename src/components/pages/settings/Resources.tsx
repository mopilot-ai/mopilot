// Settings > Resources: memory and CPU per chat's agent, terminal and browser tab on this Mac, End on each, and the app's leftovers.
import { useEffect, useState } from 'react';
import { native } from '../../../lib/native';
import { visiblePoll } from '../../../lib/visiblePoll';
import { resourceRows, totalBytes, usageText, type ResourceRow } from '../../../lib/resources';
import { formatBytes } from '../../../lib/browserDownloads';
import { basename } from '../../../lib/paths';
import type { ResourceSample } from '../../../lib/native/resources';
import { get, threadTitle, toast, toastFailure, useStore } from '../../../store/core';
import { isMomoChat } from '../../../lib/momoChats';
import { navigate } from '../../../store/panes';
import { closeByHand } from '../../../store/paneTabPins';
import { interrupt } from '../../../store/stop';
import { browserDuplication } from '../../../store/browserDuplicate';
import { openChatFolders } from '../../../store/openChatFolders';
import { worktreeRootOf } from '../../../store/prefFolders';
import { noteIgnored } from '../../../lib/ignored';
import { harnessLabel } from './EstimatedCost';
import { ConsequenceConfirm } from './ConsequenceConfirm';
import { Group, Row } from './Controls';

/** How often the page reads while it is on screen. */
export const SAMPLE_MS = 3000;

const readSample = (into: (sample: ResourceSample) => void) =>
  native.resources
    .sample()
    .then(into)
    .catch((error) => noteIgnored('read what is using this computer', error));

const chatName = (chatId: string) => (isMomoChat(get().momoChats, chatId) ? 'MoMo' : threadTitle(get().threads[chatId]));

/** What a row is called and what kind of thing it is. */
function words(row: ResourceRow): { title: string; kind: string } {
  if (row.kind === 'terminal') {
    const { cwd, running, command } = row.terminal;
    return { title: `Terminal · ${basename(cwd)}`, kind: running ? `Running ${command}` : 'Shell' };
  }
  if (row.kind === 'tab') return { title: row.tab.title, kind: 'Browser tab' };
  const { chats, harness } = row.agent;
  const label = harnessLabel(harness);
  return { title: chats.length ? [...new Set(chats.map(chatName))].join(', ') : `${label} chats`, kind: label };
}

/**
 * End a row now. A turn the person was told of stops first, so the chat shows it ended. Main reads again: when End would
 * cut off more than the row showed, it ends nothing, and the row as it is now comes back to be asked about.
 */
async function end(row: ResourceRow): Promise<ResourceRow | null> {
  if (row.kind === 'agent') {
    if (row.agent.turn) await Promise.all(row.agent.chats.map((chatId) => interrupt(chatId)));
    const now = await native.resources.endAgent(row.agent.id, row.agent);
    return typeof now === 'object' ? { ...row, agent: { ...row.agent, ...now } } : null;
  }
  if (row.kind === 'terminal') {
    const now = await native.resources.endTerminal(row.terminal.key, row.terminal.running);
    return typeof now === 'object' ? { ...row, terminal: { ...row.terminal, ...now } } : null;
  }
  const pane = browserDuplication.paneOf(row.tab.pageId);
  if (pane) closeByHand(pane);
  return null;
}

/** The question End asks first, for what would be cut off; null ends at once. */
function question(row: ResourceRow): { title: string; lines: string[] } | null {
  if (row.kind === 'agent') {
    const { turn, background, temporary, forgets, voice, remote } = row.agent;
    const lines = [
      turn && 'A turn is running. It stops now.',
      voice && 'A voice conversation is on. It ends now.',
      background && 'Its background commands, scheduled work and browser control stop now.',
      temporary && 'A side or temporary chat on it loses its conversation.',
      forgets && 'This agent can’t reopen chats. It forgets what was said.',
      remote === 'off' && 'Remote Control turns off until you turn it on again.',
      remote === 'until-message' && 'Remote Control disconnects until your next message.',
    ].filter((line) => typeof line === 'string');
    if (lines.length) return { title: 'End this agent?', lines: [...lines, 'Saved chats stay; your next message starts it again.'] };
  }
  if (row.kind === 'terminal' && row.terminal.running)
    return { title: 'End this terminal?', lines: ['A command is running. It stops now and unsaved work is lost.'] };
  return null;
}

function Running() {
  const [sample, setSample] = useState<ResourceSample | null>(null);
  const [asking, setAsking] = useState<ResourceRow | null>(null);
  // chat titles come from the store: a rename shows at once
  useStore((s) => s.threads);
  useEffect(() => {
    void readSample(setSample);
    return visiblePoll('resources', SAMPLE_MS, () => void readSample(setSample));
  }, []);
  const rows = sample ? resourceRows(sample) : [];
  const run = (row: ResourceRow) => {
    setAsking(null);
    void end(row).then((again) => {
      if (again) setAsking(again);
      return readSample(setSample);
    }, toastFailure("Couldn't end it"));
  };
  const ask = asking && question(asking);
  return (
    <Group title={rows.length ? `Running · ${formatBytes(totalBytes(rows))}` : 'Running'}>
      {!rows.length && <div className="empty-state">{sample ? 'Nothing is running.' : 'Reading…'}</div>}
      {rows.map((row) => {
        const { title, kind } = words(row);
        return (
          <Row key={row.key} title={title} desc={`${kind} · ${usageText(row.usage)}`}>
            {(row.kind !== 'tab' || browserDuplication.paneOf(row.tab.pageId)) && (
              <button className="btn-pill" aria-label={`End ${title}`} onClick={() => (question(row) ? setAsking(row) : run(row))}>
                End
              </button>
            )}
          </Row>
        );
      })}
      {asking && ask && <ConsequenceConfirm {...ask} action="End" onConfirm={() => run(asking)} onCancel={() => setAsking(null)} />}
    </Group>
  );
}

interface Sizes {
  worktrees: number | null;
  terminalLines: number;
  downloads: number;
  logs: number;
}

/** Sizes are read once a visit, in the background. */
function Leftovers() {
  const prefs = useStore((s) => s.prefs);
  const home = useStore((s) => s.home);
  const root = worktreeRootOf(prefs, home);
  const [sizes, setSizes] = useState<Sizes | null>(null);
  useEffect(() => {
    let alive = true;
    // worktrees nobody uses: what the cleanup in Settings > Git would let go
    const unused = openChatFolders()
      .then((chats) => native.git.worktreeCleanupList(root, chats))
      .then(
        (rows) => rows.filter((r) => !r.blocker).reduce((sum, r) => sum + r.bytes, 0),
        (error) => {
          noteIgnored('measure the unused worktrees', error);
          return null;
        },
      );
    Promise.all([native.resources.leftovers(), native.terminals.stoppedBytes(), unused]).then(
      ([read, terminalLines, worktrees]) => alive && setSizes({ ...read, terminalLines, worktrees }),
      (error) => noteIgnored("measure the app's leftovers", error),
    );
    return () => {
      alive = false;
    };
  }, [root]);
  // the download folder is there only while an update downloads or waits
  const reveal = (kind: 'downloads' | 'logs') => () =>
    void native.resources
      .reveal(kind)
      .then((shown) => shown || toast('There’s nothing there to show.'), toastFailure("Couldn't open the folder"));
  const items = [
    { id: 'worktrees' as const, title: 'Unused worktrees', action: 'Review', run: () => navigate({ name: 'settings', section: 'git' }) },
    {
      id: 'terminalLines' as const,
      title: 'Saved terminal lines',
      action: 'Clear',
      run: () =>
        void native.terminals
          .clearStopped()
          .then(() => setSizes((s) => s && { ...s, terminalLines: 0 }), toastFailure("Couldn't clear the saved lines")),
    },
    { id: 'downloads' as const, title: 'Old downloads', action: 'Show', run: reveal('downloads') },
    { id: 'logs' as const, title: 'Logs', action: 'Show', run: reveal('logs') },
  ];
  return (
    <Group title="Leftovers">
      {items.map((item) => {
        const size = sizes?.[item.id];
        return (
          <Row key={item.id} title={item.title} desc={!sizes ? 'Measuring…' : size == null ? 'Couldn’t measure' : formatBytes(size)}>
            <button className="btn-pill" aria-label={`${item.action} ${item.title.toLowerCase()}`} onClick={item.run}>
              {item.action}
            </button>
          </Row>
        );
      })}
    </Group>
  );
}

export function Resources() {
  return (
    <>
      <Running />
      <Leftovers />
    </>
  );
}
