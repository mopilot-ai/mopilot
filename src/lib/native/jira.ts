// window.native.jira's types (the Jira connection the agents' Jira tools use), merged into NativeApi; the calls are declared in electron/bridge/jira.cjs.
export {};

/** A Jira issue a chat can start from (electron/platform/jiraSource.cjs): `context` its text quoted for the agent, read when the chat starts. */
export type JiraSource =
  | { ok: true; kind: 'jira'; key: string; title: string; url: string; state: string; done: boolean; branch: null; context?: string }
  | { ok: false; error: string };

declare module '../native' {
  interface NativeApi {
    jira: {
      /** Whether a connection is saved: its site and its token's last four characters. */
      status(): Promise<{
        connected: boolean;
        site: string | null;
        last4: string | null;
        name?: string | null;
      }>;
      /** Check the site and token with Jira, then keep them encrypted; `email` only for a Jira Cloud API token. */
      connect(site: string, email: string, token: string): Promise<{ ok: true; name: string } | { ok: false; error: string }>;
      disconnect(): Promise<{ ok: true }>;
      /** The issue at `link`, read again with its text, before a chat starts from it. */
      issue(link: string): Promise<JiraSource>;
    };
  }
}
