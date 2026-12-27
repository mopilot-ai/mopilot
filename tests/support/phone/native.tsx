// DOM implementations of native controls for focused mobile component tests.
import React from 'react';
/** Nested style arrays and nulls as one object, as React Native reads them. */
const flatten = (style: any): Record<string, unknown> =>
  Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style && typeof style === 'object' ? style : {};
/** React Native throws when a string or number is a direct child of a View (or a Pressable): text belongs in a <Text>. The DOM would show it. */
export function assertNoRawText(children: React.ReactNode, parent: string) {
  React.Children.forEach(children, (child: any) => {
    if (child?.type === React.Fragment) return assertNoRawText(child.props.children, parent);
    if ((typeof child === 'string' && child !== '') || typeof child === 'number')
      throw new Error(`Text strings must be rendered within a <Text> component. Text: "${child}" inside <${parent}>.`);
  });
}
const node =
  (tag: string, holdsText = false) =>
  ({
    children,
    style,
    accessibilityLabel,
    accessibilityRole,
    accessibilityHint,
    accessibilityState,
    accessibilityLiveRegion,
    removeClippedSubviews,
    onLongPress,
    onPress,
    selectable,
    allowFontScaling,
    adjustsFontSizeToFit,
    minimumFontScale,
    ...props
  }: any) => {
    if (!holdsText) assertNoRawText(children, tag === 'div' ? 'View' : tag);
    return React.createElement(
      tag,
      {
        ...props,
        // a pressable text (a link) is clicked like a button
        onClick: onPress,
        style: undefined,
        // the style is kept as data (the DOM would not apply React Native styles) so a test can read what a component asked for
        'data-style': Object.keys(flatten(style)).length ? JSON.stringify(flatten(style)) : undefined,
        'data-selectable': selectable === undefined ? undefined : String(selectable),
        'data-allow-font-scaling': allowFontScaling === undefined ? undefined : String(allowFontScaling),
        'data-fit': adjustsFontSizeToFit ? String(minimumFontScale ?? 'fit') : undefined,
        'aria-label': accessibilityLabel,
        'aria-description': accessibilityHint,
        role: accessibilityRole,
        'aria-disabled': accessibilityState?.disabled,
        'aria-selected': accessibilityState?.selected,
        'aria-live': accessibilityLiveRegion,
        // whether the native view detaches its off-screen children, kept as data
        'data-clip': removeClippedSubviews === undefined ? undefined : String(removeClippedSubviews),
        // a long press is kept on the element for a test to trigger
        // (a block body: React treats a function a ref callback returns as its clean-up and would call it)
        ref: (el: any) => {
          if (el) {
            el.__longPress = onLongPress;
            el.__touchStartCapture = (props as any).onTouchStartCapture;
            el.__touchEnd = (props as any).onTouchEnd;
            el.__touchCancel = (props as any).onTouchCancel;
            el.__onLayout = (props as any).onLayout;
            // the measurement a clipped text reports (its lines), for a test to deliver
            el.__onTextLayout = (props as any).onTextLayout;
            el.__onAccessibilityAction = (props as any).onAccessibilityAction;
            // the window position a test says the view has (`__phoneWindowTop`), as `measureInWindow` reports it
            if (!(globalThis as any).__phoneNoMeasure)
              el.measureInWindow = (done: (x: number, y: number, w: number, h: number) => void) =>
                done(0, (globalThis as any).__phoneWindowTop ?? 0, 300, 40);
            // the place in the list's content a test says the view has (`__phoneContentTop`), as `measureLayout` reports it; none says it could not be measured
            el.measureLayout = (_node: unknown, done: (x: number, y: number, w: number, h: number) => void, fail?: () => void) => {
              const top = (globalThis as any).__phoneContentTop;
              if (top === undefined) fail?.();
              else done(0, top, 300, 40);
            };
          }
          const own = (props as any).ref;
          if (typeof own === 'function') own(el);
          else if (own) own.current = el;
        },
      },
      children,
    );
  };
