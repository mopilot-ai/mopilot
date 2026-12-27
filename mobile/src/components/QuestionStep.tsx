// The pieces of a question card: the title with "2 of 3", one question's option rows (radio, then an accent check), and the 44 pt buttons of the card.
import { radii } from '../ui/ds/tokens';
import { Text, View } from 'react-native';
import { plainQuestion } from '../../../shared/questionText.mjs';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { Field } from './ui';
import { Icon } from './Icon';
import { QuestionWords } from './QuestionWords';
import { picking, type QuestionDraft, saying, wordsOf } from '../presentation/questionDraft';

/** The card's title and, when several questions wait, "2 of 3" at its right. */
export function CardTitle({ title, position }: { title: string; position?: string }) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
      <Text accessibilityRole="header" style={{ flex: 1, ...typo.calloutSemibold, color: theme.ink }}>
        {title}
      </Text>
      {!!position && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{position}</Text>}
    </View>
  );
}

/** A 44 pt pill of the card: filled in ink when primary, else on the page colour. */
export function CardButton({
  title,
  onPress,
  primary = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled?: boolean;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 44,
        borderRadius: radii.pill,
        paddingHorizontal: 12,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: primary ? theme.btn : theme.bg,
        opacity: disabled ? 0.45 : 1,
      }}
    >
      <Text style={{ ...typo.calloutSemibold, color: primary ? theme.btnInk : theme.ink, textAlign: 'center' }}>{title}</Text>
    </Tap>
  );
}

/** A quiet text link of the card (Back): 15 / 600 on a 44 pt hit area. */
export function CardLink({ title, onPress }: { title: string; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
    >
      <Text style={{ ...typo.subheadSemibold, color: theme.ink2 }}>{title}</Text>
    </Tap>
  );
}

/** One option row: 48 high on the page colour, an empty ring, or the accent check once picked (never the colour alone: the state is announced too). `plain` words are drawn as they are: a value to pick (`__init__.py`) is no Markdown. */
export function OptionRow({
  label,
  on,
  multi,
  plain,
  onPress,
}: {
  label: string;
  on: boolean;
  multi: boolean;
  plain?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Tap
      accessibilityRole={multi ? 'checkbox' : 'radio'}
      accessibilityLabel={plain ? label : plainQuestion(label)}
      accessibilityState={{ selected: on, checked: on }}
      onPress={onPress}
      style={{
        minHeight: 48,
        borderRadius: radii.control,
        backgroundColor: theme.bg,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 8,
      }}
    >
      <Text style={{ flex: 1, ...typo.body, color: theme.ink }}>{plain ? label : <QuestionWords text={label} />}</Text>
      {on ? (
        <Icon name="checkmark" glyph="✓" size={22} color={theme.accent} />
      ) : (
        <View style={{ width: 20, height: 20, borderRadius: radii.pill, borderWidth: 1.5, borderColor: theme.ink2 }} />
      )}
    </Tap>
  );
}

/** Your own words grow to about five lines, then scroll. */
const OWN_WORDS_MAX = 132;

type Question = { id: string; question?: string; header?: string; options?: { label: string }[]; isOther?: boolean; multiSelect?: boolean };

/** One question: its words, an option row each, and "Something else" as a field when the agent allows it. */
export function QuestionRows({ q, draft, change }: { q: Question; draft: QuestionDraft; change: (draft: QuestionDraft) => void }) {
  const theme = useTheme();
  const words = wordsOf(q, draft);
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ ...typo.subhead, color: theme.ink2 }}>
        <QuestionWords text={q.question ?? q.header ?? ''} />
      </Text>
      {Array.isArray(q.options) &&
        q.options.map((o) => (
          <OptionRow
            key={o.label}
            label={o.label}
            on={draft.picked.includes(o.label)}
            multi={!!q.multiSelect}
            onPress={() => change(picking(q, draft, o.label))}
          />
        ))}
      {q.isOther && (
        <Field
          multiline
          placeholder="Something else"
          value={words}
          onFocus={() => draft.text && !words && change(saying(q, draft, draft.text))}
          onChangeText={(text) => change(saying(q, draft, text))}
          style={{ maxHeight: OWN_WORDS_MAX }}
        />
      )}
    </View>
  );
}
