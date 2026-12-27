// Stand-ins for the chat surface's native views (surface, keyboard dock, row mark), for tests that run the real chat page on the surface path: what the views were given, the calls made on the surface, and the events a test sends back.
import { createRequire } from 'node:module';
import { createElement } from './component-kit';

const require = createRequire(new URL('../../../mobile/package.json', import.meta.url));
const React = require('react');

export const seen = {
  surface: [] as any[],
  dock: [] as any[],
  /** Every mark id as drawn, in order. */
  marks: [] as string[],
  calls: [] as string[],
  present: true,
  /** The native view says its mode for the first time in its first layout, and forgets a pin asked before it. False: that layout is still to come (`emit.state` is its word then). */
  laidOut: true,
};

export class FakeSurface extends React.Component<any> {
  componentDidMount() {
    if (seen.laidOut) queueMicrotask(() => this.props.onState?.({ nativeEvent: { following: true, away: false, mode: 'following' } }));
  }
  pin = async (id: string) => void seen.calls.push(`pin ${id}`);
  toEnd = async () => void seen.calls.push('toEnd');
  scrollTo = async (y: number) => void seen.calls.push(`scrollTo ${y}`);
  render() {
    seen.surface.push(this.props);
    return createElement('div', { 'data-surface': this.props.chat }, this.props.children);
  }
}
export const FakeDock = (props: any) => {
  seen.dock.push(props);
  return createElement('div', { 'data-dock': props.scope ?? '' }, props.children);
};
export const FakeMark = (props: any) => {
  seen.marks.push(props.markId);
  return createElement('i', { 'data-mark': props.markId });
};

/** The props of the newest draw of the surface. */
export const lastSurface = () => seen.surface[seen.surface.length - 1];
/** What the native surface tells JavaScript. */
export const emit = {
  state: (following: boolean, away: boolean, mode: 'following' | 'pinned' | 'free' = following ? 'following' : 'free') =>
    lastSurface().onState({ nativeEvent: { following, away, mode } }),
  settled: () => lastSurface().onSettled(),
};
export const surfaceCalls = () => seen.calls;

export function resetSeen() {
  seen.surface = [];
  seen.dock = [];
  seen.marks = [];
  seen.calls = [];
  seen.present = true;
  seen.laidOut = true;
}

/** The named exports for `mock.module(<expo>, { namedExports })`: the three views, or none while `seen.present` is false. */
export const fakeExpo = () => ({
  requireNativeModule: () => {
    if (!seen.present) throw new Error('no such module');
    return {};
  },
  requireNativeView: (_module: string, view: string) => {
    if (!seen.present) throw new Error('no such view');
    const found = ({ ChatSurfaceView: FakeSurface, KeyboardDockView: FakeDock, ChatMarkView: FakeMark } as Record<string, unknown>)[view];
    if (!found) throw new Error(`no such view ${view}`);
    return found;
  },
});
