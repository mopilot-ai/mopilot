// The wire declaration of `chat.setMode` and `chat.setConfigOption` (feature `acpModes`): the owner's epoch and the key make a resend safe, as for every chat write.
import { ACP_MODES_FEATURE, modeParsers } from '../chatModes.mjs';

/** @param {{ effect: (p: any) => object, bad: (message: string) => Error }} kit */
export default (kit) => {
  const parsers = modeParsers(kit);
  const requires = ['epoch', 'dedupe', 'family', ACP_MODES_FEATURE];
  return {
    features: [ACP_MODES_FEATURE],
    methods: {
      'chat.setMode': { access: 'paired', requires, parse: parsers['chat.setMode'] },
      'chat.setConfigOption': { access: 'paired', requires, parse: parsers['chat.setConfigOption'] },
    },
  };
};
