// How the extension's pages (the settings page, the side panel) follow the connection: one question to the background with a time limit, asked again while the state may change, and the way out when nobody ever answers.
//
// Chrome can keep a page's question for good, with neither an answer nor an error. An extension that is updated, or
// turned off and on, gets its new background while the old one is still being removed. When Chrome then fails to
// register the new one, the extension stays enabled with no background at all, and every message to it waits in a queue
// until the extension is turned off (Chromium's ServiceWorkerTaskQueue::DidRegisterServiceWorker, crbug.com/529976577).
// A page that waited for its answer stayed blank (#6502). Asking again is enough while the background is only late. One
// that never started can be helped by the page alone, since nothing else of the extension runs: it offers to start the
// extension again, which ends that queue. A late answer still counts: a slow background is no missing one.

/** How long the page waits for how the connection is before it asks again: the background knows from memory and its storage (0.2 s on a busy machine). */
export const ANSWER_MS = 1_000;
/** How soon a question nobody answered is asked again, and how soon after a press the page asks, whatever comes of it. */
export const ASK_AGAIN_MS = 1_000;
/** This many questions in a row without an answer (up to ten seconds): the background didn't start. Chrome tries for about two. */
export const UNANSWERED_MAX = 5;
/** Where a page that starts the extension again leaves its address, for the new background to open it. */
const REOPEN = 'reopenPage';
/** How long that note holds: the new background starts at once, and after one that failed too no page may open weeks later. */
const REOPEN_MS = 60_000;

/**
 * One question to the background; rejects after `ms` without an answer, as it does when Chrome refuses it. An answer
 * that comes after that goes to `late`; a refusal then says nothing new.
 * @param {any} g the page's window: chrome, and its timers, which Chrome takes only when called on it
 * @param {object} message @param {number} ms @param {(answer: any) => void} [late]
 * @returns {Promise<any>}
 */
