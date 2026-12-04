// Types for connectionLink.mjs: what a mopilot://settings/connections… link asks for.
export const LINK_FOLDER_MAX: number;
export const TYPED_DESTINATION: RegExp;
/** The code as eight characters; '' when it is no pairing code. */
export function linkCode(text: unknown): string;
/** `folder`: a folder on the machine to open once it is added ('' for none); `activate`: whether the next new chat moves there. */
export type ConnectionLink =
  | { kind: 'tab'; tab: 'this-mac' | 'other' | 'ssh' }
  | { kind: 'ssh'; destination: string; folder: string; activate: boolean }
  | { kind: 'code'; code: string; folder: string; activate: boolean }
  | { kind: 'invalid' };
export function parseConnectionLink(url: unknown): ConnectionLink | null;
