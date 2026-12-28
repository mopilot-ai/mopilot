// DEV ONLY: the `unread-chat` scenario: a chat whose history the Mac cannot read for now, as one of 2.4 GB was (#6649, #6659): its reads never answer, or fail with the Mac's own words, until the scenario says it can be read.

/** What a Mac says of a chat it gave up reading (electron/app/chromePanelHistory.cjs), and of one it has no memory for (electron/platform/claudeTurnsWorker.cjs). */
const TOO_LONG = 'Reading this chat took too long. Try again.';
const TOO_LARGE = 'This chat is too large to read';

/** `seconds`: when a read fails, or (`late`) is answered. @typedef {{ id: string, mode: 'never' | 'fail' | 'late' | 'large' | 'ok', seconds: number, reads: number, waiting: Set<() => void> }} Held */

/** What each read of the chat goes through first. @param {Held} held */
async function holdRead(held) {
  held.reads++;
  const { mode, seconds, waiting } = held;
  if (mode === 'ok') return;
  if (mode === 'large') throw new Error(TOO_LARGE);
  await new Promise((resolve, reject) => {
    const go = () => (waiting.delete(go), resolve(undefined));
    waiting.add(go);
    if (mode === 'late') setTimeout(go, seconds * 1000).unref?.();
    else if (mode === 'fail') setTimeout(() => waiting.delete(go) && reject(new Error(TOO_LONG)), seconds * 1000).unref?.();
  });
}

/** @param {Held} held */
const said = ({ mode, seconds }) =>
  ({
    never: 'its reads never answer',
    fail: `its reads fail after ${seconds} s`,
    late: `its reads are answered after ${seconds} s`,
    large: 'it is too large to read',
    ok: 'can be read',
  })[mode];

/** @param {ReturnType<typeof import('./fakeApp.mjs').createFakeApp>} app @param {(name: string, prompt: string, harness?: string) => any} chatFor @param {(text: string | undefined, fallback: number, max: number) => number} toNumber */
export function unreadScenario(app, chatFor, toNumber) {
  /** @type {Held | null} */
  let held = null;
  return {
    usage: 'unread-chat [never|<seconds>|late [seconds]|large|ok|count]',
    about:
      'a chat whose history cannot be read: reads never answer, or fail after that many seconds with the Mac’s own words. Of the same chat from then on: `late` answers each read after so many seconds, `large` fails it at once for want of memory, `ok` answers those that wait and all after them, `count` says how often the chat was read',
    run(/** @type {string[]} */ args) {
      const [asked = 'never', after] = args;
      if (held && asked === 'count') return `chat ${held.id}: read ${held.reads} times`;
      const same = ['ok', 'late', 'large'].includes(asked);
      // a chat of its own for those that hide it: a phone keeps the rows of one that it has read
      if (!held || !same) {
        for (const go of [...(held?.waiting ?? [])]) go();
        const chat = chatFor('unread chat', 'What is in the log?');
        app.row(chat, 'assistant', 'The log is empty.');
        /** @type {Held} */
        const own = { id: chat.id, mode: 'ok', seconds: 0, reads: 0, waiting: new Set() };
        // on the chat itself, not around the app's reads: the service has its own copy of those
        chat.beforeRead = () => holdRead(own);
        held = own;
      }
      const mode = /** @type {Held['mode']} */ (same || asked === 'never' ? asked : 'fail');
      Object.assign(held, { mode, seconds: mode === 'late' ? toNumber(after, 6, 600) : mode === 'fail' ? toNumber(asked, 30, 600) : 0 });
      if (mode === 'ok') for (const go of [...held.waiting]) go();
      return `chat ${held.id}: ${said(held)}`;
    },
  };
}
