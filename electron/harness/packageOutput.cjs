// Foreground package commands share the quiet ChildProcess owner and expose a read-only log instead of authorizing signals from a PTY PID.

/** The width a progress bar is drawn for when the view's is not known: narrower than any install view whose width the renderer could not measure (a curl bar is 79 wide by default). */
const DEFAULT_COLUMNS = 40;

/**
 * The environment a package command draws its progress for. Over a pipe there is no terminal to ask, so a tool (curl's
 * `-#` bar, npm, brew) assumes 79 columns and pads every update to them; in a narrower log view each `\r` update then
 * wraps and the bars stack up as lines. COLUMNS (which they read) keeps each update inside one row.
 * @param {Record<string, string> | undefined} env
 * @param {number | undefined} cols the view's width when it is known
 */
function withColumns(env, cols) {
  const width = typeof cols === 'number' && Number.isInteger(cols) && cols > 20 ? Math.min(cols - 1, 79) : DEFAULT_COLUMNS;
  return { ...env, COLUMNS: String(width) };
}

/** The manager's foreground output adapter; `quiet` still controls presentation and Update all visibility. */
function packageOutput(spawn) {
  const running = new Map();
  return {
    spawn(id, opts, handlers) {
      if (running.has(id)) throw new Error('This package command is still retiring.');
      const entry = { handle: null };
      running.set(id, entry);
      try {
        entry.handle = spawn(
          opts.command,
          { cwd: opts.cwd, env: withColumns(opts.env, opts.cols) },
          {
            onData: handlers.onData,
            onStopping: handlers.onStopping,
            onExit(event) {
              if (running.get(id) === entry) running.delete(id);
              handlers.onExit(event);
            },
          },
        );
      } catch (error) {
        if (running.get(id) === entry) running.delete(id);
        throw error;
      }
    },
    kill(id) {
      running.get(id)?.handle?.kill();
    },
    // Automatic package commands are noninteractive; the UI labels their shared view as read-only output.
    write() {
      /* Package commands have closed stdin; the UI exposes their read-only log. */
    },
    resize() {
      /* Pipes have no terminal dimensions. */
    },
  };
}

module.exports = { packageOutput, withColumns, DEFAULT_COLUMNS };
