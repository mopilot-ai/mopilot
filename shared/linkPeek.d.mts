// Which links get a hover card: a github.com pull request or issue link.
export function peekTarget(value: unknown): { kind: 'pull' | 'issue'; repo: string; number: number; url: string } | null;
export function peekLinksIn(line: string): { text: string; start: number; end: number }[];
