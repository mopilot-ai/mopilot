// The `widgets` phone target: the "Needs you" and Usage widgets, and the notification extension's record for them. Off unless MOPILOT_PHONE_WIDGETS=1.
module.exports = {
  name: 'widgets',
  env: 'MOPILOT_PHONE_WIDGETS',
  plugins: (/** @type {Record<string, unknown>} */ ids) => [['./plugins/withStatusWidgets', ids]],
};
