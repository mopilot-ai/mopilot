export function commandLine(launch: { type: string; command?: string; args?: string[]; url?: string }): string;
export function splitCommandLine(line: string): string[] | null;
export function quoteWord(s: string): string;
