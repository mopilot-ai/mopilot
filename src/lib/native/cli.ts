// window.native.cli's types (the `mopilot` command line, docs/command-line.md), merged into NativeApi; the calls are declared in electron/bridge/cli.cjs.
export interface CliStatus {
  /** the cli.enabled flag is on */
  enabled: boolean;
  /** main's endpoint is listening */
  listening: boolean;
  /** this app's `mopilot` launcher is in place */
  installed: boolean;
  /** another program's `mopilot` is where the launcher goes */
  conflict: boolean;
  /** the launcher's path */
  path: string;
  /** the folder that has to be on PATH */
  binDir: string;
  onPath: boolean;
  /** the Node the command runs on, or null when none is on the login PATH */
  node: string | null;
  /** Windows: the Path was changed, so open terminals need a restart to see it */
  restartTerminal?: boolean;
}

declare module '../native' {
  interface NativeApi {
    cli: {
      status(): Promise<CliStatus | null>;
      install(): Promise<CliStatus>;
      uninstall(): Promise<CliStatus>;
    };
  }
}
