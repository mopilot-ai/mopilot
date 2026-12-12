// ACP permission requests and Claude tool/plan approval cards.
import type { PendingRequest } from '../../../store/types';
import { toastFailure } from '../../../store/core';
import { resolveRequest } from '../../../store/notifications';
import { removeQueued } from '../../../store/send';
import { useSession } from '../../../store/session/useSession';
import { isUserQueued } from '../../../lib/queued';
import { prettyCommand } from '../../../lib/format';
import { InlineDiff, fileChangeToDiff, type DiffFile } from '../../diff/DiffView';
import { Globe, SquareTerminal, Pencil, Plug, ListChecks, Palette } from '../../ui/icons';
import { designApproval } from '../../../lib/designToolCall';
import { permissionChoices, toolItem } from '../../../harness/acpTranslate';
import type { AcpToolCall } from '../../../harness/requestParams';
import { relPath } from '../../../lib/paths';
import { Card, NO_SOURCE } from './shared';
/** The folders a permission request asks to reach outside the chat's folder ({ directories, patterns } or { filepath, parentDir }), or none. */
export function outsideFolders(raw: unknown): string[] {
  const r = raw as { directories?: unknown; patterns?: unknown; parentDir?: unknown; filepath?: unknown } | null | undefined;
  if (!r || typeof r !== 'object') return [];
  if (typeof r.parentDir === 'string' && r.parentDir !== '' && typeof r.filepath === 'string') return [r.parentDir];
  if (!Array.isArray(r.directories) || !Array.isArray(r.patterns)) return [];
  return r.directories.filter((d): d is string => typeof d === 'string' && d !== '');
}
/**
 * A basic harness's session/request_permission, with its own options as the buttons. `host`: the chat is Claude Code or Codex on a machine, whose
 * approval says what This Mac's card says for the same tool (audit turn:T10): the Host sends the tool call, the words are the same.
 */
export function AcpPermission({
  req,
  cwd,
  agent,
  host = false,
}: {
  req: PendingRequest<'acp/permission'>;
  cwd: string;
  agent: string;
  host?: boolean;
}) {
  const tc: AcpToolCall = req.params.toolCall ?? {};
  const { primary, more, deny } = permissionChoices(req.params.options);
  const item = toolItem({ ...tc, toolCallId: tc.toolCallId ?? String(req.id) }, cwd);
  const files = item.type === 'fileChange' ? item.changes.map(fileChangeToDiff) : [];
  const command = item.type === 'commandExecution' && tc.kind === 'execute' ? prettyCommand(item.command) : null;
  const web = item.type === 'webSearch';
  const icon = files.length ? (
    <Pencil size={18} strokeWidth={1.6} />
  ) : command ? (
    <SquareTerminal size={18} strokeWidth={1.6} />
  ) : web ? (
    <Globe size={18} strokeWidth={1.6} />
  ) : (
    <Plug size={18} strokeWidth={1.6} />
  );
  const kind = files.length ? 'Edit' : command ? 'Terminal' : web ? 'Network' : 'Tool';
  // a file edit says what it does to which file, by the path in the chat's folder (not the agent's raw tool title)
  const fileSays =
    item.type === 'fileChange' && files.length
      ? `Allow ${agent} to edit ${files.length === 1 ? relPath(files[0].path, cwd) : `${files.length} files`}?`
      : null;
  // the same sentence on every harness: what it runs, between backticks (the full command is below)
  const runSays = command ? `Allow ${agent === NO_SOURCE ? 'the agent' : agent} to run \`${command.split('\n')[0].slice(0, 80)}\`?` : null;
  // a request to reach outside the chat's folder (opencode's external_directory) names the folder, not its raw input
  const reach = outsideFolders(tc.rawInput);
  const reachSays = reach.length ? `Allow ${agent === NO_SOURCE ? 'the agent' : agent} to use files in ${reach[0]}?` : null;
  const generic = fileSays ?? runSays ?? reachSays ?? (tc.title ? `${agent} wants to: ${tc.title}` : `${agent} is asking for permission`);
  const fetched = tc.kind === 'fetch' ? (tc.rawInput as { url?: unknown } | undefined)?.url : null;
  const url = typeof fetched === 'string' ? fetched : null;
  const plan = tc.kind === 'switch_mode';
  // the option that allows this call once, whatever the Host calls it (its words are the Host's; This Mac's card says "Allow once")
  const allowOnceId = req.params.options?.find((o: { kind?: string }) => o.kind === 'allow_once')?.optionId;
  const said = !host
    ? null
    : plan
      ? { kind: 'Plan', message: 'Ready to start on this plan?', icon: <ListChecks size={18} strokeWidth={1.6} /> }
      : files.length
        ? { message: fileSays! }
        : command
          ? { message: `Allow ${agent} to run this command?` }
          : url
            ? { kind: 'Network', message: `Allow ${agent} to fetch ${url}?`, icon: <Globe size={18} strokeWidth={1.6} /> }
            : null;
  return (
    <Card
      req={req}
      icon={said?.icon ?? icon}
      kind={said?.kind ?? kind}
      message={said?.message ?? generic}
      primary={host && !plan && primary.result.optionId === allowOnceId ? { ...primary, label: 'Allow once' } : primary}
      more={more}
      deny={deny}
    >
      {req.params.warning && <div className="approval-cwd">{req.params.warning}</div>}
      {command && <div className="approval-cmd">{command}</div>}
      {files.length > 0 && (
        <div className="approval-diffs">
          {files.map((f: DiffFile) => (
            <InlineDiff key={f.path} file={f} cwd={cwd} maxHeight={220} />
          ))}
        </div>
      )}
      {!command && !files.length && !reach.length && !!tc.rawInput && (
        <div className="approval-cmd">{JSON.stringify(tc.rawInput, null, 2).slice(0, 4000)}</div>
      )}
    </Card>
  );
}