export const View = node('div');
export const Text = node('span', true);
export const SafeAreaView = node('div');
export const ActivityIndicator = ({ accessibilityLabel }: any) => <div role="progressbar" aria-label={accessibilityLabel} />;
const Scroll = node('div');
/** A pull to refresh is a button in the test DOM; `refreshing` shows as its label. */
export const ScrollView = React.forwardRef(
  (
    {
      refreshControl,
      children,
      onContentSizeChange,
      onLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
      ...props
    }: any,
    ref: any,
  ) => {
    // a test drives what the native view reports (growth, layout) through these, and reads where the view was asked to scroll
    React.useImperativeHandle(ref, () => ({
      scrollToEnd: (options: unknown) => ((globalThis as any).__scrolledToEnd ??= []).push(options),
      scrollTo: (options: unknown) => ((globalThis as any).__scrolledTo ??= []).push(options),
      getInnerViewRef: () => (globalThis as any).__phoneInner,
      scrollResponderZoomTo: (rect: unknown) => ((globalThis as any).__zoomedTo ??= []).push(rect),
    }));
    const scrollEvents = {
      onContentSizeChange,
      onLayout,
      onScroll: props.onScroll,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
      onTouchStart: props.onTouchStart,
      onTouchMove: props.onTouchMove,
      onTouchEnd: props.onTouchEnd,
      onTouchCancel: props.onTouchCancel,
      contentContainerStyle: props.contentContainerStyle,
      keyboardShouldPersistTaps: props.keyboardShouldPersistTaps,
    };
    (globalThis as any).__scrollEvents = scrollEvents;
    // each scroll view by its testID, for a test that has several on screen (a pager of zooming pictures)
    ((globalThis as any).__scrollViews ??= {})[props.testID ?? 'scroll'] = scrollEvents;
    return (
      <Scroll {...props} data-scrollview="true" data-horizontal={props.horizontal ? 'true' : undefined}>
        {refreshControl && (
          <button
            aria-label={refreshControl.props.refreshing ? 'Refreshing' : 'Pull to refresh'}
            onClick={refreshControl.props.onRefresh}
          />
        )}
        {children}
      </Scroll>
    );
  },
);
export const RefreshControl = () => null;
/** A test raises a keyboard event by name; removing a listener is recorded. */
export const Keyboard = {
  /** Up while a test sets a keyboard height. */
  isVisible: () => ((globalThis as any).__phoneKeyboardHeight ?? 0) > 0,
  /** Where it stands while it is up. */
  metrics: () => {
    const height = (globalThis as any).__phoneKeyboardHeight ?? 0;
    const screen = Dimensions.get();
    return height > 0 ? { screenX: 0, screenY: screen.height - height, width: screen.width, height } : undefined;
  },
  /** Counted, so a test reads that the keyboard was put away. */
  dismiss: () => {
    const g = globalThis as any;
    g.__keyboardDismissed = (g.__keyboardDismissed ?? 0) + 1;
  },
  addListener: (name: string, fn: () => void) => {
    const g = globalThis as any;
    (g.__keyboardListeners ??= {})[name] = fn;
    return { remove: () => ((g.__keyboardRemoved ??= []).push(name), delete g.__keyboardListeners[name]) };
  },
};
/** The screen a test says it has (`__phoneScreen`), else an iPhone 13 Pro Max's 428 × 926 pt. */
export const Dimensions = { get: () => (globalThis as any).__phoneScreen ?? { width: 428, height: 926, scale: 3, fontScale: 1 } };
const AvoidingView = node('div');
/** Lifts its content above the keyboard; the DOM has no keyboard, so a test reads which behavior the app asked for. */
export const KeyboardAvoidingView = ({ behavior, keyboardVerticalOffset, ...props }: any) => (
  <AvoidingView data-keyboard-behavior={behavior ?? 'none'} data-keyboard-offset={keyboardVerticalOffset ?? 0} {...props} />
);
const styleAt = (style: any, pressed: boolean) => {
  const flat = flatten(typeof style === 'function' ? style({ pressed }) : style);
  return Object.keys(flat).length ? JSON.stringify(flat) : undefined;
};
export const Pressable = ({
  children,
  onPress,
  onLongPress,
  onPressIn,
  onPressOut,
  delayLongPress,
  disabled,
  accessibilityRole,
  accessibilityLabel,
  accessibilityHint,
  accessibilityState,
  accessibilityValue,
  accessibilityActions,
  onAccessibilityAction,
  style,
  // what the native button shows while held (the Tap primitive passes these)
  activeOpacity,
  hitSlop,
  underlayColor,
  activeUnderlayOpacity,
  defaultOpacity,
  animationDuration,
  ref: own,
}: any) => {
  assertNoRawText(children, 'Pressable');
  if (accessibilityLabel === 'Send message') (globalThis as any).__queuedPhoneSend = onPress;
  return (
    <button
      // the press handlers a touch would call, for a test to trigger
      ref={(el: any) => {
        if (el) el.__press = { onLongPress, onPressIn, onPressOut, delayLongPress, accessibilityActions, onAccessibilityAction };
        // the node a caller asked for (a popover row is the one VoiceOver is sent to)
        if (typeof own === 'function') own(el);
        else if (own) own.current = el;
      }}
      disabled={disabled}
      onClick={onPress}
      // kept as data, like a View's, so a test can read the tint of a row that is a button
      // a style that depends on the press is read as it is at rest
      data-style={styleAt(defaultOpacity === undefined || defaultOpacity === 1 ? style : [style, { opacity: defaultOpacity }], false)}
      // and as it is held down, for a test to read the press feedback
      data-pressed-style={typeof style === 'function' ? styleAt(style, true) : undefined}
      data-active-opacity={activeOpacity}
      data-hit-slop={hitSlop === undefined ? undefined : JSON.stringify(hitSlop)}
      data-press-ms={animationDuration ? `${animationDuration.in}/${animationDuration.out}` : undefined}
      data-active-underlay={activeUnderlayOpacity ? underlayColor : undefined}
      role={accessibilityRole}
      aria-label={accessibilityLabel}
      aria-description={accessibilityHint}
      aria-selected={accessibilityState?.selected}
      aria-expanded={accessibilityState?.expanded}
      aria-busy={accessibilityState?.busy}
      aria-valuetext={accessibilityValue?.text}
      aria-disabled={accessibilityState?.disabled}
      aria-checked={accessibilityState?.checked}
    >
      {children}
    </button>
  );
};
const assertCommand = (name: string) => {
  if (name !== 'setTextAndSelection') throw new Error(`Unknown field command ${name}`);
};
export const codegenNativeCommands = ({ supportedCommands }: { supportedCommands: string[] }) =>
  Object.fromEntries(supportedCommands.map((name) => [name, (el: any, ...args: any[]) => el.__command(name, args)]));
