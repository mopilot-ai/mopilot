// Fake xterm terminal behavior and event handles for terminal-panel UI unit tests.
export const terminalCalls: unknown[][] = [];
export const terminalInstances: FakeTerminal[] = [];
export class FakeTerminal {
  attachCustomKeyEventHandler(callback: (event: KeyboardEvent) => boolean) {
    this.keyHandler = callback;
  }
  keyHandler?: (event: KeyboardEvent) => boolean;
  clear() {
    terminalCalls.push(['clear']);
  }
  cols = 80;
  rows = 24;
  options: any;
  written: string[] = [];
  /** the terminal's own lines (its normal buffer), as a test sets them */
  lines: string[] = [];
  buffer: {
    normal: { readonly length: number; getLine(i: number): { translateToString(): string } | undefined };
    active: { getLine(i: number): { translateToString(trim?: boolean): string } | undefined };
  };
  /** link providers the panel registered */
  linkProviders: { provideLinks(y: number, cb: (links: any[] | undefined) => void): void }[] = [];
  disposed = false;
  focused = 0;
  data?: (d: string) => void;
  resize?: (r: { rows: number; cols: number }) => void;
  constructor(options: any) {
    const lines = () => this.lines;
    this.buffer = {
      normal: {
        get length() {
          return lines().length;
        },
        getLine: (i) => (i < lines().length ? { translateToString: () => lines()[i] } : undefined),
      },
      active: { getLine: (i) => (i < lines().length ? { translateToString: () => lines()[i] } : undefined) },
    };
    this.options = options;
    terminalInstances.push(this);
  }
  loadAddon() {}
  registerLinkProvider(provider: FakeTerminal['linkProviders'][number]) {
    this.linkProviders.push(provider);
    return { dispose: () => terminalCalls.push(['dispose links']) };
  }
  open(el: HTMLElement) {
    terminalCalls.push(['open', el.className]);
  }
  write(s: string) {
    this.written.push(s);
  }
  focus() {
    this.focused++;
  }
  onData(cb: (d: string) => void) {
    this.data = cb;
    return { dispose: () => terminalCalls.push(['dispose data']) };
  }
  onResize(cb: (r: { rows: number; cols: number }) => void) {
    this.resize = cb;
    return { dispose: () => terminalCalls.push(['dispose resize']) };
  }
  dispose() {
    this.disposed = true;
  }
}
