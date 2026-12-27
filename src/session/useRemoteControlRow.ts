// What a chat's Remote Control switch shows and does, by the chat's harness: Claude Code links the chat's session to claude.ai,
// Codex links the whole app-server to the user's devices, and a basic (ACP) chat uses MoPilot's own relay (Mobile Remote), which
// reaches every chat of a paired phone. Only harnesses with a link get a switch in the rail.
import { useRef } from 'react';
import { parseKind } from '../../shared/harnessKind.mjs';
import { whyText } from '../harness/caps';
import { remoteControlScope } from '../harness/family';
import { useStore } from '../store/core';
import { navigate } from '../store/panes';
import { codexRemoteControlRow, relayRemoteControlRow, remoteControlRow, type RemoteControlRow } from './remoteControlRow';
import { setCodexRemoteControl, useCodexRemoteControl } from './harness/codexRemoteControl';
import { setRelayRemoteControl, useRelayRemoteControl } from './harness/relayRemoteControl';
import { setRemoteControl } from './harness/claude/remoteControl';
import type { HarnessKind } from '../harness/adapter';
import { useChatCaps } from '../store/session/useCaps';
import { useSession } from '../store/session/useSession';

export interface RemoteControlSwitch extends RemoteControlRow {
  /** Show the switch for a supported harness, including when its account needs attention. */
  visible: boolean;
  /** Turn the link on or off. */
  set: (on: boolean) => unknown;
  /** Where the link's devices and pairing are managed (Settings), for a link that is the computer's. */
  manage?: () => void;
  /** Turning it on exposes more than the chat (the whole computer), so the user is asked first. */
  confirmOn: boolean;
}

/** The switch before the chat's capabilities have been read: it cannot be pressed and says nothing. */
const UNKNOWN: RemoteControlSwitch = {
  visible: false,
  on: false,
  disabled: true,
  note: null,
  url: null,
  set: () => undefined,
  confirmOn: false,
};

/** Settings > Connections, where MoPilot's own link has its devices. */
const openConnections = () => navigate({ name: 'settings', section: 'connections' });
/** Codex's own page, where its Remote Control has its devices. */
const openCodexControl = () => navigate({ name: 'settings', section: 'codex', tab: 'advanced' });

export function useRemoteControlRow(threadId: string): RemoteControlSwitch {
  const rc = useSession(threadId).remoteControl;
  const hasRun = useStore((s) => (s.runtime[threadId]?.turns.length ?? 0) > 0);
  const caps = useChatCaps(threadId);
  // capabilities read again on every session patch (useChatCaps answers "not loaded" meanwhile): the last answer for this chat stands until the next one
  const known = useRef<{ chat: string; kind: string; why: Parameters<typeof whyText>[0] | undefined; engine?: string } | null>(null);
  if (caps.loaded)
    known.current = {
      chat: threadId,
      kind: caps.kind,
      why: caps.caps.remoteControl.why,
      engine: caps.caps.remoteControl.engine,
    };
  const mine = known.current?.chat === threadId ? known.current : null;
  // MoPilot's own relay is the link for every basic (ACP) chat, whether or not the layer above still offers it
  const basic = !!mine && !!parseKind(mine.kind)?.basic;
  // the capability is a polyfill when offered; its state is the computer's Mobile Remote settings
  const relayActive = !!mine && (basic || mine.engine === 'remoteControl');
  const relay = useRelayRemoteControl(relayActive);
  const computerWide = !!mine && remoteControlScope(mine.kind as HarnessKind) === 'computer';
  const computer = useCodexRemoteControl(computerWide && !relayActive);
  if (!mine) return UNKNOWN;
  if (relayActive) {
    // a kill switch or provider that turned it off says so, as the first-class harnesses do
    const why = mine.why ? whyText(mine.why, { semantic: 'remoteControl' }) : null;
    if (why) return { on: false, disabled: true, note: why, url: null, visible: true, set: () => undefined, confirmOn: false };
    // nothing is offered before main answers, and a Mac without Mobile Remote keeps no switch. Signed out, the switch could do
    // nothing: the rail's "Connect your phone" item is the way in there
    if (relay?.visible !== true || !relay.signedIn) return UNKNOWN;
    return {
      ...relayRemoteControlRow(relay),
      visible: true,
      set: setRelayRemoteControl,
      confirmOn: true,
      manage: openConnections,
    };
  }
  const why = mine.why ? whyText(mine.why, { semantic: 'remoteControl' }) : null;
  const visible = mine.why?.code !== 'harness.noRemoteControl';
  if (computerWide)
    return { ...codexRemoteControlRow(computer, why), visible, set: setCodexRemoteControl, confirmOn: true, manage: openCodexControl };
  return { ...remoteControlRow(rc, why, hasRun), visible, set: (on) => setRemoteControl(threadId, on), confirmOn: false };
}
