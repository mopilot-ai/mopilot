// The chats this chat started, as the chat route knows them from the list: each by name with its state and the group it stands in, for the header's menu.
import { createContext } from 'react';

/** Where a sub-chat stands, for the groups of the header menu's list. */
export type SubchatGroup = 'needsInput' | 'working' | 'stopped' | 'done';
/** `group` is absent while its state is not known (the list is the last one read). */
export type SubsessionRow = { id: string; title: string; state: string; waiting: boolean; group?: SubchatGroup };

/** The open chat's sub-chats; none where the list says nothing. */
export const SubsessionsContext = createContext<readonly SubsessionRow[]>([]);
