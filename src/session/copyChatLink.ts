// Copy chat link: puts the chat's mopilot://chat/<id> link on the clipboard. Opening it only shows the chat (src/session/chatLink.ts).
import { chatLink } from '../lib/deepLink';
import { copyText } from './clipboard';

export const copyChatLink = (id: string) => copyText(chatLink(id), 'Copied chat link');
