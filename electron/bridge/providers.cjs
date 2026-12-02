// window.native.providers: a basic harness's own providers, listed and connected without a terminal (electron/app/ipc/providers.cjs).
const { call } = require('./spec.cjs');

module.exports = {
  catalog: call('providers:catalog'),
  list: call('providers:list'),
  logo: call('providers:logo'),
  setKey: call('providers:setKey'),
  disconnect: call('providers:disconnect'),
  signIn: call('providers:signIn'),
  finishSignIn: call('providers:finishSignIn'),
};
