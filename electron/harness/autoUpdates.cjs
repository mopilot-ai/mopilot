// "Update by itself": the agents the person chose it for are updated while none of their chats runs, one at a time,
// once per version. What may be updated, and how, is HarnessUpdates' own answer (electron/harness/harnessUpdates.cjs).

const RETRY_MS = 2_000;

/** @typedef {InstanceType<typeof import('./harnessUpdates.cjs').HarnessUpdates>} HarnessUpdates */

class AutoUpdates {
  /** @param {HarnessUpdates} updates */
  constructor(updates) {
    this.updates = updates;
    this.kinds = new Set();
    /** kinds shown as waiting for their chats */
    this.held = new Set();
    /** @type {Map<string, string | null>} the version last tried or declined per kind */
    this.tried = new Map();
    this.timer = undefined;
  }

  /** The agents set to "Update by itself". */
  choose(kinds) {
    const next = new Set(kinds);
    // an agent set to something else and back is tried again, a cancelled or failed version included
    for (const kind of this.kinds) if (!next.has(kind)) this.tried.delete(kind);
    this.kinds = next;
    for (const kind of this.held) if (!this.kinds.has(kind)) this.release(kind);
    this.step();
  }

  release(kind) {
    this.held.delete(kind);
    this.updates.set(kind, { state: 'idle', waitingFor: 0 });
  }

  /** The person cancels a wait this started: this version is left alone. */
  cancel(kind) {
    if (!this.held.has(kind)) return false;
    this.tried.set(kind, this.updates.infos.get(kind)?.latest ?? null);
    this.release(kind);
    return true;
  }

  /** Starts the next update that may run now; looks again while one has to wait. */
  step() {
    const u = this.updates;
    u.o.timers.clearTimeout(this.timer);
    // an update under way calls this again when it ends
    if (u.o.runs.closed || u.pending.size || u.all?.running) return;
    let later = false;
    for (const kind of this.kinds) {
      const info = u.infos.get(kind);
      const m = u.methods.get(kind);
      // `updatable` is a newer version that works, from an install MoPilot can name, without admin rights
      if (!info?.updatable || !m?.argv || u.waits.has(kind) || this.tried.get(kind) === info.latest) {
        if (this.held.has(kind)) this.release(kind);
        continue;
      }
      const chats = u.o.busyChats(kind).length;
      if (chats) {
        this.held.add(kind);
        u.set(kind, { state: 'waiting', waitingFor: chats });
        later = true;
        continue;
      }
      const r = u.launch(kind, m, info, true);
      if (r.ok) {
        this.tried.set(kind, info.latest);
        return;
      }
      if (this.held.has(kind)) this.release(kind);
      // another install or sign-in holds the terminal
      if (r.error === 'busy') later = true;
      else {
        // it can't be started: said once, not tried again every two seconds
        this.tried.set(kind, info.latest);
        u.failedStart(kind, r);
      }
    }
    if (!later) return;
    this.timer = u.o.timers.setTimeout(() => this.step(), RETRY_MS);
  }
}

module.exports = { AutoUpdates };
