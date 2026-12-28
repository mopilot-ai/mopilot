// DEV ONLY: the `permission-chat` scenario: a chat whose permission menu is the app's own (electron/app/chromePanelPermission.cjs), so a pick on the phone waits for the turn's end or for the next message as it does on a Mac (#6704).
import { createRequire } from 'node:module';
const { createPanelPermission } = createRequire(import.meta.url)('../../electron/app/chromePanelPermission.cjs');

/** What Claude Code calls each permission in the first message of a turn; Codex takes the app's own names, as the turn is handed over. */
const CLAUDE = { 'read-only': 'dontAsk', default: 'default', 'auto-review': 'auto', 'full-access': 'bypassPermissions' };
/** How long after a turn began Claude Code names its mode. */
const SAYS_ITS_MODE_MS = 700;

/** @typedef {keyof typeof CLAUDE} Permission */

/** @param {ReturnType<typeof import('./fakeApp.mjs').createFakeApp>} app @param {(name: string, prompt: string, harness?: string) => any} chatFor */
export function permissionScenario(app, chatFor) {
  /** Ends the turn of the chat made last. @type {() => void} */
  let end = () => undefined;
  /** The chat made last. @type {string | null} */
  let last = null;
  return {
    usage: 'permission-chat [codex|full|claude|end|mac]',
    about:
      'a chat with the app’s own permission menu. `codex`: its turn runs in Approve for me until `end`; `full`: the same in Full access, as set on the Mac; `claude`: it is idle, and its next message takes the pick; `mac`: Full access is picked for it on the Mac, and a message sent there',
    run(/** @type {string[]} */ [kind = 'codex']) {
      if (kind === 'end') return end(), 'the turn ends';
      if (kind === 'mac') {
        if (!last) throw new Error('Make a chat first: run permission-chat claude');
        void app.ops.permit({ chatId: last, value: 'full-access' });
        void app.ops.send({ chatId: last, text: 'And the tax?' });
        return `chat ${last}: Full access picked on the Mac, and a message sent there`;
      }
      if (!['codex', 'full', 'claude'].includes(kind)) throw new Error('Say codex, full, claude, end or mac.');
      const family = kind === 'claude' ? 'claude' : 'codex';
      /** @type {Permission} */
      const first = kind === 'full' ? 'full-access' : 'auto-review';
      const { state } = app.ops;
      const chat = chatFor('permission', 'What does the pricing code do?', family);
      last = chat.id;
      const rule = (/** @type {string | undefined} */ picked) =>
        createPanelPermission({
          live: {
            controller: { state },
            chats: { records: new Map([[chat.id, { meta: { config: { permission: picked ?? first } } }]]) },
          },
          prefs: () => ({ permission: first }),
          onMachine: () => false,
        }).menu(family, undefined, chat.id);
      const runsIn = (/** @type {Permission} */ id) => void state.patch(chat.id, { permission: family === 'claude' ? CLAUDE[id] : id });
      // on the chat itself, as the unread chat's hold is: the service has its own copy of the app's calls
      chat.permissionMenu = rule;
      chat.begins = (/** @type {Permission} */ picked = first) => {
        if (family === 'codex') runsIn(picked);
        else setTimeout(() => runsIn(picked), SAYS_ITS_MODE_MS).unref?.();
      };
      if (family === 'claude') {
        app.row(chat, 'assistant', 'It adds the prices up.');
        runsIn(first);
        return `chat ${chat.id}: idle on Claude Code, in ${first}`;
      }
      void app.enqueue(chat, async (t) => {
        await t.say('I am reading the pricing code.');
        const command = t.start('sed -n 1,80p src/price.ts');
        await new Promise((resolve) => {
          end = () => resolve(undefined);
          t.signal.addEventListener('abort', end);
        });
        t.finish(command, 'export const total = …');
        await t.say('It adds the prices up.');
      });
      return `chat ${chat.id}: its turn runs in ${first} until permission-chat end`;
    },
  };
}