/**
 * The name a field has on iOS: an empty one of several lines adds its placeholder to the name it was given. So with no name it is called by
 * its placeholder, and with the placeholder's own words for a name it is called twice.
 */
const fieldName = ({ accessibilityLabel, placeholder, multiline, value, defaultValue }: any) => {
  if (!multiline) return accessibilityLabel;
  const twice = accessibilityLabel === placeholder && !(value ?? defaultValue);
  return twice && placeholder ? `${placeholder} ${placeholder}` : (accessibilityLabel ?? placeholder);
};
export const TextInput = ({ onChangeText, onSelectionChange, selection, ref, ...p }: any) => (
  <input
    placeholder={p.placeholder}
    aria-label={fieldName(p)}
    value={p.value}
    defaultValue={p.value === undefined ? p.defaultValue : undefined}
    // a read-only text view (editable false) is how iOS gets selectable text
    readOnly={p.editable === false}
    // the whole text, for a test: a one-line input cannot hold the line breaks of a multiline field
    data-text={p.value ?? p.defaultValue}
    // the text React Native was given to draw, which is what it measures the field by at first
    data-drawn={p.defaultValue}
    // the field's style, kept as data like a View's, for a test to read
    data-style={styleAt(p.style, false)}
    // what a keyboard is told about the field, for a test to read
    data-auto-correct={String(p.autoCorrect ?? true)}
    data-spell-check={String(p.spellCheck ?? p.autoCorrect ?? true)}
    // whether the field takes the keyboard as its screen opens
    data-auto-focus={String(p.autoFocus ?? false)}
    // a test moves the caret the way the native field reports it: through this handler, and reads the position the screen asked for
    ref={(el: any) => {
      if (typeof ref === 'function') ref(el);
      else if (ref) ref.current = el;
      if (!el) return;
      el.__selectionChange = onSelectionChange;
      // a test reports the height the native field laid out at
      el.__onLayout = p.onLayout;
      el.__focus = p.onFocus;
      el.__blur = p.onBlur;
      (el.__selections ??= []).push(selection);
      // what the app tells the native field to hold: dropped, as the field does, when it has changed since the event the app knew
      el.__command = (name: string, [event, text, start, end]: [number, string | null, number, number]) => {
        assertCommand(name);
        (el.__told ??= []).push([event, text, start, end]);
        if (event !== (el.__events ?? 0)) return;
        if (text !== null) {
          // through React's own property, so the same words typed again after this are a change
          el.value = text;
          el.dataset.text = text;
        }
        if (start >= 0) el.__selections.push({ start, end });
      };
    }}
    onChange={(e) => {
      const el = e.target as any;
      el.dataset.text = el.value;
      el.__events = (el.__events ?? 0) + 1;
      p.onChange?.({ nativeEvent: { text: el.value, eventCount: el.__events } });
      onChangeText?.(el.value);
    }}
    // a test focuses the field the way a person does (`el.focus()`), and the screen's handlers hear it
    onFocus={p.onFocus}
    onBlur={p.onBlur}
    onKeyDown={(e) => e.key === 'Enter' && p.onSubmitEditing?.()}
  />
);
/** The field that has the keyboard: the one with the page's own focus. */
TextInput.State = {
  currentlyFocusedInput: () => (document.activeElement instanceof HTMLInputElement ? document.activeElement : null),
};
// as React Native's: no style is no object
export const StyleSheet = {
  create: (value: any) => value,
  flatten: (style: any) => (style ? flatten(style) : undefined),
  hairlineWidth: 0.5,
};
/** A switch is a button that says whether it is on; a tap flips it the way a person's would. */
export const Switch = ({
  accessibilityLabel,
  accessibilityRole,
  accessibilityState,
  value,
  disabled,
  onValueChange,
  trackColor,
  thumbColor,
  style,
}: any) => (
  <button
    role="switch"
    aria-label={accessibilityLabel}
    aria-checked={(accessibilityState?.checked ?? value) ? 'true' : 'false'}
    data-accessibility-role={accessibilityRole ?? 'switch'}
    data-style={JSON.stringify({ track: trackColor?.[value ? 'true' : 'false'], thumb: thumbColor, place: flatten(style)?.alignSelf })}
    disabled={disabled}
    // a native switch takes the touch itself: the row it sits in is not pressed
    onClick={(e) => (e.stopPropagation(), onValueChange?.(!value))}
  />
);
/** Links a person opens: a test reads the URLs, and may make opening fail. */
/** A one-button alert: kept for a test to read (`__alerts`, newest last, each its title and message). */
export const Alert = {
  alert: (title: string, message?: string) => void (((globalThis as any).__alerts ??= []) as unknown[]).push({ title, message }),
};
/** The iOS action sheet: the open sheet's options are kept for a test to pick one by its label (component-kit's click does). */
export const ActionSheetIOS = {
  showActionSheetWithOptions: (options: { options: string[]; cancelButtonIndex?: number }, pick: (index: number) => void) => {
    (globalThis as any).__actionSheet = { options: options.options, cancel: options.cancelButtonIndex, pick };
  },
};
/**
 * Links both ways: `openURL` records what the app opened (`__openedUrls`, `__linkFails` makes it fail); a test delivers
 * links to the app through `__phoneInitialUrl` (opened at start) and `__phoneLinkListeners` (the rest).
 */
