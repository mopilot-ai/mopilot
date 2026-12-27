// Types of shared/chatServers.mjs.
import type { Proc, systemReads } from './chatServersRead.mjs';
export const ON_SCREEN_MS: number;
export const RUNNING_MS: number;
export const QUIET_MS: number;
export const QUIET_LOOKS: number;
export const STOP_GRACE_MS: number;
export type Root = {
  pid: number;
  chatId?: string | null;
  chatAt?: ((ms: number) => string | null) | null;
  personAt?: (ms: number) => boolean;
  known?: Map<number, number>;
};
export type Watched = { chatId: string; cwd?: string | null; running: boolean; onScreen: boolean };
export type Server = {
  id: string;
  chatId: string;
  pid: number;
  pgid: number;
  start: string;
  name: string;
  port: number;
  terminal: boolean;
  stopping: boolean;
};
export function candidates(rows: Map<number, Proc>, roots: Root[], self: number, isFile?: (file: string) => boolean): Map<number, Root>;
export function holders(rows: Map<number, Proc>, ports: Map<number, number>): Set<number>;
export function chatByFolder(cwd: string, chats: Watched[], ran: (chatId: string) => boolean): string | null;
export function createChatServers(o: {
  reads: ReturnType<typeof systemReads>;
  roots: () => Root[];
  chats: () => Watched[] | Promise<Watched[]>;
  folderOf?: (chatId: string) => string | null | Promise<string | null | undefined>;
  onChange?: (chatId: string) => void;
  kill?: (pid: number, signal: 'SIGTERM' | 'SIGKILL') => void;
  self?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  ignored?: (what: string, error: unknown) => void;
}): {
  look: () => Promise<void>;
  lookAfresh: () => Promise<void>;
  listed: (port: number) => boolean;
  printed: (port: number) => boolean;
  tick: () => Promise<void>;
  list: (chatId: string) => Server[];
  stop: (chatId: string, id: string) => Promise<boolean>;
};
