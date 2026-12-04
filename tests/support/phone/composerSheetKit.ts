// The model sheet's tests share a Mac with one chat and the pill and sheet as the chat draws them; a file picks the phone UI before it mounts.
import { useState } from 'react';
import { act, createElement, createRoot, flush } from './component-kit';
import { scripted } from './m3';

const shimPath = '../../../mobile/src/components/ChatModelSheet';
const hookPath = '../../../mobile/src/remote/useChatControls';
const clientPath = '../../../mobile/src/remote/client';
const { ChatModelPill, ChatModelSheets } = await import(shimPath);
const { useChatControls } = await import(hookPath);
const { ownedRequest } = await import(clientPath);

export const ALL = ['options.get', 'options.set', 'chat.switch', 'chats.pin'];
export const MODELS = [
  {
    id: 'm1',
    label: 'M1',
    efforts: [
      { id: 'low', label: 'Low' },
      { id: 'high', label: 'High' },
    ],
    defaultEffort: 'low',
  },
  { id: 'm2', label: 'M2', efforts: [{ id: 'medium', label: 'Medium' }], defaultEffort: 'medium' },
  { id: 'm3', label: 'M3', description: 'The newest', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low' },
  { id: 'm0', label: 'Old M', efforts: [{ id: 'low', label: 'Low' }], defaultEffort: 'low', more: true },
];
export const ROWS = [
  { id: 'default', label: 'Ask', detail: 'Ask first' },
  { id: 'auto-review', label: 'Auto', detail: 'Reviewed' },
  { id: 'full-access', label: 'Full access', detail: 'No prompts' },
];

/** A Mac with one chat whose settings the phone reads and changes; `over` replaces a method's answer. */
export function mac(o: { methods?: string[]; state?: Record<string, any>; over?: (method: string, params: any) => unknown } = {}) {
  const st: Record<string, any> = { model: 'm1', effort: 'low', permission: 'default', harnessId: 'claude', switching: false, ...o.state };
  const label = (id: string) => (id === 'claude' ? 'Claude Code' : 'Codex');
  const { runtime, calls, state } = scripted((method, p) => {
    const given = o.over?.(method, p);
    if (given !== undefined) return given;
    if (method === 'machine.hello') return { capabilities: { methods: o.methods ?? ALL, permissionCeiling: 'auto-review' } };
    if (method === 'options.get')
      return {
        models: MODELS,
        model: st.model,
        effort: st.effort,
        harness: label(st.harnessId),
        harnessId: st.harnessId,
        switching: st.switching,
        permission: { value: st.permission, rows: ROWS },
      };
    if (method === 'harnesses.list')
      return {
        harnesses: [
          { id: 'claude', label: 'Claude Code' },
          { id: 'codex', label: 'Codex' },
          { id: 'acp:x', label: 'Gemini' },
        ],
      };
    if (method === 'options.set') {
      if (p.value !== undefined) st.permission = p.value;
      else Object.assign(st, { model: p.model, effort: p.effort });
      return { chosen: true };
    }
    if (method === 'chat.switch') {
      st.switching = p.harness !== 'claude';
      st.harnessId = p.harness;
      return { switched: true };
    }
    return undefined;
  });
  return { runtime, calls, st, state };
}

const mounted: any[] = [];
/** The pill and its sheet as the chat draws them, with the controls read by the hook; `extra` adds the screen's optional reads. */
export async function mount(runtime: any, o: { ownHarness?: string; extra?: Record<string, unknown> } = {}) {
  for (const old of mounted.splice(0)) await act(async () => old.root.unmount()), old.host.remove();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  mounted.push({ root, host });
  const failures: string[] = [];
  const closes: unknown[] = [];
  const request = ownedRequest(runtime);
  const Probe = () => {
    const s = useChatControls(request, 'c');
    const [sheet, setSheet] = useState<any>(null);
    return createElement(
      'div',
      null,
      createElement(ChatModelPill, { controls: s.controls, open: () => setSheet('model') }),
      createElement(ChatModelSheets, {
        request,
        chatId: 'c',
        controls: s.controls,
        reload: s.reload,
        ownHarness: 'ownHarness' in o ? o.ownHarness : 'claude',
        failed: (m: string) => failures.push(m),
        sheet,
        setSheet: (next: any) => (closes.push(next), setSheet(next)),
        ...o.extra,
      }),
    );
  };
  await act(async () => root.render(createElement(Probe)));
  await flush();
  return { host, failures, closes };
}
export const text = (host: HTMLElement) => host.textContent!;
export const labels = (host: HTMLElement) => [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'));
export const sets = (m: ReturnType<typeof mac>) => m.calls.filter(([c]) => c === 'options.set');
export const switches = (m: ReturnType<typeof mac>) => m.calls.filter(([c]) => c === 'chat.switch');
