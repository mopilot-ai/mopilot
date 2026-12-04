// One sign-in a basic (ACP) harness advertises, as windows get it, with main's verdict on a terminal one.

export type AcpAuthMethod = {
  id: string;
  name: string;
  description?: string | null;
  /** ACP's terminal auth method: 'terminal' runs the harness's own binary with args and env to sign in */
  type?: string;
  args?: unknown;
  env?: unknown;
  _meta?: { 'terminal-auth'?: { command: string; args?: unknown; label?: string; env?: unknown } } & Record<string, unknown>;
  /** main's verdict on the terminal sign-in the method advertises (flag acp.signInMethods; terminalSignIn.cjs) */
  mopilotTerminal?: { command: string[]; title?: string; env?: Record<string, string> } | { refused: string } | { unavailable: true };
};
