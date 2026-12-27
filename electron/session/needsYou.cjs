// "Needs you" for a hand-off only the user finishes (a tab held for a sign-in in either browser, an open login sheet): the same notification
// an approval raises (one per hold, through the chat's controller, so the Notifications setting, quiet hours, "the chat is in front" and the
// phone's push all apply), withdrawn when the hold ends. Everything else that lists the chats waiting for the user (the attention feed, the
// phone's Live Activity) follows the same holds, since a hold outlives its turn and the turn looks finished. Only the site's host is named.
const { noteIgnored } = require('../ignored.cjs');

/** @typedef {{ site: string, credential?: boolean, title?: string, step?: string }} Hold the site's host, whether its page asks for a credential, and the words of a hold that is not a sign-in (the agent asks for a tab) */
/** @typedef {(chatId: string, step: string | null) => void} Follower told what the chat's newest hold asks for, or null once it holds nothing */

/** @type {WeakMap<object, { chats: Map<string, Map<string, Hold>>, followers: Set<Follower> }>} per app (its live services): each chat's open holds by key, and who follows them */
const apps = new WeakMap();

/** @param {any} live */
function appOf(live) {
  let app = apps.get(live);
  if (!app) apps.set(live, (app = { chats: new Map(), followers: new Set() }));
  return app;
}

/** The notification's title. @param {Hold} hold */
const titleOf = (hold) => hold.title ?? (hold.credential ? `Sign in to ${hold.site}` : `Your turn on ${hold.site}`);
/** What the user has to do, after the words "Your turn" (the strip above the composer says the same). @param {Hold} hold */
const stepOf = (hold) => hold.step ?? (hold.credential ? `Sign in to ${hold.site}` : `Finish the step on ${hold.site}`);

/** @param {any} live @param {string} chatId */
function tell(live, chatId) {
  const { chats, followers } = appOf(live);
  const newest = [...(chats.get(chatId)?.values() ?? [])].at(-1);
  for (const follower of followers)
    try {
      follower(chatId, newest ? stepOf(newest) : null);
    } catch (error) {
      // a list that fails to redraw must not keep the tab from being handed over or back
      noteIgnored("tell a list about a chat's hand-off", error);
    }
}

/**
 * Follow the app's holds. @param {any} live @param {Follower} follower
 * @returns {() => void} stops following
 */
function onHold(live, follower) {
  const { followers } = appOf(live);
  followers.add(follower);
  return () => void followers.delete(follower);
}

/**
 * A hold began: tell the user once. A key already held says nothing again.
 * @param {any} live main's services (the controller says it)
 * @param {string} chatId
 * @param {string} key the hold's own id (the phone's waiting card id: `mac-signin:<tab>` or `mac-login:<sheet>`)
 * @param {Hold} hold
 */
function raiseNeed(live, chatId, key, hold) {
  if (!live) return false;
  const { chats } = appOf(live);
  const held = chats.get(chatId) ?? new Map();
  if (held.has(key)) return false;
  chats.set(chatId, held.set(key, hold));
  tell(live, chatId);
  live.controller?.say?.('approval', chatId, { title: titleOf(hold), body: live.controller.chatTitle?.(chatId) || '', cardId: key });
  return true;
}

/**
 * A hold ended: withdraw the notification once the chat holds nothing else and no approval waits on it (the notice is the chat's one).
 * @param {any} live
 * @param {string} chatId
 * @param {string} key
 */
function settleNeed(live, chatId, key) {
  if (!live) return false;
  const { chats } = appOf(live);
  const held = chats.get(chatId);
  if (!held?.delete(key)) return false;
  if (!held.size) chats.delete(chatId);
  tell(live, chatId);
  if (!held.size && !live.controller?.state?.get?.(chatId)?.approvals?.length) live.controller?.settled?.(chatId);
  return true;
}

/**
 * Whether the chat still holds something for the user: its approvals settling (a turn's end or start) must not withdraw this notice.
 * @param {any} live
 * @param {string} chatId
 */
const needsOpen = (live, chatId) => appOf(live).chats.has(chatId);

/**
 * The login sheets' change hook with the notification added: each sheet that opens raises one, each that closes withdraws it.
 * @param {any} live
 * @param {(list: any[]) => void} next what the sheets' change did before (the window's list)
 * @returns {(list: any[]) => void}
 */
function sheetNeeds(live, next) {
  /** @type {Map<string, string>} sheet id -> its chat */
  const open = new Map();
  return (list) => {
    const now = new Map(list.map((v) => [String(v.id), v]));
    for (const [id, chatId] of open)
      if (!now.has(id)) {
        open.delete(id);
        settleNeed(live, chatId, `mac-login:${id}`);
      }
    for (const [id, view] of now)
      if (!open.has(id)) {
        open.set(id, view.chatId);
        raiseNeed(live, view.chatId, `mac-login:${id}`, { site: new URL(view.origin).host, credential: true });
      }
    next(list);
  };
}

module.exports = { needsOpen, onHold, raiseNeed, settleNeed, sheetNeeds };
