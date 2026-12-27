// The wire methods that list and stop the servers a chat on a Host started (../chatServers.mjs): an older Host has none and is asked nothing.
import { CHAT_SERVERS_FEATURE, CHAT_SERVERS_METHOD, CHAT_SERVER_STOP_METHOD, chatServerParsers } from '../chatServers.mjs';

/** @param {{ bad: (message: string) => Error }} kit */
export default ({ bad }) => {
  const parse = chatServerParsers(bad);
  return {
    features: [CHAT_SERVERS_FEATURE],
    methods: Object.fromEntries(
      [CHAT_SERVERS_METHOD, CHAT_SERVER_STOP_METHOD].map((m) => [
        m,
        { access: 'paired', requires: [CHAT_SERVERS_FEATURE], parse: parse[m] },
      ]),
    ),
  };
};
