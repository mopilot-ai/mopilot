// What setting a mode or setting of an agent's own on a machine chat takes and answers (electron/host/remoteChatModes.cjs).
export type HostChatModeSet = { modeId: string } | { configId: string; value: string | number | boolean | null };
/** `mode`: the most the machine allows, when its rules refused. */
export type HostChatModeResult = { ok: true } | { ok: false; line: string; mode?: string };
