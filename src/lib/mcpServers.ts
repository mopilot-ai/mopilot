// The one list of MCP servers for this Mac as Settings reads it: the gateway's servers read again on every change, what each one's state says in words, and when each agent gets a server after it is added or switched on.
import { useEffect, useRef, useState } from 'react';
import { errorText } from './ignored';
import { native } from './native';
import type { GatewayAgent, GatewayServer, GatewayView } from './native/gateway';

/** The agents a server can be withheld from, as the rows name them, with when each takes a change. */
export const MCP_AGENTS: { id: GatewayAgent; label: string; when: 'next turn' | 'next chat' }[] = [
  // an open Claude Code chat takes a new tool at its next turn (electron/harness/claude/sessionTools.cjs lacksNewTools); Codex and the other agents read the list when a chat starts
  { id: 'claude', label: 'Claude Code', when: 'next turn' },
  { id: 'codex', label: 'Codex', when: 'next chat' },
  { id: 'acp', label: 'Other agents', when: 'next chat' },
];

export type ServerState = 'on' | 'starting' | 'sign-in' | 'error' | 'off';

/** A server's state, and the words for it (an error says why, in main's plain words). */
export function stateOf(s: GatewayServer): { state: ServerState; text: string } {
  if (!s.enabled) return { state: 'off', text: 'Off' };
  if (s.status === 'ready') return { state: 'on', text: s.tools.length === 1 ? 'On, 1 tool' : `On, ${s.tools.length} tools` };
  if (s.status === 'starting' || s.signingIn) return { state: 'starting', text: s.signingIn ? 'Waiting for sign-in' : 'Starting' };
  if (s.status === 'needs_credentials') return { state: 'sign-in', text: s.auth === 'oauth' ? 'Needs sign-in' : 'Needs a token' };
  if (s.status === 'locked') return { state: 'error', text: s.error ?? 'Its saved data is locked' };
  if (s.status === 'failed') return { state: 'error', text: s.error ?? 'It did not start' };
  return { state: 'off', text: 'Not running' };
}

/** How a server is reached, in a few words: its command (a key's value hidden), or its address (no query). */
export const reachedBy = (s: GatewayServer) => s.target;

/** When each agent has a change to a server: Claude Code at its next turn, the others at the next chat. */
export const whenText = (a: (typeof MCP_AGENTS)[number]) =>
  a.when === 'next turn' ? 'In open chats from their next turn' : 'In new chats';

/** Whether an agent's open chats take a server that just came on, by its family; the others read the list when a chat starts. */
export const reachesOpenChats = (family: string) => MCP_AGENTS.some((a) => a.id === family && a.when === 'next turn');

export type McpServers = { servers: GatewayServer[]; locked: string | null; error: string | null; loaded: boolean; reload: () => void };

/** The gateway's servers, read again whenever it changes; a list that can't be opened says why, never "no servers". */
export function useMcpServers(): McpServers {
  const [view, setView] = useState<GatewayView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useRef<() => void>(() => undefined);
  useEffect(() => {
    let live = true;
    read.current = () => {
      native.gateway.list().then(
        (r) => {
          if (!live) return;
          if (r.ok) {
            setView(r.state === 'ok' ? { state: 'ok', servers: r.servers } : { state: 'locked', reason: r.reason, servers: [] });
            setError(null);
          } else setError(r.error);
        },
        (e) => live && setError(errorText(e)),
      );
    };
    read.current();
    const off = native.gateway.onChanged(() => read.current());
    return () => {
      live = false;
      off();
    };
  }, []);
  return {
    servers: view?.servers ?? [],
    locked: view?.state === 'locked' ? view.reason : null,
    error,
    loaded: view !== null || error !== null,
    reload: () => read.current(),
  };
}
