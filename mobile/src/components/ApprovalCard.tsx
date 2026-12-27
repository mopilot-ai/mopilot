// An approval in the chat as design-v2 draws it: the question with "1 of 3", the exact command in mono (4 lines, then "Show all"), Deny beside the narrowest Allow, and the card's other choices behind links.
import { useRef, useState } from 'react';
import { Text, useColorScheme, View, type TextLayoutEvent } from 'react-native';
import { Tap } from '../ui/ds/Tap';
import { radii } from '../ui/ds/tokens';
import { APPROVAL_OFFLINE_LINE, useMacLink } from '../macLink';
import { monoFamily } from '../fonts';
import { useTheme } from '../theme';
import type { CardData } from './RequestCard';
import { TargetLine } from './TargetLine';
import { HoldPress } from './HoldPress';
import { splitApprovalRisk } from '../presentation/approvalRisk';
import { RiskNote } from './RiskNote';
import { useLargeText } from '../useLargeText';
import { typo } from '../typography';
import { APPROVAL_LOCK_MS, COMMAND_LINES, isHidden, isPathLine, offersWider, positionWords, type Stack } from './approvalCardModel';

type Choice = NonNullable<CardData['choices']>[number];

/** One 44 pt pill: the primary one filled in ink, the refusal on the page colour. A `hold` pill answers only to a hold, fills as it is held, and says so in its label. */
function Pill({
  title,
  onPress,
  primary = false,
  disabled,
  hold = false,
  deny = false,
}: {
  title: string;
  onPress: () => void;
  primary?: boolean;
  disabled: boolean;
  hold?: boolean;
  /** A refusal: a held one reads "Hold to deny". */
  deny?: boolean;
}) {
  const theme = useTheme();
  // at a large text size the label wraps instead of being cut ("Allo…"), and the button takes the row to itself (the card stacks them)
  const large = useLargeText();
  // a refusal sits one step lighter than the card in the dark and when stacked, where the page colour would read as a hole
  const lifted = useColorScheme() === 'dark' || large;
  const style = {
    ...(large ? { alignSelf: 'stretch' as const } : { flex: 1 }),
    minHeight: 44,
    borderRadius: radii.pill,
    paddingHorizontal: 12,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    backgroundColor: primary ? theme.btn : lifted ? theme.fill2 : theme.bg,
    opacity: disabled ? 0.45 : 1,
  };
  const ink = primary ? theme.btnInk : theme.ink;
  const text = (words: string) => (
    <Text numberOfLines={large ? undefined : 1} style={{ ...typo.calloutSemibold, color: ink, textAlign: 'center' }}>
      {words}
    </Text>
  );
  if (hold) {
    const hint = deny ? 'Hold to deny' : 'Hold to allow';
    // the card's own label stays (two held allows must differ); the second line says to hold
    return (
      <HoldPress label={title} onConfirm={onPress} disabled={disabled} style={style} fill={ink} hint={hint}>
        {text(title)}
        <Text style={{ ...typo.caption2Semibold, color: ink, opacity: 0.7, textAlign: 'center' }}>{hint}</Text>
      </HoldPress>
    );
  }
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={style}
    >
      {text(title)}
    </Tap>
  );
}

/** A text link of the card: 15 / 600 on a 44 pt hit area that reaches into the card's padding. */
function Link({
  title,
  onPress,
  accent = false,
  disabled = false,
}: {
  title: string;
  onPress: () => void;
  accent?: boolean;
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
      style={{ minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.45 : 1 }}
    >
      <Text style={{ ...typo.subheadSemibold, color: accent ? theme.accent : theme.ink2 }}>{title}</Text>
    </Tap>
  );
}

/** What an approval would do, exactly as the computer sent it, for the card that shows it whole: the command in mono, selectable, in a box of the page's colour, since the card around it is grey. */
export function ApprovalAction({ text }: { text: string }) {
  const theme = useTheme();
  return (
    <Text
      selectable
      style={{
        fontFamily: monoFamily(),
        ...typo.mono,
        color: theme.ink,
        backgroundColor: theme.bg,
        borderRadius: radii.control,
        paddingHorizontal: 12,
        paddingVertical: 10,
        overflow: 'hidden',
      }}
    >
      {text}
    </Text>
  );
}

