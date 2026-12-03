// Types of terminal-mode agents: presets, user commands, launches and hook-reported status (shared/terminalAgents.mjs).
export type TerminalHooks = 'claude' | 'codex';
/** What an agent's hooks said last: a turn under way, waiting on the user, or done. */
export type TerminalAgentStatus = 'working' | 'waiting' | 'done';

export interface TerminalPreset {
  id: string;
  label: string;
  bin: string;
  args: string[];
  hooks: TerminalHooks | null;
  resume: string[] | null;
}
export interface TerminalUserAgent {
  id: string;
  label: string;
  command: string;
}
/** What one terminal segment runs; kept with the segment, so a later change to the preset or command never changes it. */
export interface TerminalLaunch {
  agent: string;
  label: string;
  argv: string[] | null;
  command: string | null;
  hooks: TerminalHooks | null;
  /** the agent's own session this launch reopens */
  resumes: string | null;
}

export const TERMINAL_PREFIX: 'terminal:';
export const TERMINAL_PRESETS: readonly TerminalPreset[];
export function terminalPreset(id: unknown): TerminalPreset | null;
export function terminalKind(agent: string): string;
export function isTerminal(kindOrKey: unknown): boolean;
export function parseTerminalKey(key: unknown): { agent: string; id: string } | null;
export function validAgentId(id: unknown): boolean;
export function userAgents(rows: unknown): TerminalUserAgent[];
export function newUserAgentId(hex: string): string;
export function launchFor(agent: string, users: TerminalUserAgent[], resumeId?: string | null): TerminalLaunch | null;
/** The launch for an agent that runs on a machine over ssh, in a folder there, while its terminal stays here. */
export function machineLaunch(launch: TerminalLaunch, machine: { name: string; target: string; folder: string }): TerminalLaunch;
export function launchOf(raw: unknown): TerminalLaunch | null;
export function sessionIdOf(v: unknown): string | null;
export function hookStatus(event: unknown): { status: TerminalAgentStatus | null; session: string | null; message: string | null } | null;
