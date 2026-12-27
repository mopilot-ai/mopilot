// window.native.mcpApps' types (MCP Apps cards, electron/mcpApps), merged into NativeApi; the calls are declared in electron/bridge/mcpApps.cjs.
import type { AppResult } from '../../../shared/mcpApps.mjs';

export interface McpAppRef {
  turnId: string;
  callId: string;
  /** the tool and its arguments, which tell the row apart after a reload */
  sig: string;
  server: string;
}

export interface McpAppPage {
  ok: true;
  url: string;
  server: string;
  border: boolean;
  tool: { name: string; description?: string; inputSchema?: unknown; annotations?: unknown };
  arguments: unknown;
  result: AppResult;
  /** whether this server's other resources can be read for the page */
  serverResources: boolean;
}

export interface McpAppQuestion {
  id: string;
  tool: string;
  server: string;
  arguments: string;
  /** offers "Allow for this card" */
  forCard: boolean;
}

/** What a page's own request came to: its result, a question for the person, a server that is gone, or why not. */
export type McpAppReply = { ok: true; result?: unknown; question?: McpAppQuestion } | { ok: false; gone?: boolean; error?: string };

declare module '../native' {
  interface NativeApi {
    mcpApps: {
      list(chatId: string): Promise<McpAppRef[]>;
      open(chatId: string, turnId: string, callId: string): Promise<McpAppPage | { ok: false }>;
      close(url: string): Promise<void>;
      retry(chatId: string, turnId: string, callId: string): Promise<{ ok: boolean; gone?: boolean }>;
      read(chatId: string, turnId: string, callId: string, uri: string): Promise<McpAppReply>;
      call(chatId: string, turnId: string, callId: string, name: string, args: unknown): Promise<McpAppReply>;
      answer(id: string, choice: 'once' | 'card' | 'deny'): Promise<McpAppReply>;
      withdraw(id: string): Promise<void>;
      onChanged(listener: (event: { chatId: string }) => void): () => void;
    };
  }
}
