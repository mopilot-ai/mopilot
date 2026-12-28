// Runs one owner-scoped read and shows its loading, error-with-retry and result states, so review views repeat none of it; what is shown can be read again in place.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';
import { explain } from '../remote/client';
import { READ_AGAIN_MS } from '../remote/readAgain';
import { ROW_HEIGHT } from './rowLayout';
import { Button, ErrorLine, useStyles } from './ui';

type Props<T> = {
  load: () => Promise<T>;
  what: string;
  children: (value: T) => ReactNode;
  /** When it changes the read runs again and what is on screen stays until the answer; one that keeps failing leaves it there. */
  again?: string | number;
};

/** One attempt; the wrapper remounts it with a new key to retry, so the read runs once per mount and once per change of `again`. */
function Attempt<T>({ load, what, children, retry, again }: Props<T> & { retry: () => void }) {
  const styles = useStyles();
  const [value, setValue] = useState<{ ok: T } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = useRef(load);
  read.current = load;
  const shown = useRef(false);
  useEffect(() => {
    void again;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const go = (tries: number) =>
      void read.current().then(
        (ok) => {
          if (!active) return;
          shown.current = true;
          setValue({ ok });
        },
        (e) => {
          if (!active) return;
          if (!shown.current) setError(explain(e));
          else if (tries < READ_AGAIN_MS.length) timer = setTimeout(() => go(tries + 1), READ_AGAIN_MS[tries]);
        },
      );
    go(0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [again]);
  if (value) return <>{children(value.ok)}</>;
  if (error)
    return (
      <>
        <ErrorLine text={error} />
        <Button secondary title="Retry" onPress={retry} />
      </>
    );
  // as high as one row, so the page does not jump when the rows replace the wait
  return (
    <View style={{ minHeight: ROW_HEIGHT, justifyContent: 'center' }}>
      <Text style={styles.muted}>Loading {what}…</Text>
    </View>
  );
}

export function Loadable<T>(props: Props<T>) {
  const [attempt, setAttempt] = useState(0);
  return <Attempt key={attempt} {...props} retry={() => setAttempt(attempt + 1)} />;
}
