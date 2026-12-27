// The host's side of an MCP App page's JSON-RPC over postMessage (protocol 2026-01-26): what it answers, what it hands to the card to ask the person, and what it refuses. No DOM: the card passes messages in and out.
import { LIMITS, PROTOCOL_VERSION, type AppResult } from '../../shared/mcpApps.mjs';
import type { McpAppReply } from './native/mcpApps';

export const MESSAGE_BYTES = 1024 * 1024;
export const MAX_PENDING = 8;

export interface McpAppHostDeps {
  send: (message: unknown) => void;
  version: string;
  /** theme, style variables, size and the rest of `hostContext` as they are now */
  context: () => Record<string, unknown>;
  tool: unknown;
  input: unknown;
  result: AppResult;
  serverResources: boolean;
  callTool: (name: string, args: unknown) => Promise<McpAppReply>;
  readResource: (uri: string) => Promise<McpAppReply>;
  /** asks the person; false when they cancel or a question is already open */
  openLink: (url: string) => Promise<boolean>;
  addMessage: (text: string) => Promise<boolean>;
  size: (height: number) => void;
  initialized: () => void;
}

type Id = string | number;
class Refused extends Error {
  readonly code: number;
  constructor(message: string, code = -32000) {
    super(message);
    this.code = code;
  }
}

const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/** The words of a `ui/message`: its text blocks, or null when it has none or too many characters. */
export function messageText(params: unknown): string | null {
  const content = record(params).content;
  const blocks = Array.isArray(content) ? content : [content];
  const text = blocks
    .map((b) => (record(b).type === 'text' && typeof record(b).text === 'string' ? (record(b).text as string) : ''))
    .join('\n')
    .trim();
  return text && text.length <= LIMITS.message ? text : null;
}

/** An address a card may ask to open: the web's only, shown to the person in full. */
export function linkOf(params: unknown): string | null {
  const url = record(params).url;
  if (typeof url !== 'string' || url.length > LIMITS.uri || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.href : null;
}

export const MIN_HEIGHT = 80;
export const MAX_HEIGHT = 640;
const APPLY_MS = 100;
const BURST = 30;
const BURST_MS = 5000;

/**
 * The frame's height from what the page reports: within 80 to 640, applied at most every 100 ms, small changes ignored,
 * and held at 640 for a page that keeps changing it. `hold` keeps it still while a question shows below the frame.
 */
export function createSizer(first: number, apply: (height: number) => void, now: () => number = () => Date.now()) {
  let height = first;
  let wanted = first;
  let held = false;
  let fixed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last = 0;
  const changes: number[] = [];
  const flush = () => {
    timer = null;
    if (held || Math.abs(wanted - height) < 2) return;
    height = wanted;
    last = now();
    apply(height);
  };
  const later = () => {
    if (timer === null) timer = setTimeout(flush, Math.max(0, last + APPLY_MS - now()));
  };
  return {
    report(value: number) {
      if (fixed) return;
      const next = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(value)));
      if (Math.abs(next - wanted) < 2) return;
      const at = now();
      changes.push(at);
      while (changes[0] < at - BURST_MS) changes.shift();
      fixed = changes.length > BURST;
      wanted = fixed ? MAX_HEIGHT : next;
      later();
    },
    hold(on: boolean) {
      held = on;
      if (!on) later();
    },
    stop() {
      if (timer !== null) clearTimeout(timer);
      held = true;
    },
  };
}

export function createMcpAppHost(deps: McpAppHostDeps) {
  let pending = 0;
  let ready = false;
  let closed = false;
  let next = 1;

  const post = (message: Record<string, unknown>) => {
    if (!closed) deps.send({ jsonrpc: '2.0', ...message });
  };
  const notify = (method: string, params: unknown) => post({ method, params });

  const replied = (reply: McpAppReply): unknown => {
    if (!reply.ok) throw new Refused(reply.gone ? 'The server is not connected' : (reply.error ?? 'Failed'));
    return reply.result;
  };

  async function answer(method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'ui/initialize':
        return {
          protocolVersion: PROTOCOL_VERSION,
          hostInfo: { name: 'MoPilot', version: deps.version },
          hostCapabilities: {
            openLinks: {},
            serverTools: {},
            ...(deps.serverResources ? { serverResources: {} } : {}),
            logging: {},
          },
          hostContext: { ...deps.context(), toolInfo: { tool: deps.tool } },
        };
      case 'ping':
        return {};
      case 'tools/call':
        return replied(await deps.callTool(record(params).name as string, record(params).arguments));
      case 'resources/read':
        return replied(await deps.readResource(record(params).uri as string));
      case 'ui/open-link': {
        const url = linkOf(params);
        if (!url) throw new Refused('Only http and https addresses can be opened', -32602);
        return (await deps.openLink(url)) ? {} : { isError: true };
      }
      case 'ui/message': {
        const text = messageText(params);
        if (!text) throw new Refused('A message is text of at most 4000 characters', -32602);
        return (await deps.addMessage(text)) ? {} : { isError: true };
      }
      case 'ui/request-display-mode':
        return { mode: 'inline' };
      default:
        throw new Refused('Method not found', -32601);
    }
  }

  function heard(method: string, params: unknown) {
    if (method === 'ui/notifications/initialized') {
      if (ready) return;
      ready = true;
      deps.initialized();
      notify('ui/notifications/tool-input', { arguments: record(deps.input) });
      notify('ui/notifications/tool-result', deps.result);
    } else if (method === 'ui/notifications/size-changed') {
      const height = record(params).height;
      if (typeof height === 'number' && Number.isFinite(height) && height >= 0) deps.size(height);
    }
  }

  return {
    /** One message of the page's. The card has checked that it came from the page's own window. */
    receive(data: unknown) {
      const m = record(data);
      if (closed || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return;
      const id = typeof m.id === 'string' || typeof m.id === 'number' ? (m.id as Id) : null;
      let size: number;
      try {
        size = JSON.stringify(data).length;
      } catch {
        return;
      }
      const refuse = (code: number, message: string) => {
        if (id !== null) post({ id, error: { code, message } });
      };
      if (size > MESSAGE_BYTES) return refuse(-32600, 'The message is too large');
      if (id === null) return heard(m.method, m.params);
      if (pending >= MAX_PENDING) return refuse(-32000, 'Too many requests at once');
      pending++;
      answer(m.method, m.params)
        .then((result) => post({ id, result }))
        .catch((error: unknown) =>
          refuse(error instanceof Refused ? error.code : -32000, error instanceof Error ? error.message : String(error)),
        )
        .finally(() => pending--);
    },
    /** The theme or the card's width changed. */
    contextChanged() {
      if (ready) notify('ui/notifications/host-context-changed', deps.context());
    },
    /** Before the frame goes: told, not waited for. Nothing is sent or answered after. */
    close() {
      if (ready) post({ id: `host-${next++}`, method: 'ui/resource-teardown', params: {} });
      closed = true;
    },
  };
}