export const AppState = {
  // a test sets `__phoneAppState` ('background', 'inactive') to say where the app is; unset, nothing is known
  get currentState() {
    return (globalThis as any).__phoneAppState as string | undefined;
  },
  addEventListener: (_type: string, listener: (state: string) => void) => {
    // every listener hears a change of state (a test raises it by `__phoneAppState`, or the return to the foreground by `__phoneForeground`)
    const all = ((globalThis as any).__phoneAppListeners ??= new Set<(state: string) => void>()) as Set<(state: string) => void>;
    all.add(listener);
    (globalThis as any).__phoneAppState = (state: string) => [...all].forEach((l) => l(state));
    (globalThis as any).__phoneForeground = () => [...all].forEach((l) => l('active'));
    return {
      remove: () => {
        all.delete(listener);
        if (all.size === 0) (globalThis as any).__phoneForeground = undefined;
      },
    };
  },
};
export const Linking = {
  openSettings: async () => void ((globalThis as any).__phoneOpenedSettings = true),
  // a scheme is installed when a test lists it in __phoneSchemes (iOS answers only for the schemes the app declares)
  canOpenURL: async (url: string) => {
    if ((globalThis as any).__phoneProbeFails) throw new Error('cannot ask');
    return ((globalThis as any).__phoneSchemes ?? []).includes(url.split(':')[0]);
  },
  openURL: (url: string) => {
    ((globalThis as any).__openedUrls ??= []).push(url);
    return (globalThis as any).__linkFails ? Promise.reject(Error('cannot open')) : Promise.resolve();
  },
  getInitialURL: async () => (globalThis as any).__phoneInitialUrl ?? null,
  addEventListener: (_type: string, listener: (event: { url: string }) => void) => {
    const listeners: Array<(event: { url: string }) => void> = ((globalThis as any).__phoneLinkListeners ??= []);
    listeners.push(listener);
    return {
      remove: () => {
        const at = listeners.indexOf(listener);
        if (at >= 0) listeners.splice(at, 1);
      },
    };
  },
};
/** The colour scheme override: a test reads what the app last asked for. */
export const Appearance = {
  setColorScheme: (scheme: string) => void ((globalThis as any).__phoneScheme = scheme),
  /** The scheme the test says the phone is in (`__phoneDark`), as `useColorScheme` reports it. */
  getColorScheme: () => ((globalThis as any).__phoneDark ? 'dark' : 'light'),
};
/** The share sheet: a test reads what it was asked to share and may make it refuse. */
export const Share = {
  share: async (content: { message: string }) => {
    if ((globalThis as any).__phoneShareFails) throw new Error('share failed');
    ((globalThis as any).__phoneShared ??= []).push(content.message);
    return { action: 'sharedAction' };
  },
};
export const useColorScheme = () => ((globalThis as any).__phoneDark ? 'dark' : 'light');
export const Image = ({ source, accessibilityLabel }: any) => <img src={source?.uri} alt={accessibilityLabel} />;
export const Platform = {
  get OS() {
    return (globalThis as any).__phonePlatform ?? 'ios';
  },
  get Version() {
    return (globalThis as any).__phoneOsVersion ?? 26;
  },
};
/** The native tag a test gave a view (`__tag`), as React Native's findNodeHandle reports it. */
export const findNodeHandle = (node: any): number | null => node?.__tag ?? null;
/** The hardware back listeners the mounted screens registered, newest last: a test presses back with `pressHardwareBack`. */
export const BackHandler = {
  addEventListener: (_event: string, handler: () => boolean) => {
    const listeners: Array<() => boolean> = ((globalThis as any).__phoneBackListeners ??= []);
    listeners.push(handler);
    return {
      remove: () => {
        // a second remove of the same subscription does nothing, as in React Native, and never drops another screen's listener
        const at = listeners.indexOf(handler);
        if (at >= 0) listeners.splice(at, 1);
      },
    };
  },
};
export const useWindowDimensions = () => ({
  width: (globalThis as any).__phoneWidth ?? 390,
  height: (globalThis as any).__phoneHeight ?? 800,
  fontScale: (globalThis as any).__phoneFontScale ?? 1,
});

