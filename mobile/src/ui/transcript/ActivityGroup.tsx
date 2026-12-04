// The activity group (plan R4/R16, #4642): a run of steps as one calm line that updates in place, and, opened, a compact timeline with one line per step. One level of disclosure.
import { memo, useState } from 'react';
import { View } from 'react-native';
import type { ToolRunItem } from '../items';
import { useTranslation } from '../i18n';
import { Chevron, ThinkingDots } from '../../components/Motion';
import { Text, spacing, useLargeText, useReducedMotionEnabled, useTokens } from '../ds';
import { v2Id } from '../flag';
import { Disclosure } from './Disclosure';
import { activityLine, summaryOf } from './activity';
import { StepLine } from './StepLine';
import { StepPicture } from '../../components/StepPicture';
import { Tap } from '../ds/Tap';

export const ActivityGroup = memo(function ActivityGroup({ item }: { item: ToolRunItem }) {
  const tk = useTokens();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotionEnabled();
  const large = useLargeText();
  const line = activityLine(item.steps, summaryOf(item.steps, item.summary, t), item.running);
  const count = t('chat.activity.steps', { count: line.count });
  // a finished group's summary already counts its steps; the count is for the live line
  const meta = item.running ? count : '';
  // the screenshot the run took last shows under its line while it is folded
  const shown = open ? undefined : item.steps.findLast((step) => step.thumbnail);
  return (
    <View testID={v2Id('activity')}>
      <Tap
        accessibilityRole="button"
        accessibilityLabel={[line.label, meta, line.failed ? t('chat.activity.failed') : null].filter(Boolean).join('. ')}
        accessibilityHint={open ? t('chat.activity.hide') : t('chat.activity.show')}
        accessibilityState={{ expanded: open, busy: item.running }}
        onPress={() => setOpen(!open)}
        hitSlop={8}
        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 32 }}
      >
        {item.running ? <ThinkingDots color={tk.ink3} still={reduced} /> : null}
        <Text variant="subhead" tone={line.failed ? 'bad' : 'ink2'} numberOfLines={large ? undefined : 1} style={{ flexShrink: 1 }}>
          {line.label}
        </Text>
        {!!meta && (
          <Text variant="footnote" tone="ink3" numberOfLines={large ? undefined : 1}>
            {meta}
          </Text>
        )}
        <Chevron open={open} color={tk.ink3} />
      </Tap>
      {!!shown?.thumbnail && <StepPicture uri={shown.thumbnail} callId={shown.callId} />}
      <Disclosure open={open} testID={v2Id('activity-steps')}>
        <View style={{ gap: spacing.sm, paddingTop: spacing.xs, paddingBottom: spacing.sm, paddingLeft: spacing.xs }}>
          {item.steps.map((step) => (
            <StepLine key={step.id} step={step} />
          ))}
        </View>
      </Disclosure>
    </View>
  );
});
