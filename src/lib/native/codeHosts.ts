// window.native.codeHosts's types (the code hosts MoPilot reaches with the user's own token), merged into NativeApi; the calls are declared in electron/bridge/codeHosts.cjs.
export {};

/** A field the connect form shows: its label, and whether it may stay empty. */
export interface CodeHostField {
  label: string;
  placeholder?: string;
  optional?: boolean;
}

/** A host kind that connects with a token (electron/platform/codeHost/connections.cjs): `host` null when it has one fixed host. */
export interface CodeHostKind {
  provider: string;
  name: string;
  host: CodeHostField | null;
  user: CodeHostField | null;
  token: CodeHostField;
  help: string;
  /** the host's own page where a token is made; `{host}` stands for the host typed */
  link: string;
}

/** A connected account: never its token, only the token's last four characters. */
export interface CodeHostAccount {
  provider: string;
  key: string;
  user: string | null;
  name: string | null;
  last4: string;
}

declare module '../native' {
  interface NativeApi {
    codeHosts: {
      kinds(): Promise<CodeHostKind[]>;
      list(): Promise<CodeHostAccount[]>;
      /** Check the token with its host, then keep it encrypted. */
      connect(input: {
        provider: string;
        host?: string;
        user?: string;
        token: string;
      }): Promise<{ ok: true; key: string; name: string | null } | { ok: false; error: string }>;
      disconnect(key: string): Promise<{ ok: true }>;
    };
  }
}
