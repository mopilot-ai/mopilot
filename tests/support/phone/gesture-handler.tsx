// react-native-gesture-handler in the test DOM: a pan gesture is its config (a test calls its callbacks), a detector draws its child.
import { useEffect, useRef, type ReactNode } from 'react';
import { Pressable, ScrollView as ScrollViewBase } from 'react-native';

/** The latest config each pan was made with, so a test can recognise, move and release it. */
export const usePanGesture = (config: Record<string, unknown>) => {
  (globalThis as any).__phonePan = config;
  return config;
};
export const GestureDetector = ({ children }: { gesture?: unknown; children: ReactNode }) => <>{children}</>;
export const GestureHandlerRootView = ({ children }: { children: ReactNode }) => <div data-gesture-root="true">{children}</div>;
/** The scroll view with its own native gesture: it reports one, so a pan can run beside it. */
export const ScrollView = ({ onGestureUpdate_CAN_CAUSE_INFINITE_RERENDER, ...props }: any) => {
  useEffect(() => onGestureUpdate_CAN_CAUSE_INFINITE_RERENDER?.({ handlerTag: 7 }), [onGestureUpdate_CAN_CAUSE_INFINITE_RERENDER]);
  return <ScrollViewBase {...props} />;
};
/**
 * The native button: in the DOM it is the same button a React Native pressable is, with the press look it asked for kept as data. On the phone a touch
 * on words that can be selected stays with the words, so a button around them is never pressed there: here that is an error (use the feel `none`).
 */
export const Touchable = ({ ref, ...props }: any) => {
  const el = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const words = [...(el.current?.querySelectorAll('[data-selectable="true"]') ?? [])].find((n) => n.closest('button') === el.current);
    if (words) throw new Error(`a native button is never pressed on words that can be selected: ${words.textContent}`);
  });
  return (
    <Pressable
      {...props}
      ref={(node: HTMLElement | null) => {
        el.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
    />
  );
};
