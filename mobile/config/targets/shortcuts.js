// The `shortcuts` phone target: the App Intents "Send to chat" and "What needs me" in the app. Off unless MOPILOT_PHONE_SHORTCUTS=1; it needs the share target, whose inbox and chat list "Send to chat" uses.
module.exports = {
  name: 'shortcuts',
  env: 'MOPILOT_PHONE_SHORTCUTS',
  plugins: (/** @type {Record<string, unknown>} */ ids, /** @type {Record<string, string | undefined>} */ env) => {
    // refused rather than built without a way to send: a shortcut that saves into an inbox nothing reads would lose messages
    if ((env.MOPILOT_PHONE_SHARE ?? '').trim() !== '1') throw new Error('MOPILOT_PHONE_SHORTCUTS=1 needs MOPILOT_PHONE_SHARE=1.');
    return [['./plugins/withShortcuts', ids]];
  },
};
