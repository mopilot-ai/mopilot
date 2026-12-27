export function parseMcpPaste(text: string): {
  specs: {
    name: string;
    launch:
      | { type: 'stdio'; command: string; args: string[]; env: Record<string, string> }
      | { type: 'http'; url: string; headers: Record<string, string> };
  }[];
  problems: string[];
};