/** Claude Code tools without a Codex equivalent (WebFetch, MCP tools, ExitPlanMode, …). */
export function ClaudeToolApproval({ req }: { req: PendingRequest<'claude/toolApproval'>; cwd: string }) {
  const p = req.params;
  // the plan and its file are the plan card above (one copy); this card asks and lets queued follow-ups feed back into planning
  if (p.toolName === 'ExitPlanMode') return <ExitPlanApproval req={req} />;
  const mcp = String(p.toolName).startsWith('mcp__') ? String(p.toolName).split('__') : null;
  const name = mcp ? `${mcp[1]} · ${mcp.slice(2).join('__')}` : p.toolName;
  const url = p.toolName === 'WebFetch' ? p.input?.url : null;
  // a claude.ai artifact or Claude Design call says what it publishes or changes, not its raw input
  const design = designApproval(p.toolName, p.input);
  return (
    <Card
      req={req}
      icon={
        url ? (
          <Globe size={18} strokeWidth={1.6} />
        ) : design ? (
          <Palette size={18} strokeWidth={1.6} />
        ) : (
          <Plug size={18} strokeWidth={1.6} />
        )
      }
      kind={url ? 'Network' : (design?.kind ?? 'Tool')}
      message={
        p.title || p.reason || (url ? `Allow Claude Code to fetch ${url}?` : (design?.message ?? `Allow Claude Code to use ${name}?`))
      }
      primary={{ label: 'Allow once', result: { decision: 'accept' } }}
      more={[{ label: 'Allow for this session', result: { decision: 'acceptForSession' } }]}
      deny={{ decision: 'decline' }}
    >
      {design?.lines ? (
        <ul className="approval-facts">
          {design.lines.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      ) : (
        !url && <div className="approval-cmd">{JSON.stringify(p.input ?? {}, null, 2).slice(0, 4000)}</div>
      )}
      {p.blockedPath && <div className="approval-cwd">needs access to {p.blockedPath}</div>}
    </Card>
  );
}

/** ExitPlanMode card: offers folding plain-text queued follow-ups back into planning so they are not deferred past plan exit. */
function ExitPlanApproval({ req }: { req: PendingRequest<'claude/toolApproval'> }) {
  const queue = useSession(req.threadId ?? null).queue ?? [];
  const notes = req.threadId
    ? queue.filter(
        (q) =>
          isUserQueued(q) &&
          q.opts?.plan === true &&
          !q.opts?.compact &&
          !q.opts?.goal &&
          !q.steered &&
          q.text.trim() !== '' &&
          q.attachments.length === 0 &&
          !q.pendingStart &&
          !q.waitingFor,
      )
    : [];
  const reviseWithQueued = () => {
    const threadId = req.threadId as string;
    const ids = notes.map((q) => q.id);
    // keep the rows until main takes the denial: an answer it drops must not take the user's words with it
    resolveRequest(req.id, { decision: 'decline', reason: notes.map((q) => q.text.trim()).join('\n\n') }, () => {
      for (const id of ids) void removeQueued(threadId, id).catch(toastFailure("Couldn't remove the queued message"));
    });
  };
  return (
    <Card
      req={req}
      icon={<ListChecks size={18} strokeWidth={1.6} />}
      kind="Plan"
      message="Ready to start on this plan?"
      primary={{ label: 'Approve plan', result: { decision: 'accept' } }}
      deny={{ decision: 'decline' }}
    >
      {notes.length > 0 && (
        <div className="approval-cwd">
          <span>
            {notes.length === 1
              ? '1 queued message waits until after this plan.'
              : `${notes.length} queued messages wait until after this plan.`}{' '}
          </span>
          <button type="button" className="btn-pill" onClick={() => void reviseWithQueued()}>
            Keep planning with queued
          </button>
        </div>
      )}
    </Card>
  );
}
