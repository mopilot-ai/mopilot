// Wires the saved secrets (platform/secretVault.cjs): the request_secret tool and its cards, a send's claim and decline,
// and the files that go with an archived or deleted chat and after 24 hours.
'use strict';
const path = require('node:path');
const { createSecretVault } = require('../platform/secretVault.cjs');
const { secrets } = require('../platform/ports/secrets.cjs');
const { ownerOf } = require('../platform/segmentOwner.cjs');
const { hostOfChat } = require('../host/wiring.cjs');
const { LOCAL_HOST_ID } = require('../host/ownership.cjs');
const { createSecretRequests } = require('../session/secretRequests.cjs');
const { registerSecretTools } = require('../capabilities/tools/secretTools.cjs');
const { addHook } = require('../session/hookChain.cjs');
const { noteIgnored } = require('../ignored.cjs');
const { redactor } = require('../../shared/secretRedact.cjs');
const { handedOver } = require('../../shared/secretShape.mjs');

const SWEEP_EVERY_MS = 600_000;
/**
 * Tools that type, click or run with what they are given, here, on a paired computer or by replaying a routine, and those of
 * other MCP servers (gateway/tools.cjs), which do their own work with it.
 */
const ACTS =
  /^(?:android_emulator|browser|chrome|computer|desktop|ios_simulator|mcp|sage_browser)_|^(?:remote_computer_call|routine_run|run_in_terminal|this_mac_control)$/;
/** The tool that tells a chat's own agent where its secret is. Any other of MoPilot's may answer with what another chat says. */
const GIVES_PATH = 'request_secret';

const hidePaths = (/** @type {any} */ out) =>
  Array.isArray(out?.content)
    ? { ...out, content: out.content.map((/** @type {any} */ b) => (b.text ? { ...b, text: handedOver(b.text) } : b)) }
    : out;

/** A secrets step that fails (the keychain is away) never fails the send, the archive or the delete it rides on. */
const quietly = (/** @type {string} */ what, /** @type {() => unknown} */ run) => {
  try {
    run();
  } catch (error) {
    noteIgnored(what, error);
  }
};

/**
 * @param {object} o
 * @param {any} o.live main's late-bound services: sets `secrets`, which ipc/secrets.cjs answers from
 * @param {string} o.userData
 * @param {typeof globalThis.setInterval} [o.every]
 */
function wireSecrets({ live, userData, every = setInterval }) {
  const vault = createSecretVault({ root: () => path.join(userData, 'secrets'), safe: () => secrets.safeStorage() });
  const requests = createSecretRequests({
    vault,
    broker: () => live.computerUse?.broker,
    harnessOf: (chatId) => live.controller.ref(chatId).kind,
  });
  const sweep = () => quietly('age out saved secrets', () => vault.sweep());
  // the values are read before any history is drawn, so an old transcript that printed one is redacted
  quietly('read the saved secrets', () => vault.load());
  sweep();
  every(sweep, SWEEP_EVERY_MS)?.unref?.();
  // what an agent hands a MoPilot tool to keep or show (a message to another chat, a title, a notification) carries no
  // saved value and no way to a secret's file either: any of them may be read by another agent (a task's prompt, a bot's
  // work, a note). A tool that acts on a page, an app or a terminal gets what the agent wrote, which it needs
  const registry = live.capabilities;
  if (registry) {
    // the class's own is looked up at every call: what a journey puts in its place later, to hold an answer, runs too
    const own = Object.hasOwn(registry, 'invoke') ? registry.invoke : null;
    const invoke = (/** @type {any[]} */ ...args) => (own ?? Object.getPrototypeOf(registry).invoke).apply(registry, args);
    registry.invoke = (
      /** @type {string} */ chatId,
      /** @type {string} */ segment,
      /** @type {string} */ tool,
      /** @type {any} */ args,
      /** @type {any} */ o,
    ) => {
      if (ACTS.test(tool)) return invoke(chatId, segment, tool, args, o);
      const out = invoke(chatId, segment, tool, handedOver(redactor.value(args)), o);
      return tool === GIVES_PATH ? out : Promise.resolve(out).then(hidePaths);
    };
    registerSecretTools(registry, {
      owner: (ctx) => ownerOf(live.chats?.records, ctx),
      onMachine: (chatId) => hostOfChat(live, chatId) !== LOCAL_HOST_ID,
      requests,
    });
  }
  // a controller with no send has no message to watch
  const send = live.controller.send?.bind(live.controller);
  if (send)
    live.controller.send = (/** @type {string} */ chatId, /** @type {any} */ item, /** @type {any[]} */ ...rest) => {
      // only the person's own message answers a card: a scheduled run, a peer's, a side session's or one the app wrote does not
      const person = item?.opts?.human === true && !item.peer && !item.sideSession && !item.authored;
      quietly('take a message into its secrets', () => {
        if (person) requests.declinePending(chatId);
        vault.claim(chatId, String(item?.text ?? ''));
      });
      return send(chatId, item, ...rest);
    };
  addHook(live.controller, 'onStarting', (/** @type {{ chatId: string }} */ start) => requests.turnStarted(start.chatId));
  addHook(live.chats, 'onChange', (/** @type {string} */ chatId, /** @type {any} */ view) => {
    if (typeof view?.meta?.archived === 'number') quietly("remove an archived chat's secret files", () => vault.chatArchived(chatId));
  });
  addHook(live.chatDeletion, 'onDeleted', (/** @type {{ chatId: string }} */ receipt) =>
    quietly("remove a deleted chat's secrets", () => vault.chatDeleted(receipt.chatId)),
  );
  live.secrets = { vault, requests };
  return live.secrets;
}

module.exports = { wireSecrets };
