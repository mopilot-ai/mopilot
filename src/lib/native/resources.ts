// window.native.resources's types, merged into NativeApi; the calls are declared in electron/bridge/resources.cjs.

/** What a process and everything it started cost; null where it can't be read (Windows, or it just ended). */
export type Usage = { bytes: number; cpu: number; processes: number } | null;
export interface AgentUse {
  id: string;
  harness: string;
  /** the chats this process serves; none for Codex's one app-server */
  chats: string[];
  /** a turn runs, or waits on the person */
  turn: boolean;
  /** background commands, scheduled work or held browser pages go on without a turn */
  background: boolean;
  /** a side or temporary chat: its conversation lives only in this process */
  temporary?: boolean;
  /** an agent that can't reopen a session: its chats' context lives only in this process */
  forgets?: boolean;
  /** a voice conversation is open */
  voice?: boolean;
  /** a Remote Control link to other devices goes with it: off until turned on again, or back with the next message */
  remote?: 'off' | 'until-message';
  usage: Usage;
}
export interface TerminalUse {
  key: string;
  /** the id its window knows it by */
  id: string;
  running: boolean;
  /** the folder its shell started in, and the command in front while one runs */
  cwd: string;
  command: string;
  usage: Usage;
}
export interface TabUse {
  pageId: number;
  title: string;
  usage: Usage;
}
export interface ResourceSample {
  agents: AgentUse[];
  terminals: TerminalUse[];
  tabs: TabUse[];
}

declare module '../native' {
  interface NativeApi {
    resources: {
      sample(): Promise<ResourceSample>;
      /** `told`: the row the person was shown. When End would now cut off more, nothing ends and the answer is what runs now. */
      endAgent(id: string, told: AgentUse): Promise<boolean | Omit<AgentUse, 'usage'>>;
      endTerminal(key: string, toldRunning: boolean): Promise<boolean | Pick<TerminalUse, 'running' | 'command'>>;
      leftovers(): Promise<{ downloads: number; logs: number }>;
      reveal(kind: 'downloads' | 'logs'): Promise<boolean>;
      health(): Promise<{ freeDisk: number | null; memoryCritical: boolean }>;
    };
  }
}
export {};
