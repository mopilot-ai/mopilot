// The user's own MCP servers on a basic harness (#1575): Settings' list of them by name, each switchable for MoPilot's chats only,
// and the note a chat shows when they crowd the model's context, with the same switch one click away.
import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { get as getState, setPrefs, useStore } from '../../store/core';
import { nativeOf } from '../../store/chats';
import { useSession } from '../../store/session/useSession';
import { acpHarnessOf } from '../../harness/types';
import { native } from '../../lib/native';
import type { OwnMcpStatus } from '../../lib/native/acp';
import { ignoring } from '../../lib/ignored';
import { crowding, kTokens, withLoad, withoutLoad, withServer } from '../../lib/ownMcp';
import { currentCwdForNewChat } from '../../store/projects';
import { Row, Toggle } from '../pages/settings/Controls';
import { Plug } from '../ui/icons';

/** The harness's own servers as main reads them, read again when the choice changes or `again` does (a turn ended). */
export function useOwnMcp(harness: string | null, again?: unknown, cwd?: string): OwnMcpStatus | null {
  const choice = useStore((s) => (harness ? s.prefs.acpMcp?.[harness] : undefined));
  const [status, setStatus] = useState<OwnMcpStatus | null>(null);
  // one read per harness, choice and turn end: each is a new read, since main's answer depends on all three
  const read = useMemo(() => (harness ? { harness, choice, again, cwd } : null), [harness, choice, again, cwd]);
  useEffect(() => {
    if (!read) return void setStatus(null);
    // a read for a harness this view has left since is dropped
    let current = true;
    native.acp.ownMcp(read.harness, undefined, read.cwd).then((s) => current && setStatus(s), ignoring("read a harness's own MCP servers"));
    return () => {
      current = false;
    };
  }, [read]);
  return status?.harness === harness ? status : null;
}

const setLoad = (harness: string, load: boolean) => setPrefs({ acpMcp: withLoad(getState().prefs.acpMcp, harness, load) });
const setServer = (harness: string, name: string, off: boolean) =>
  setPrefs({ acpMcp: withServer(getState().prefs.acpMcp, harness, name, off) });

/** When a change reaches the harness: its process restarts once its running turns end. */
const whenApplied = (s: OwnMcpStatus) =>
  s.pending ? `It applies when ${s.label}'s current turns end.` : 'It applies from the next message.';

/** One line under a server's name: where it comes from, and what keeps it from being switched. */
function sourceOf(s: OwnMcpStatus, m: OwnMcpStatus['servers'][number]) {
  if (m.source === 'project') return m.enabled ? 'This project' : "This project · Off in the project's settings";
  if (m.managed) return 'Global · Runs through MoPilot';
  return m.enabled ? 'Global' : `Global · Off in ${s.label}'s settings`;
}

/** Settings → a harness → Extensions: the harness's MCP servers by name, each with its source and, where MoPilot can, a switch. */
export function OwnMcpSettings({ harness }: { harness: string }) {
  const cwd = currentCwdForNewChat();
  const s = useOwnMcp(harness, undefined, cwd);
  // the old all-or-nothing choice is now each global server turned off
  useEffect(() => {
    if (s?.supported && s.controllable !== false && !s.load)
      setPrefs({
        acpMcp: withoutLoad(
          getState().prefs.acpMcp,
          s.harness,
          s.servers.filter((m) => m.source !== 'project').map((m) => m.name),
        ),
      });
  }, [s]);
  if (!s) return null;
  // one line each: what it is, and only what the switch changes
  if (!s.supported || !s.servers.length)
    return <Row title={s.supported ? 'No MCP servers' : `${s.label}'s own MCP servers`} desc={s.supported ? undefined : 'Always loaded'} />;
  return (
    <>
      {/* listed only: MoPilot can't turn one off, so what is on is said once, as a switch that can't move */}
      {s.controllable === false && (
        <Row title="Use these in MoPilot chats">
          <Toggle on disabled onChange={Boolean} />
        </Row>
      )}
      {s.servers.map((m) => (
        <Row key={`${m.source}:${m.name}`} title={m.name} desc={sourceOf(s, m)}>
          {s.controllable !== false && (
            <Toggle
              on={m.source === 'project' ? m.enabled : m.enabled && !m.off && !m.managed}
              disabled={m.source === 'project' || !m.enabled || m.managed === true}
              onChange={(v) => setServer(harness, m.name, !v)}
            />
          )}
        </Row>
      ))}
      {s.pending && <Row title={whenApplied(s)} />}
    </>
  );
}

