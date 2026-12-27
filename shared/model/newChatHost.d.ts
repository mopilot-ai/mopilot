// Where an unsent new chat is set to run (part of AppState), and who chose it.

export type NewChatHostPick = {
  id: string;
  name: string;
  path: string;
  /** Registration that owns the checkout picked from a project row. */
  scope?: string;
  /** Set from preferences rather than picked in this draft, so the first resolved registry list can confirm the device is still registered. */
  remembered?: true;
  /** the Settings default was found able to take a chat: a machine that reads away later leaves the draft where it is */
  settled?: true;
  /** the person's own pick, saved over a restart: checked against the registry like a remembered one, never given up for being away */
  restored?: true;
  /** the agent picked for this folder; unset: the saved default */
  agent?: string;
  permission?: import('../host/permissions.mjs').HostPermissionPick;
  selection?: import('../host/models.mjs').HostModelPick;
  /** what the next new chat targeted before a machine was picked (newChatProjectId, newChatCwd): picking This Mac goes back to it */
  before?: { projectId: string | null; cwd: string | null };
};

/** The window's state of it. */
export interface NewChatRunOn {
  /** a folder on a remote machine picked for the next new chat; newChatHostPick says when it still applies */
  newChatHost: NewChatHostPick | null;
  /** the person picked This Mac in Run on for this draft, which Settings' default machine doesn't undo */
  newChatOnThisMac?: boolean;
  /** goes up whenever the draft is placed, by New chat or in Run on: two picks of This Mac are told apart by it */
  newChatPlaced?: number;
}
