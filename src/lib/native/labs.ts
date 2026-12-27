// window.native.labs's types (Settings > Labs, electron/bridge/labs.cjs), merged into NativeApi.
export interface LabsRow {
  key: string;
  name: string;
  line: string;
  needs: string | null;
  restart: boolean;
  /** what the feature resolves to now */
  on: boolean;
  /** the person's own choice, or null for none */
  choice: boolean | null;
  /** why the switch does nothing: the server turned it off, or a developer override holds it */
  locked: 'server' | 'developer' | null;
}

declare module '../native' {
  interface NativeApi {
    labs: {
      list(): Promise<LabsRow[]>;
      set(key: string, on: boolean): Promise<LabsRow[]>;
    };
  }
}