/** The responder a screen asks for: the last one created is kept for a test to feed touches to. */
/** A modal draws its children while visible, as a dialog that keeps how it was asked to appear (`data-animation`). */
export const Modal = ({ visible, children, onRequestClose, animationType }: any) =>
  visible ? (
    <div
      role="dialog"
      data-animation={animationType}
      ref={(el: any) => {
        if (el) el.__requestClose = onRequestClose;
      }}
    >
      {children}
    </div>
  ) : null;
export const PanResponder = {
  create: (config: any) => {
    (globalThis as any).__phonePan = config;
    return { panHandlers: {} };
  },
};

/** Virtualized list boundary: native owns viewport scrolling; tests inspect its configuration and select rows. */
export const FlatList = ({ data, renderItem, keyExtractor, keyboardShouldPersistTaps, ...props }: any) => (
  <View {...props} data-flat-list="true" data-keyboard-taps={keyboardShouldPersistTaps}>
    {data.map((item: any, index: number) => (
      <React.Fragment key={keyExtractor(item, index)}>{renderItem({ item, index })}</React.Fragment>
    ))}
  </View>
);

/** The system's accessibility settings: read once, then changes arrive through the listener a test fires with `__phoneReduceMotionChange(value)` (Reduce Motion), `__phoneReduceTransparencyChange` or `__phoneDarkerColorsChange` (Increase Contrast). */
const accessibilityHooks: Record<string, string> = {
  reduceMotionChanged: '__phoneReduceMotionChange',
  reduceTransparencyChanged: '__phoneReduceTransparencyChange',
  darkerSystemColorsChanged: '__phoneDarkerColorsChange',
};
export const AccessibilityInfo = {
  isReduceMotionEnabled: async () => !!(globalThis as any).__phoneReduceMotion,
  isReduceTransparencyEnabled: async () => !!(globalThis as any).__phoneReduceTransparency,
  isDarkerSystemColorsEnabled: async () => !!(globalThis as any).__phoneIncreaseContrast,
  // VoiceOver on or off, as a test says it (`__phoneScreenReader`)
  isScreenReaderEnabled: async () => !!(globalThis as any).__phoneScreenReader,
  // what a screen said aloud to VoiceOver, for a test to read
  announceForAccessibility: (text: string) => void ((globalThis as any).__announced ??= []).push(text),
  // a move of VoiceOver's focus to a node (a popover starts on its first row), for a test to read
  sendAccessibilityEvent: (node: unknown, event: string) => void ((globalThis as any).__a11yEvents ??= []).push({ node, event }),
  // an accessibility setting changed while a screen is open: a test calls the setting's own hook, or `__phoneA11yChange[event](value)`
  addEventListener: (event: string, listener: (value: boolean) => void) => {
    const g = globalThis as any;
    const hook = accessibilityHooks[event];
    if (hook) g[hook] = listener;
    else (g.__phoneA11yChange ??= {})[event] = listener;
    return { remove: () => void (hook ? (g[hook] = undefined) : delete g.__phoneA11yChange[event]) };
  },
};
