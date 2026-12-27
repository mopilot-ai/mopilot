// window.native.labs: Settings > Labs' list and the switch (electron/app/labs.cjs).
const { invoke } = require('./spec.cjs');

module.exports = {
  list: invoke('labs:list'),
  set: invoke('labs:set', 2),
};
