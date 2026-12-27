// react-native-enriched-markdown in the test DOM: the reply's source as text, and what the view was given kept for a test to read or press (`__nativeReply`).
export const EnrichedMarkdownText = (props: any) => {
  (globalThis as any).__nativeReply = props;
  return <span data-native-reply={props.streaming ? 'streaming' : 'done'}>{props.markdown}</span>;
};
