// One step of the agent as a line (plan R16, #4642): its icon and words, and a tap that opens all of it: the full words, what it read or ran, the picture it took. A button for VoiceOver, saying whether it is open and whether it is still running; used by the activity group's timeline and by a step that stands alone.
import { useState } from 'react';
import { Text as NativeText, View, useWindowDimensions } from 'react-native';
import type { ToolCallItem } from '../items';
import { useTranslation } from '../i18n';
import { Icon } from '../../components/Icon';
import { StepPicture } from '../../components/StepPicture';
import { monoFamily } from '../../fonts';
import { spacing, typo, useLargeText, useTokens } from '../ds';
import { literalOf, shortLabel, STEP_ICON } from './activity';
import { Tap } from '../ds/Tap';

/** Where a step worked, after its line, for a step in your own browser rather than the computer's. */
const PLACE: Record<string, string> = { chrome: 'Chrome' };

/** The icon column's width: every step's words start at the same edge. */
const ICON = 16;

export function StepLine({ step }: { step: ToolCallItem }) {
  const tk = useTokens();
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const large = useLargeText();
  const { fontScale } = useWindowDimensions();
  const literal = literalOf(step);
  const icon = STEP_ICON[step.tool];
  const place = step.surface ? PLACE[step.surface] : undefined;
  const failed = step.state === 'failed';
  const tone = failed ? tk.bad : tk.ink2;
  const head = literal ? step.text.slice(0, step.text.lastIndexOf(literal)) : '';
  const mono = monoFamily();
  // opened, a step says all of itself: its command is not cut, and what it read or ran is under it
  const lines = open || large ? undefined : 1;
  const label = failed ? t('chat.stepFailed', { text: step.text }) : step.text;
  const tail = `${step.state === 'running' ? '…' : ''}`;
  return (
    <View>
      <Tap
        // opened, the words can be selected, and iOS gives the native button of the other feels no touch over selectable text;
        // a hold is the selection's, so it must not fold the step on release
        feel="none"
        onLongPress={() => undefined}
        accessibilityRole="button"
        accessibilityLabel={place ? t('chat.stepIn', { step: label, where: place }) : label}
        accessibilityHint={open ? t('chat.activity.hideStep') : t('chat.activity.showStep')}
        accessibilityState={{ expanded: open, busy: step.state === 'running' }}
        onPress={() => setOpen(!open)}
        hitSlop={8}
        style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, minHeight: 28 }}
      >
        <View
          style={{
            width: ICON,
            height: (typo.footnote.lineHeight as number) * Math.max(fontScale, 1),
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name={icon.name as never} glyph={icon.glyph} size={12} color={failed ? tk.bad : tk.ink3} />
        </View>
        <NativeText numberOfLines={lines} selectable={open} style={[typo.footnote, { flex: 1, color: tone }]}>
          {literal ? head : open ? step.text : shortLabel(step.text)}
          {!!literal && <NativeText style={{ fontFamily: mono, color: tone }}>{open ? literal : shortLabel(literal)}</NativeText>}
          {tail}
          {!!place && <NativeText style={{ color: tk.ink3 }}>{` · ${place}`}</NativeText>}
        </NativeText>
      </Tap>
      {open && !!step.detail && (
        <NativeText
          selectable
          style={[
            typo.caption,
            {
              marginLeft: ICON + spacing.sm,
              marginTop: spacing.xs,
              padding: 10,
              borderRadius: 10,
              backgroundColor: tk.sunken,
              fontFamily: mono,
              color: tk.ink2,
            },
          ]}
        >
          {step.detail}
        </NativeText>
      )}
      {!!step.thumbnail && <StepPicture uri={step.thumbnail} callId={step.callId} />}
    </View>
  );
}
