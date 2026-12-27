// What Settings › Connectors › MCP servers › Add builds and sends: the typed fields or a pasted config as servers to add (a key in an address kept apart when the user asks), and the adding itself, one server at a time, saying for each what became of it so the ones that failed stay in the panel with their reason and nothing typed is lost.
import { errorText } from './ignored';
import { native } from './native';
import type { GatewayAuth, GatewayCredential, GatewayServerSpec } from './native/gateway';
import { commandLine, splitCommandLine } from '../../shared/mcpCommand.mjs';
import { parseMcpPaste } from '../../shared/mcpPaste.mjs';
import { addressOf, keyInAddress, withoutParam } from '../../shared/mcpSecrets.mjs';

export type Mode = 'command' | 'address' | 'paste';
export type Fields = Record<'name' | 'line' | 'env' | 'url' | 'headers' | 'paste' | 'token', string>;
/** One server to add: `spec` as it is sent, `original` as it was typed, and the credential to save once it is added. */
export type Item = { id: string; spec: GatewayServerSpec; original: GatewayServerSpec; credential: GatewayCredential | null };
export type Draft = { items: Item[]; problems: string[]; keyed: string[] };

export const EMPTY_FIELDS: Fields = { name: '', line: '', env: '', url: '', headers: '', paste: '', token: '' };

/** `NAME=value` lines (env) or `Name: value` lines (headers) as a map, or the number of the line that isn't one (never its text, which may be a key). */
export function linesOf(text: string, sep: '=' | ':'): { map: Record<string, string> } | { bad: number } {
  const map: Record<string, string> = {};
  const lines = text.split('\n');
  for (const [n, raw] of lines.entries()) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(sep);
    if (at < 1) return { bad: n + 1 };
    map[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { map };
}

/** The server as it is sent: an address's key moved out of the address into a credential of its own when `apart`. */
function itemOf(id: string, spec: GatewayServerSpec, keepApart: boolean): { item: Item; key: string | null } {
  const found = spec.launch.type === 'http' ? keyInAddress(spec.launch.url) : null;
  const apart = found && keepApart && (spec.auth ?? 'none') === 'none' ? found : null;
  if (!apart || spec.launch.type !== 'http') return { item: { id, spec, original: spec, credential: null }, key: found?.param ?? null };
  const sent: GatewayServerSpec = {
    name: spec.name,
    auth: 'urlParam',
    launch: { type: 'http', url: withoutParam(spec.launch.url, apart.param), headers: spec.launch.headers },
  };
  return {
    item: { id, spec: sent, original: spec, credential: { type: 'urlParam', param: apart.param, value: apart.value } },
    key: apart.param,
  };
}

/** What the form builds: servers to add, the names of the keys their addresses hold, or why there are none yet. */
export function draftOf(mode: Mode, f: Fields, auth: GatewayAuth, keepApart: boolean): Draft {
  const none = (problems: string[]): Draft => ({ items: [], problems, keyed: [] });
  let specs: GatewayServerSpec[];
  let token = '';
  if (mode === 'paste') {
    if (!f.paste.trim()) return none([]);
    const parsed = parseMcpPaste(f.paste);
    specs = parsed.specs as GatewayServerSpec[];
    if (!specs.length) return none(parsed.problems);
    const built = specs.map((s, i) => itemOf(`${i}:${s.name}`, s, keepApart));
    return { items: built.map((b) => b.item), problems: parsed.problems, keyed: built.flatMap((b) => (b.key ? [b.key] : [])) };
  }
  if (!f.name.trim()) return none([]);
  if (mode === 'command') {
    const words = splitCommandLine(f.line);
    if (!words) return none(['A quote is left open']);
    if (!words.length) return none([]);
    const env = linesOf(f.env, '=');
    if ('bad' in env) return none([`Line ${env.bad} is not NAME=value`]);
    specs = [{ name: f.name.trim(), launch: { type: 'stdio', command: words[0], args: words.slice(1), env: env.map } }];
  } else {
    if (!f.url.trim()) return none([]);
    const headers = linesOf(f.headers, ':');
    if ('bad' in headers) return none([`Line ${headers.bad} is not Name: value`]);
    if (auth === 'bearer' && !f.token.trim()) return none([]);
    token = auth === 'bearer' ? f.token.trim() : '';
    specs = [{ name: f.name.trim(), launch: { type: 'http', url: f.url.trim(), headers: headers.map }, auth }];
  }
  const { item, key } = itemOf(`0:${specs[0].name}`, specs[0], keepApart);
  if (token) item.credential = { type: 'bearer', token };
  return { items: [item], problems: [], keyed: key ? [key] : [] };
}

/** The line a person is shown for a server before it is added: the whole command, or an address without its query. */
export const lineShown = (spec: GatewayServerSpec) =>
  spec.launch.type === 'stdio' ? commandLine(spec.launch) : addressOf(spec.launch.url);

/** The pasted text again with only these servers in it. */
export const pasteOf = (items: Item[]) =>
  JSON.stringify({ mcpServers: Object.fromEntries(items.map((i) => [i.original.name, withoutName(i.original)])) }, null, 2);
function withoutName(spec: GatewayServerSpec) {
  return spec.launch.type === 'stdio'
    ? { command: spec.launch.command, args: spec.launch.args, env: spec.launch.env }
    : { url: spec.launch.url, headers: spec.launch.headers };
}

/**
 * Adds each server in turn. A command goes with the line the person was shown. A server whose credential could not be
 * saved is taken out again, so its panel keeps it (with the credential) and the list never holds a half-added server.
 */
export async function addItems(items: Item[]): Promise<{ added: Item[]; failed: { item: Item; reason: string }[] }> {
  const added: Item[] = [];
  const failed: { item: Item; reason: string }[] = [];
  for (const item of items) {
    try {
      const r = await native.gateway.add(item.spec, commandLine(item.spec.launch));
      if (!r.ok) {
        failed.push({ item, reason: r.error });
        continue;
      }
      if (item.credential) {
        const saved = await native.gateway
          .connect(r.key, item.credential)
          .catch((e: unknown) => ({ ok: false as const, error: errorText(e) }));
        if (!saved.ok) {
          // never a half-added server: if it cannot be taken out, it stays added and its row asks for the credential
          const out = await native.gateway.remove(r.key).catch(() => ({ ok: false as const }));
          if (out.ok) {
            failed.push({ item, reason: `The key was not saved: ${saved.error}` });
            continue;
          }
        }
      }
      added.push(item);
    } catch (e) {
      failed.push({ item, reason: errorText(e) });
    }
  }
  return { added, failed };
}