/**
 * Under a basic chat's latest turn, when what its harness loads before the conversation crowds the model's context: the
 * MCP servers from the harness's own settings, each one click from turned off for MoPilot's chats.
 */
export function OwnMcpNotice({ threadId }: { threadId: string }) {
  const harness = acpHarnessOf(nativeOf(threadId));
  const usage = useSession(threadId).acp?.usage ?? null;
  const turn = useStore(
    useShallow((s) => {
      const rt = s.runtime[threadId];
      return rt?.turns[rt.turns.length - 1] ?? null;
    }),
  );
  const why = harness ? crowding(turn, usage) : null;
  const s = useOwnMcp(why ? harness : null, turn?.status);
  if (!why || !s) return null;
  const detail =
    why.kind === 'tools'
      ? `This model takes at most ${why.max} tools in a request, and this chat sends more, so it refuses every message.`
      : why.kind === 'loop'
        ? `It compacted its context ${why.count} times in a row without getting further.`
        : `${kTokens(why.used)} of the model's ${kTokens(why.size)}-token window was still in use after ${why.after === 'compacting' ? 'compacting' : 'a turn that only replied'}.`;
  // one MoPilot runs itself is already off in the harness, whatever the choice: there is nothing to turn off here
  const listed = s.servers.filter((m) => m.enabled && !m.managed);
  const tools = why.kind === 'tools';
  // the failed turn stays the latest until the next message, so a choice made since is not yet tried: say what a refusal
  // with them off would mean
  const OWN_ALONE = " If it is refused again, MoPilot's own tools alone are more than the model accepts.";
  const next = !s.supported
    ? `MoPilot can't turn them off for ${s.label}: turn them off in ${s.label}'s own settings, or ${tools ? 'pick a model that takes more tools' : 'pick a model with a larger context window'}.`
    : !listed.length && s.servers.some((m) => m.enabled && m.managed)
      ? 'Its MCP servers run through MoPilot: turn them on or off in Settings › Connectors.'
      : !listed.length
        ? `${s.label}'s global settings list no MCP servers to turn off; ${tools ? 'a model that takes more tools would work' : 'a model with a larger context window has more room'}.`
        : `Turn one off for MoPilot's ${s.label} chats only; your ${s.label} settings stay as they are. ${whenApplied(s)}${tools && (!s.load || listed.some((m) => m.off)) ? OWN_ALONE : ''}`;
  return (
    <div className="retry-banner turn-stall own-mcp" role="note">
      <Plug size={13} />
      <div className="turn-stall-text">
        <div>
          {tools
            ? `Tools from MCP servers in ${s.label}'s global settings, with MoPilot's own, are more than the model accepts.`
            : `Tools from MCP servers in ${s.label}'s global settings may be filling the model's context.`}{' '}
          {detail}
        </div>
        <div className="turn-stall-next">{next}</div>
      </div>
      {s.supported && listed.length > 0 && (
        <div className="turn-stall-actions">
          {!s.load ? (
            <button className="btn-pill" onClick={() => setLoad(s.harness, true)}>
              Load them again
            </button>
          ) : (
            listed.map((m) =>
              m.off ? (
                <button key={m.name} className="btn-pill" onClick={() => setServer(s.harness, m.name, false)}>
                  Turn {m.name} back on
                </button>
              ) : (
                <button key={m.name} className="btn-pill primary" onClick={() => setServer(s.harness, m.name, true)}>
                  Turn off {m.name}
                </button>
              ),
            )
          )}
        </div>
      )}
    </div>
  );
}
