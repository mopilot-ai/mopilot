/** One of a basic harness's modes, as the composer lists it. */
export interface AcpModeOption {
  id: string;
  name: string;
  description: string | null;
}
/** How a session's mode is read and changed: session/set_mode, or session/set_config_option on `configId`. */
export interface AcpModeControl {
  via: 'mode' | 'config';
  configId: string | null;
  current: string | null;
  options: AcpModeOption[];
}
/** A select option's values, with groups flattened. */
export declare function selectValues(
  o: { options?: unknown } | null | undefined,
): { value: unknown; name: string; description?: string | null }[];
/** How the session's mode is read and changed, or null when it declares none. */
export declare function acpModeControl(acp: { modes?: unknown; configOptions?: unknown } | null | undefined): AcpModeControl | null;
/** The permission row a mode stands for under the quirks' map (own keys only), or null for an agent mode. */
export declare function permissionOf(permissionModes: Record<string, string> | null | undefined, id: string): string | null;
/** Whether a mode is one of the agent's own (its quirks' agentModes). */
export declare function isAgentMode(agentModes: readonly string[] | null | undefined, id: string): boolean;
/** The permission row each anchor stands for; main and the renderer share this so a mode's risk reads the same everywhere (#6336 A1). */
export declare const ROW_OF_ANCHOR: Record<'readOnly' | 'ask' | 'auto' | 'full', 'read-only' | 'default' | 'auto-review' | 'full-access'>;
/** The row a mode truly stands for, by its quirks' anchors (an unlisted mode counts as 'ask') — even one of the agent's own. */
export declare function rowOfMode(anchors: Record<string, string> | null | undefined, id: string): string;
/** The target's modes a switch may set as the chat's row: not one of the agent's own, and anchored by its quirks. */
export declare function anchoredRows(
  options: { id: string }[],
  anchors: Record<string, string> | null | undefined,
  agentModes: readonly string[] | null | undefined,
): { id: string; permission: string }[];
/** Whether the session declares a mode that isn't one of the agent's own. */
export declare function acpHasPermissionModes(
  acp: { modes?: unknown; configOptions?: unknown } | null | undefined,
  agentModes: readonly string[] | null | undefined,
): boolean;
/** The session's current mode id, from either source; null when it has none. */
export declare function acpCurrentMode(acp: { modes?: unknown; configOptions?: unknown } | null | undefined): string | null;
/** What a basic harness's quirks mark as plan mode. */
export interface AcpPlanMarker {
  mode?: string;
  configOption?: string;
  value?: unknown;
}
/** Whether the session is in the mode or config value its quirks mark as plan. */
export declare function acpPlanOn(
  acp: { modes?: unknown; configOptions?: unknown; plan?: AcpPlanMarker | null } | null | undefined,
  marker?: AcpPlanMarker | null,
): boolean;
/** Whether the session can be put in the plan mode its quirks mark. */
export declare function acpPlanOffered(
  acp: { modes?: unknown; configOptions?: unknown } | null | undefined,
  marker: AcpPlanMarker | null | undefined,
): boolean;
/** Whether the session is in the agent's plan mode (quirks marker or "plan"). */
export declare function acpInPlanMode(
  acp: { modes?: unknown; configOptions?: unknown; plan?: AcpPlanMarker | null } | null | undefined,
): boolean;
/** The mode a planning session leaves to (the one that asks first, or a separate plan option's non-plan value); null when not planning or none. */
export declare function acpPlanExit(
  acp:
    | { modes?: unknown; configOptions?: unknown; anchors?: Record<string, string> | null; plan?: AcpPlanMarker | null }
    | null
    | undefined,
): { via: 'mode' | 'config'; configId: string | null; modeId: string } | null;
