// Estimated cost's "By chat" and "By project" tables for 7 and 30 days: the chats and projects that used the most, from the ledger's raw lines, read when the page asks. A chat opens from its row.
import { useRef, useState } from 'react';
import { native } from '../../../lib/native';
import type { LedgerChats } from '../../../lib/native/ledger';
import { useEffectOn } from '../../../lib/effects';
import { userError } from '../../../../shared/userError.mjs';
import { get, threadTitle, useStore } from '../../../store/core';
import { projectForThread } from '../../../store/projects';
import { navigate } from '../../../store/panes';
import { chatRoute } from '../../../lib/botChatRoute';
import { isOwnChat } from '../../../lib/botChats';
import { codexWorktreeRepo, foldClaudeWorktree, samePath } from '../../../lib/paths';
import { basename } from '../../../../shared/paths.mjs';
import { formatTokens } from '../../../lib/format';
import { rangeDays, usageCostText, type CostRange } from '../../../lib/costView';
import { ownPrices, withOwnPrices } from '../../../lib/modelPrices';
import { folderOfChat, sumBy, type UsageSum } from '../../../lib/chatCosts';
import { projectlessFolderOf, type Thread } from '../../../store/types';

const TOP = 8;
type Read = { at: number; range: CostRange; answer?: LedgerChats; failed?: string };

export function ChatCosts({ range, at, label }: { range: CostRange; at: number; label: (harness: string) => string }) {
  const [read, setRead] = useState<Read | null>(null);
  const asked = useRef(0);
  const threads = useStore((s) => s.threads);
  // a chat that left the window's list after the read (archived, deleted) is described by asking again
  const gone = read?.answer?.rows.filter((r) => !threads[r.chat] && !read.answer!.chats[r.chat]).map((r) => r.chat) ?? [];
  // the chats last found gone: it stays once they are described, so one that left costs one read
  const [left, setLeft] = useState('');
  if (gone.length && gone.join() !== left) setLeft(gone.join());
  useEffectOn([range, at, left], () => {
    // only the newest read lands
    const n = ++asked.current;
    native.ledger.chats(rangeDays(range, at), Object.keys(get().threads)).then(
      (answer) => n === asked.current && setRead({ range, at, answer }),
      (e: unknown) => n === asked.current && setRead({ range, at, failed: userError(e) }),
    );
  });
  const worktreeOf = useStore((s) => s.worktreeOf);
  const projects = useStore((s) => s.savedProjects);
  const momoChats = useStore((s) => s.momoChats);
  const botChats = useStore((s) => s.botChats);
  const prices = useStore((s) => s.prefs.modelPrices);
  if (read?.range !== range) return null;
  if (read.failed) return <p role="alert">Couldn't read usage by chat: {read.failed}</p>;
  const info = read.answer?.chats ?? {};
  const rows = withOwnPrices(read.answer?.rows ?? [], ownPrices(prices)).filter((r) => !isOwnChat(momoChats, botChats, r.chat));
  if (!rows.length) return null;

  const nameOf = (id: string) => {
    if (info[id]?.deleted) return null;
    return threadTitle(threads[id] ?? ({ id, name: info[id]?.title ?? null, preview: info[id]?.preview ?? '' } as Thread));
  };
  const projectOf = (id: string) => {
    const t = threads[id];
    const folder = folderOfChat(worktreeOf[id], t?.cwd, info[id]);
    const saved = projectForThread({ id, projectId: t?.projectId ?? info[id]?.projectId ?? null, cwd: folder }, projects);
    if (saved) return saved.name;
    const { home, prefs } = get();
    if (!folder || samePath(folder, home) || folder.startsWith(projectlessFolderOf(prefs, home))) return 'No project';
    return codexWorktreeRepo(folder) ?? basename(foldClaudeWorktree(folder));
  };
  return (
    <>
      <UsageTable title="By chat" column="Chat" sums={sumBy(rows, (id) => id)} label={label}>
        {(key) => {
          const name = nameOf(key);
          return name === null ? (
            'Deleted chat'
          ) : (
            <button className="link-muted estimated-cost-chat" onClick={() => navigate(chatRoute(key))}>
              {name}
            </button>
          );
        }}
      </UsageTable>
      <UsageTable title="By project" column="Project" sums={sumBy(rows, projectOf)} label={label}>
        {(key) => key}
      </UsageTable>
      <p className="estimated-cost-note">Sessions run outside MoPilot are not in these two tables.</p>
    </>
  );
}

function UsageTable(p: {
  title: string;
  column: string;
  sums: UsageSum[];
  label: (harness: string) => string;
  children: (key: string) => React.ReactNode;
}) {
  return (
    <table className="compat-table estimated-cost-table">
      <caption>{p.title}</caption>
      <thead>
        <tr>
          <th>{p.column}</th>
          <th>Agent</th>
          <th>Tokens</th>
          <th>Estimated cost</th>
        </tr>
      </thead>
      <tbody>
        {p.sums.slice(0, TOP).map((t) => (
          <tr key={t.key} data-testid="estimated-cost-used">
            <td>{p.children(t.key)}</td>
            <td>{t.harnesses.map(p.label).join(', ')}</td>
            <td>{formatTokens(t.tokens)}</td>
            <td>{usageCostText(t)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
