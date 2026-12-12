// The phone's network module has no native side here: it reports nothing and listening costs nothing.
export default { configure: () => {}, addEventListener: () => () => {} };
