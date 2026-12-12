// The `share` phone target: the iOS share extension "Send to MoPilot". Off unless MOPILOT_PHONE_SHARE=1, so no store build carries it before it is switched on.
module.exports = {
  name: 'share',
  env: 'MOPILOT_PHONE_SHARE',
  plugins: (/** @type {Record<string, unknown>} */ ids) => [['./plugins/withShareExtension', ids]],
};
