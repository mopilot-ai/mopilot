// Types for shared/lockScreenCommands.mjs.
export function safeCommand(command: unknown, readable: (file: string) => 'file' | 'directory' | null): boolean;
