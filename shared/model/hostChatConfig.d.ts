// The part of a chat's own settings (meta.config) that main keeps from a machine chat's state lane.
export interface HostChatConfig {
  /** the agent a chat on a machine runs on after a switch there settled, as the Host's lane told it ('claude', 'codex', 'acp:<id>'): absent means the one its id names */
  hostAgent?: string | null;
  /** the machine on which that agent is in a mode of its own the permission menu has no entry for (the lane's `permission: null`); a pick made since is in `hostPermission` */
  hostOwnMode?: string | null;
}
