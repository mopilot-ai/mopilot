// What an agent may link to an item, checked kind by kind so no link points at nothing: a session must be a chat this app knows (an agent's own subagent has an id no chat here has), a pull request an https pull request URL, a URL http or https, an automation an open wait of the bot. The refusal says what to do instead. No Electron imports.

const PULL_REQUEST = /^https:\/\/[^/\s]+\/\S+\/(?:pull|merge_requests)\/\d+(?:[/?#]\S*)?$/;

const refuse = (message) => Object.assign(new Error(message), { code: 'bad_link' });

/** @param {string} text */
const isWebUrl = (text) => {
  try {
    return ['http:', 'https:'].includes(new URL(text).protocol);
  } catch {
    return false;
  }
};

/**
 * Throws a refusal the agent can act on, or returns when the link is real.
 * @param {{ kind: string, ref: string, botId: string, chats: any, waits: any }} o
 */
function checkLink({ kind, ref, botId, chats, waits }) {
  if (kind === 'session' && !(chats.records?.has(ref) && !chats.isDeleted?.(ref)))
    throw refuse(`${ref} is not a chat here. Start the worker with bot_worker_start; it is linked for you.`);
  if (kind === 'pr' && !PULL_REQUEST.test(ref))
    throw refuse('A pull request is its full https URL, such as https://github.com/owner/repo/pull/12.');
  if (kind === 'url' && !isWebUrl(ref)) throw refuse('A URL starts with http:// or https://.');
  if (kind === 'automation') {
    const wait = waits.get(ref);
    if (!wait || wait.botId !== botId || wait.status !== 'open')
      throw refuse('An automation is one of your open waits; give its id from bot_wait_list.');
  }
}

module.exports = { checkLink };