/** The layout of a card's own choices: the narrowest allow is primary, the first refusal is Deny, the rest wait behind links. */
export function approvalLayout(choices: readonly Choice[]): { allow: Choice | null; deny: Choice | null; more: Choice[] } {
  const allow = choices.find((c) => !c.deny) ?? null;
  const deny = choices.find((c) => c.deny) ?? null;
  return { allow, deny, more: choices.filter((c) => c !== allow && c !== deny) };
}

/** A card that is a plain approval: choices to pick and nothing to fill in or read first. */
export const isApproval = (card: CardData) =>
  card.kind !== 'plan' &&
  !card.inApp &&
  !card.url &&
  !card.questions?.length &&
  !card.schema?.properties &&
  Array.isArray(card.choices) &&
  card.choices.length > 0;

/**
 * Renders exactly the choices the card offers, with their own labels, and answers with the key the card gave. "Deny with
 * comment" refuses with the card's Deny and hands the composer to the person (`comment`). While the Mac is away the
 * buttons are off and say why (unless the card came through the machine itself); an answer in flight disables them until the card goes.
 * `position` ("1 of 3") is set when this is one of several: the card then takes no tap for 0.3 s after it appears, so a thumb still
 * aimed at the card before it answers nothing.
 */
export function ApprovalCard({
  card,
  answer,
  comment,
  position = null,
  held = false,
}: {
  card: CardData;
  answer: (key: string) => Promise<boolean>;
  /** Called after a refusal from "Deny with comment": the composer takes focus for what to do instead. */
  comment: () => void;
  position?: Stack['position'];
  /** The chat is not read over the present connection yet: this card may be answered or renamed by then, so nothing is sent before. */
  held?: boolean;
}) {
  const theme = useTheme();
  // a card the machine's own path brought is answered there, so the Mac being away does not hold it
  const online = useMacLink().online || card.viaMachine === true;
  const [more, setMore] = useState(false);
  const [pending, setPending] = useState(false);
  // the whole command was shown: only then is a wider allow offered
  const [shownAll, setShownAll] = useState(false);
  // null until the unseen copy of the command has been laid out: until then the command counts as not fully shown
  const [lineCount, setLineCount] = useState<number | null>(null);
  const inFlight = useRef(false);
  const appearedAt = useRef(Date.now());
  const { allow, deny, more: rest } = approvalLayout(card.choices ?? []);
  async function pick(key: string, then?: () => void) {
    if (inFlight.current) return;
    if (position && Date.now() - appearedAt.current < APPROVAL_LOCK_MS) return;
    inFlight.current = true;
    setPending(true);
    let done = false;
    try {
      done = await answer(key);
    } finally {
      inFlight.current = false;
      // an accepted answer leaves the card disabled until the Mac takes it down
      if (!done) setPending(false);
    }
    if (done) then?.();
  }
  const off = pending || !online || held;
  const large = useLargeText();
  // a tainted turn's reason and quote go under the box, so the box holds the action alone
  const risk = card.detail ? splitApprovalRisk(card.detail) : null;
  const action = risk?.action ?? '';
  const asPath = isPathLine(action);
  const hidden = !asPath && lineCount !== null && isHidden(lineCount);
  // a command not yet laid out may hide its dangerous end: no wider allow until it is measured
  const unmeasured = !!risk && !asPath && lineCount === null;
  const wider = offersWider(hidden || unmeasured, shownAll);
  const careful = !!risk?.warning || !!allow?.hold || !!deny?.hold;
  const widerAllows = wider ? rest.filter((c) => !c.deny) : [];
  // a plain card's one wider allow is a link beside More options; with a risk note or a hold it waits behind More options (gate E1)
  const linked = !careful && widerAllows.length === 1 ? widerAllows[0] : undefined;
  const behind = [...widerAllows.filter((c) => c !== linked), ...(wider ? rest.filter((c) => c.deny) : [])];
  const hasMore = behind.length > 0 || !!deny;
  const onLayout = (e: TextLayoutEvent) => setLineCount(e.nativeEvent.lines.length);
  return (
    <View style={{ backgroundColor: theme.fill, borderRadius: radii.surface, padding: 16, marginTop: 6, marginBottom: 14, gap: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
        <Text accessibilityRole="header" style={{ flex: 1, ...typo.calloutSemibold, color: theme.ink }}>
          {card.title}
        </Text>
        {!!position && (
          <Text accessibilityLabel={positionWords(position)} style={{ ...typo.footnote, color: theme.ink2 }}>
            {positionWords(position)}
          </Text>
        )}
      </View>
      <TargetLine card={card} />
      {!!risk && (
        <Text
          selectable
          // a path keeps its file name; a command wraps (it may break anywhere) up to four lines
          numberOfLines={asPath ? 1 : shownAll ? undefined : COMMAND_LINES}
          ellipsizeMode={asPath ? 'middle' : 'tail'}
          style={{
            fontFamily: monoFamily(),
            ...typo.mono,
            color: theme.ink,
            backgroundColor: theme.bg,
            borderRadius: radii.control,
            paddingHorizontal: 12,
            paddingVertical: 10,
            overflow: 'hidden',
          }}
        >
          {action}
        </Text>
      )}
      {/* the visible box is cut at four lines and then reports only those, so the whole command is measured here, unseen, at the same width */}
      {!!risk && !asPath && (
        <Text
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          pointerEvents="none"
          onTextLayout={onLayout}
          style={{ position: 'absolute', opacity: 0, left: 28, right: 28, top: 0, fontFamily: monoFamily(), ...typo.mono }}
        >
          {action}
        </Text>
      )}
      {!!risk && <RiskNote risk={risk} />}
      {/* not cut to a line: a folder cut short could hide where the command runs */}
      {typeof card.runsOn === 'string' && !!card.runsOn && <Text style={{ ...typo.footnote, color: theme.ink2 }}>{card.runsOn}</Text>}
      <View style={{ flexDirection: large ? 'column' : 'row', gap: 8 }}>
        {deny && <Pill deny title={deny.label} hold={deny.hold} disabled={off} onPress={() => void pick(deny.key)} />}
        {allow && <Pill primary title={allow.label} hold={allow.hold} disabled={off} onPress={() => void pick(allow.key)} />}
      </View>
      {(hidden && !shownAll) || !!linked || (hasMore && !more) ? (
        // the last link's 44 pt hit area reaches into the card's 16 pt padding, so the card ends 16 under the line
        <View
          style={{
            flexDirection: large ? 'column' : 'row',
            justifyContent: 'center',
            alignItems: 'center',
            columnGap: 24,
            marginTop: -12,
            marginBottom: -12,
          }}
        >
          {hidden && !shownAll ? (
            <Link accent title="Show all" onPress={() => setShownAll(true)} />
          ) : linked ? (
            <Link accent disabled={off} title={linked.label} onPress={() => void pick(linked.key)} />
          ) : null}
          {hasMore && !more && <Link title="More options" onPress={() => setMore(true)} />}
        </View>
      ) : null}
      {more && (
        <View style={{ gap: 8 }}>
          {behind.map((choice) => (
            <View key={choice.key} style={{ flexDirection: 'row' }}>
              <Pill title={choice.label} hold={choice.hold} deny={choice.deny} disabled={off} onPress={() => void pick(choice.key)} />
            </View>
          ))}
          {deny && (
            <View style={{ flexDirection: 'row' }}>
              <Pill title="Deny with comment" disabled={off} onPress={() => void pick(deny.key, comment)} />
            </View>
          )}
        </View>
      )}
      {pending && online && <Text style={{ ...typo.footnote, color: theme.ink2, textAlign: 'center' }}>Sending…</Text>}
      {!online && <Text style={{ ...typo.footnote, color: theme.ink2, textAlign: 'center' }}>{APPROVAL_OFFLINE_LINE}</Text>}
    </View>
  );
}
