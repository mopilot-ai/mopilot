// The connection log page's body: lines newest first with the phone's own clock and, before today, their day, and Copy; the rows come from the ported log rows.
import { Text, View } from 'react-native';
import { Pressable } from '../ds';
import { LogRows, type LogRowEntry } from '../../../vendor/orca/support/LogRows';
import { PAGE_LOOK } from '../../components/rowLayout';
import { monoFamily } from '../../fonts';
import { t, typo, useLanguage, useTokens } from './adapters';
import type { LogLevel, LogLine } from './connectionLog';

const LEVEL: Record<LogLevel, LogRowEntry['level']> = {
  info: 'info',
  ok: 'success',
  warn: 'warn',
  bad: 'error',
};

const two = (n: number) => String(n).padStart(2, '0');
const clockOf = (at: Date) => [at.getHours(), at.getMinutes(), at.getSeconds()].map(two).join(':');
const dayOf = (at: Date) => at.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });

export function ConnectionLogView({ lines, copied, onCopy }: { lines: readonly LogLine[]; copied: boolean; onCopy: () => void }) {
  useLanguage();
  const tk = useTokens();
  if (!lines.length) return <Text style={{ ...typo.body, color: tk.ink2, paddingHorizontal: 16 }}>{t('log.empty')}</Text>;
  let day = dayOf(new Date());
  const entries = lines.map<LogRowEntry>((l) => {
    const at = new Date(l.at);
    const before = day;
    day = dayOf(at);
    return { id: l.id, time: clockOf(at), ...(day !== before && { heading: day }), level: LEVEL[l.level], message: l.text };
  });
  return (
    <View style={{ gap: 12 }}>
      <Pressable
        label={copied ? t('log.copied') : t('log.copy')}
        onPress={onCopy}
        style={{
          alignSelf: 'flex-end',
          minHeight: 44,
          justifyContent: 'center',
          paddingHorizontal: 16,
        }}
      >
        <Text style={{ ...typo.body, color: tk.accent }}>{copied ? t('log.copied') : t('log.copy')}</Text>
      </Pressable>
      <View
        style={{
          borderRadius: PAGE_LOOK.radius,
          backgroundColor: tk.surface,
          paddingHorizontal: 16,
          paddingVertical: 8,
        }}
      >
        <LogRows
          entries={entries}
          mono={monoFamily()}
          colors={{
            info: tk.ink2,
            success: tk.ok,
            warn: tk.warn,
            error: tk.bad,
            muted: tk.ink3,
          }}
        />
      </View>
    </View>
  );
}
