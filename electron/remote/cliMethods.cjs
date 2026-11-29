// What the `mopilot` command line may ask of the remote service (electron/remote/service.cjs permits its client only these; electron/cli/policy.cjs builds each request's params).
//
// The chat list and the user's own chat actions, as the sidebar offers them. Never a card's answer, a permission, an
// account, a harness switch or a device: a script acts as the user does at the sidebar, and every approval a chat then
// asks still waits for the user in the app.
const CLI_METHODS = Object.freeze(new Set(['chats.recent', 'chat.start', 'chat.send', 'chat.stop', 'chats.archive', 'chat.open']));

module.exports = { CLI_METHODS };
