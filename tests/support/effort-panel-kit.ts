// The effort panel's test helpers (src/components/harnessPicker/EffortPanel.tsx): its props with a log of what it picks,
// a zone, keys and pointer events on it, and its levels' room measured at a known width. Import after './dom.ts'.
import { createElement as h, act } from 'react';
import type { EffortPanelProps, EffortZone } from '../../src/components/harnessPicker/EffortPanel.tsx';

export function panel(over: Partial<EffortPanelProps> = {}) {
  const log: unknown[][] = [];
  const props: EffortPanelProps = {
    open: true,
    efforts: ['low', 'medium', 'high'],
    effort: 'medium',
    onEffort: (e: string) => log.push(['effort', e]),
    onBack: () => log.push(['back']),
    model: h('span', null, 'Claude Code · Opus'),
    ...over,
  };
  return { props, log };
}
export const zone = (log: unknown[][], name: string, over: Partial<EffortZone> = {}): EffortZone => ({
  label: name,
  on: false,
  onPick: () => log.push([name]),
  ...over,
});

export const key = async (el: Element, k: string) =>
  act(async () => {
    el.dispatchEvent(new (globalThis as any).window.KeyboardEvent('keydown', { key: k, bubbles: true }));
  });
export const pointer = async (el: Element, type: string, clientX: number, buttons = 1) =>
  act(async () => {
    const e = new (globalThis as any).window.MouseEvent(type, { bubbles: true, clientX, buttons });
    Object.assign(e, { pointerId: 1 });
    el.dispatchEvent(e);
  });
/** The levels' room measured as 228px wide from `left`: 14px insets, 100px per level of three. */
export const measure = (host: Element, left = 0) => {
  const room = host.querySelector('.effort-levels') as HTMLElement;
  room.getBoundingClientRect = () => ({
    left,
    width: 228,
    top: 0,
    height: 28,
    right: left + 228,
    bottom: 28,
    x: left,
    y: 0,
    toJSON: () => null,
  });
  return host.querySelector('[role=slider]') as HTMLElement;
};
export const slider = (host: Element) => host.querySelector('[role=slider]')!;