export function askWithin(g, message, ms, late) {
  return new Promise((resolve, reject) => {
    let waiting = true;
    const timer = g.setTimeout(() => {
      waiting = false;
      reject(new Error("MoPilot's background didn't answer."));
    }, ms);
    (async () => g.chrome.runtime.sendMessage(message))().then(
      (answer) => {
        g.clearTimeout(timer);
        if (waiting) resolve(answer);
        else late?.(answer);
      },
      (error) => {
        g.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** What an answer is about: a retry while MoPilot is away passes through connecting, which is no news; that it starts, or asks the user, is. */
function about(/** @type {any} */ answer) {
  const { status, asking, starting } = answer ?? {};
  if (status === 'connected') return status;
  return asking ? 'asking' : starting ? 'starting' : status === 'connecting' ? 'offline' : status;
}

/** A page's questions for the connection's status, the presses that may change it, and when the next question goes. */
export class StatusFollow {
  /**
   * @param {any} g the page's window
   * @param {(answer: any) => void} show draws an answer (undefined: none yet) and says when to ask again (`next`)
   */
  constructor(g, show) {
    this.g = g;
    this.show = show;
    /** @type {any} */
    this.timer = null;
    /** the page shows a state: it stays there while a question goes unanswered */
    this.drawn = false;
    this.asked = 0;
    /** the answers to the questions up to this one are no longer drawn */
    this.retired = 0;
    this.answered = 0;
    /** questions in a row without an answer; those asked side by side count once */
    this.unanswered = 0;
    /** @type {any} the answer whose error shows (`press`) */
    this.failed = null;
    /** the presses so far */
    this.pressed = 0;
  }

  /** A state was drawn: asks again in `ms`, or not by itself (0), unless the last question is still without an answer. */
  next(/** @type {number} */ ms) {
    this.drawn = true;
    this.askIn(this.unanswered ? ms || ASK_AGAIN_MS : ms);
  }

  /**
   * A press (or MoPilot's own request to connect), whose answer may take MoPilot a while: the page asks for the status a
   * second later whatever comes of it, so a press Chrome refuses, or never answers, isn't the page's last question. An
   * error it comes to stays (`shown`); what an earlier press comes to after the next one says nothing any more. `read`
   * takes out of the answer what the page says elsewhere.
   */
  press(/** @type {object} */ message, /** @type {(answer: any) => any} */ read = (answer) => answer) {
    const own = ++this.pressed;
    this.failed = null;
    this.askIn(ASK_AGAIN_MS);
    return (async () => this.g.chrome.runtime.sendMessage(message))().then(
      (came) => {
        if (own !== this.pressed) return;
        const answer = read(came);
        if (answer?.error) {
          this.failed = answer;
          // an answer still on its way is from before
          this.retired = this.asked;
        }
        this.show(answer);
      },
      (error) => console.warn("MoPilot: couldn't ask its background:", error),
    );
  }

  /** An answer as the page shows it: with the error a press came to, until the next press or until the connection changes (the user did what it says). */
  shown(/** @type {any} */ answer) {
    if (about(answer) !== about(this.failed)) this.failed = null;
    return this.failed ? { error: this.failed.error, ...answer } : answer;
  }

  /** Asks in `ms` instead of whenever it would have (0: not by itself). */
  askIn(/** @type {number} */ ms) {
    this.g.clearTimeout(this.timer);
    this.timer = ms ? this.g.setTimeout(() => void this.ask(), ms) : null;
  }

  /**
   * Asks how the connection is. Its answer is drawn whenever it comes; without one in time, what shows stays and the
   * page asks again, and several in a row without one mean that the background didn't start.
   */
  async ask() {
    const question = ++this.asked;
    const { answered, unanswered } = this;
    const came = (/** @type {any} */ answer) => this.#came(question, answer);
    // the page's first question has the background try MoPilot now, as a press does: its last try may be half a minute old
    const message = { type: 'status', ...(question === 1 && !this.pressed ? { fresh: true } : {}) };
    const answer = await askWithin(this.g, message, ANSWER_MS, came).catch((error) =>
      console.warn("MoPilot: couldn't ask its background:", error),
    );
    if (came(answer)) return;
    // the background answered another question since this one was asked: it is there
    if (this.answered === answered) this.unanswered = Math.max(this.unanswered, unanswered + 1);
    if (question <= this.retired) return;
    if (this.unanswered >= UNANSWERED_MAX) this.show({ status: 'stopped' });
    else if (this.drawn) this.askIn(ASK_AGAIN_MS);
    else this.show(undefined);
  }

  /** Whether that was an answer; draws it unless one to a newer question was drawn. */
  #came(/** @type {number} */ question, /** @type {any} */ answer) {
    if (!answer?.status) return false;
    this.answered++;
    this.unanswered = 0;
    if (question > this.retired) {
      this.retired = question;
      this.show(answer);
    }
    return true;
  }
}

/**
 * Restart extension, pressed on a page: Chrome closes the extension's pages with it, so the new background opens the
 * settings page again (reopenPage).
 * @param {any} chrome @param {string} [hash] the settings page's own, to open it as it was
 */
export async function restartExtension(chrome, hash = '') {
  await chrome.storage.local
    .set({ [REOPEN]: { hash, at: Date.now() } })
    .catch((/** @type {unknown} */ error) => console.warn("MoPilot: couldn't keep its page to open again:", error));
  chrome.runtime.reload();
}

/**
 * Opens the settings page again after a page restarted the extension (background.mjs, as it starts).
 * @param {any} chrome @param {(url: string) => Promise<unknown>} open
 */
export async function reopenPage(chrome, open) {
  const note = (await chrome.storage.local.get(REOPEN))?.[REOPEN];
  if (!note) return;
  await chrome.storage.local.remove(REOPEN);
  if (Date.now() - note.at < REOPEN_MS) await open(chrome.runtime.getURL(`options.html${note.hash}`));
}
