// window.native.terminalChats' types (an agent's own CLI as a chat, in a terminal main owns), merged into NativeApi; the
// calls are declared in electron/bridge/terminalChats.cjs.
import type { TerminalAgentStatus } from '../../../shared/terminalAgents.d.mts';

/** An agent a new terminal chat can run: a preset (its binary found on PATH or not) or one of the user's own commands. */
export interface TerminalAgentOffer {
  id: string;
  label: string;
  preset: boolean;
  /** a preset's binary, or the user's command as typed */
  command: string;
  found: boolean;
  hooks: 'claude' | 'codex' | null;
  /** its CLI can reopen one of its own sessions (Claude Code, Codex) */
  resume: boolean;
}

/** A terminal segment as every window sees it; its output comes through attach and onData. */
export interface TerminalView {
  key: string;
  chatId: string;
  agent: string;
  label: string;
  cwd: string;
  title: string | null;
  /** idle: not started since MoPilot started (a restored chat), or never */
  process: 'running' | 'exited' | 'idle';
  exitCode: number | null;
  /** what the agent's hooks said last; null for an agent without hooks, or none yet */
  status: TerminalAgentStatus | null;
  hooks: boolean;
  /** the agent's own session, which its CLI resumes by, once its hooks named it */
  session: string | null;
  /** the agent still has a conversation under that session, in the folder it runs with: Resume is offered only then */
  resumable: boolean;
  /** the agent's own session this terminal reopened */
  resumes: string | null;
  createdAt: number;
  updatedAt: number;
}

export type TerminalStart = { ok: true; view: TerminalView } | { ok: false; error: string };

declare module '../native' {
  interface NativeApi {
    terminalChats: {
      agents(): Promise<TerminalAgentOffer[]>;
      list(): Promise<TerminalView[]>;
      /** `machine`: the agent runs on that machine over ssh, in its folder there */
      create(
        key: string,
        opts: {
          chatId?: string;
          cwd: string;
          title?: string | null;
          resumeId?: string | null;
          machine?: { name: string; target: string; folder: string };
        },
      ): Promise<TerminalStart>;
      /** start its agent; one running is joined. `resume`: reopen the agent's own session its hooks named */
      start(key: string, size?: { cols?: number; rows?: number; resume?: boolean }): Promise<TerminalStart>;
      attach(key: string): Promise<{ view: TerminalView; output: string; end: number } | null>;
      write(key: string, data: string): void;
      resize(key: string, cols: number, rows: number): void;
      stop(key: string): Promise<boolean>;
      rename(key: string, title: string): Promise<boolean>;
      /** running terminals of `agent` still on an earlier account than the one picked now */
      oldAccount(agent: string): Promise<{ count: number; working: number; startOver: number }>;
      /** restart those; `error` says why one could not start */
      restartOnAccount(agent: string): Promise<{ restarted: number; error: string | null }>;
      onState(cb: (view: TerminalView) => void): () => void;
      /** `end` is the terminal's output length after this chunk */
      onData(cb: (e: { key: string; data: string; end: number }) => void): () => void;
    };
  }
}
