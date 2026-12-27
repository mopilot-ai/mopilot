// Types of shared/chatServersRead.mjs.
export const LOOK_TIMEOUT_MS: number;
export type Proc = { pid: number; ppid: number; pgid: number; start: string; command: string };
export function procTable(identities: [number, number, number, string][], commands: [number, number, string, string][]): Map<number, Proc>;
export function parseLsof(text: string): Map<number, string[]>;
export function parseProcNet(text: string): Map<string, number>;
export function systemReads(o: {
  platform: string;
  identities: () => Promise<unknown[]>;
  commands: () => Promise<unknown[]>;
  started: (pid: number) => Promise<number | null>;
  run: (file: string, args: string[]) => Promise<string>;
  files: {
    readFile: (p: string, e: 'utf8') => Promise<string>;
    readdir: (p: string) => Promise<string[]>;
    readlink: (p: string) => Promise<string>;
  };
  isFile?: (file: string) => boolean;
}): {
  isFile?: (file: string) => boolean;
  supported: boolean;
  table: () => Promise<Map<number, Proc>>;
  started: (pid: number) => Promise<number | null>;
  ports: (pids: number[]) => Promise<Map<number, number[]>>;
  folders: (pids: number[]) => Promise<Map<number, string>>;
};
export function words(command: string, isFile?: (file: string) => boolean): string[];
export function isMcp(command: string, isFile?: (file: string) => boolean): boolean;
export function shortName(command: string, isFile?: (file: string) => boolean): string;
export function serverPort(ports: number[], command: string): number;
