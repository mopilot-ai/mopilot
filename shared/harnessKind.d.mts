// Kind spelling reader: family and basic harness of 'codex', 'claude', 'acp:<id>[:thread]' or 'terminal:<agent>[:session]'.
export type HarnessFamily = 'codex' | 'claude' | 'acp' | 'terminal';
export function parseKind(kind: unknown): { family: HarnessFamily; basic: string | null; agent?: string } | null;
