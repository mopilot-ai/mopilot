// window.native.cli's types (the `mopilot` command line, docs/command-line.md), merged into NativeApi; the calls are declared in electron/bridge/cli.cjs.
export interface CliStatus {
  /** the cli.enabled flag is on and the platform offers it (not Windows) */
  enabled: boolean;
  /** main's endpoint is listening: only while the user has installed the command */
  listening: boolean;
  /** this app's `mopilot` launcher is in place */
  installed: boolean;
  /** the user's Install is kept here: Remove takes it back, whatever is at the launcher's path now */
  kept?: boolean;
  /** the launcher or the copied client is not what this build installs: Reinstall is offered */
  outdated?: boolean;
  /** another program's `mopilot` is where the launcher goes */
  conflict: boolean;
  /** the launcher's place holds a link, which MoPilot never writes through (`conflict` is set too) */
  link?: boolean;
  /** this system has no real keychain to keep the user's choice in: the tool is not offered */
  needsKeychain?: boolean;
  /** another MoPilot edition's launcher is in place: the name of its data folder */
  other?: string | null;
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
