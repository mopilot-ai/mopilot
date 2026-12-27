// Render the choices and input fields the desktop actually offers for a pending request; a plain approval keeps a grey hand (as a waiting card has) and the command in mono.
import { radii } from '../ui/ds/tokens';
import { useRef, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { Button, Field, useStyles } from './ui';
import { useTheme } from '../theme';
import { APPROVAL_OFFLINE_LINE, useMacLink } from '../macLink';
import { cardOfFields } from '../chat/useFieldInSight';
import { typo } from '../typography';
import { CardButton, CardLink, CardTitle, OptionRow, QuestionRows } from './QuestionStep';
import type { Data } from '../presentation/thread';
import { answersOf, NOTHING } from '../presentation/questionDraft';
import { useCardAnswers } from '../cardAnswers';
import { receiptLine, type Receipt } from '../presentation/receipts';
import { plainQuestion } from '../../../shared/questionText.mjs';
import { Markdown } from './Markdown';
import { TargetLine } from './TargetLine';
import { RiskNote } from './RiskNote';
import { splitApprovalRisk } from '../presentation/approvalRisk';
import { WaitingCard } from './WaitingCard';
import { ApprovalAction, isApproval } from './ApprovalCard';
import { Icon } from './Icon';
type Choice = { key: string; label: string; deny?: boolean; hold?: boolean };
type Question = { id: string; question?: string; header?: string; options?: { label: string }[]; isOther?: boolean; multiSelect?: boolean };
type FieldSchema = { title?: string; description?: string; type?: string; enum?: unknown[]; enumLabels?: string[] };
export type CardData = {
  id: string | number;
  title: string;
  rev: number;
  detail?: string | null;
  /** Where an approval's action runs, "<computer> · <folder>" (shared/runsOn.mjs): sent by a Mac with `chat.approvalTarget` on, or worded here for a machine's own card. */
  runsOn?: string;
  /** An approval's destination as the Mac words it (a sanitised site label, never a url); a card without one has no line. */
  to?: string;
  inApp?: boolean;
  questions?: Question[];
  schema?: { properties?: Record<string, FieldSchema> };
  url?: string;
  choices?: Choice[];
  /** `plan`: a plan waiting for approval; `plan` is what to read before approving it. */
  kind?: string;
  plan?: { text: string; clipped?: boolean; file?: string };
  /** `mac-only`: only the Mac finishes it (a payment, a sign-in, a check); the phone shows `waitingCopy` and offers nothing. */
  where?: 'phone' | 'mac-only';
  waitingCopy?: string;
  /** The card came through the machine's own path (not the Mac): it is answered there, whether or not the Mac is up. */
  viaMachine?: true;
};
export const cardKey = (card: CardData) => JSON.stringify([card.id, card.rev]);
/** The plan card's refusal asks for changes: the plan is not approved, and the user says what to change in the chat. */
export const asksForChanges = (card: CardData, key: string) => card.kind === 'plan' && !!card.choices?.some((c) => c.key === key && c.deny);
export function RequestCard({
  card,
  chatId,
  answer,
  answered = false,
  receipt = null,
  sticky = false,
  held = false,
}: {
  card: CardData;
  /** The chat it waits in: what is answered so far is kept for it. */
  chatId?: string;
  answer: (key: string, values?: Data) => Promise<boolean>;
  /** Someone else (the Mac, another phone) answered this card first. */
  answered?: boolean;
  /** The card was answered and says where; it keeps its title and loses its buttons. */
  receipt?: Receipt | null;
  /** In a sheet: the body scrolls and the choices stay below it. */
  sticky?: boolean;
  /** The chat is not read over the present connection yet: this card may be answered or renamed by then, so nothing is sent before. */
  held?: boolean;
}) {
  const styles = useStyles();
  const theme = useTheme();
  const questions = Array.isArray(card.questions) ? card.questions : [];
  // several questions are asked one at a time ("2 of 3")
  const { step, values, drafts, change, sent } = useCardAnswers(chatId, cardKey(card), [questions, card.schema]);
  const setStep = (to: number) => change(() => ({ step: to }));
  const setValues = (to: Data) => change(() => ({ values: to }));
  /** What goes out: the form's values and each question's answer. A question left alone or skipped is not in it. */
  const given = (asked = drafts): Data => {
    const answers = questions.map((q) => [q.id, answersOf(q, asked[q.id] ?? NOTHING)] as const);
    return { ...values, ...Object.fromEntries(answers.filter(([, words]) => words.length)) };
  };
  const [pending, setPending] = useState(false);
  // while the computer is away the answer can still be made (picks, words, steps); only what sends it is off
  const away = !useMacLink().online && card.viaMachine !== true;
  const off = pending || away || held;
  const inFlight = useRef(false);
  async function submit(key: string, answers: Data = given()) {
    if (inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    let answered = false;
    try {
      answered = await answer(key, answers);
      if (answered) sent();
    } finally {
      inFlight.current = false;
      // an accepted answer leaves the card disabled until the Mac takes it down, so a second tap cannot read as "answered elsewhere"
      if (!answered) setPending(false);
    }
  }
  // only the Mac finishes this one (a payment, a sign-in): its words, and nothing to press, wherever the card is drawn
  if (card.where === 'mac-only') return <WaitingCard card={card} />;
  const done = receipt ?? (answered ? ({ by: 'mac' } as const) : null);
  const Box = View;
  const choices = Array.isArray(card.choices) ? card.choices : [];
  // one main action: the first choice that is not a refusal; the others are quieter, and the refusal is red text
  const main = choices.find((c) => !c.deny);
  const others = choices.filter((c) => c !== main);
  // a plain approval (choices and nothing to fill in) reads as the chat's approval card does, wherever it is drawn: MoMo's chat
  const approval = isApproval(card);
  // a tainted turn's reason goes under the action, as on the approval card
  const risk = card.detail ? splitApprovalRisk(card.detail) : null;
  const current = questions[step];
  // before the last question the card steps on; the card's own choices come with the last one
  const stepping = !done && questions.length > 1 && step < questions.length - 1;
  // a held main choice keeps its own button; with no main choice there is nothing to send, so only the steps are drawn
  const stepRow = !done && questions.length > 1 && (stepping || (!!main && !main.hold));
  // on the last question the card's main choice sends the answers; before it the buttons step on
  const closing = stepping ? undefined : main;
  const body = (
    <>
      {approval && !done ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon name="hand.raised" glyph="✋" size={16} color={theme.ink2} />
          <View style={{ flex: 1 }}>
            <CardTitle title={card.title} />
          </View>
        </View>
      ) : (
        <CardTitle
          // a machine names the card by its question, with the agent's Markdown marks; any other title is shown as it is
          title={questions.length ? plainQuestion(card.title) : card.title}
          position={questions.length > 1 ? `${step + 1} of ${questions.length}` : undefined}
        />
      )}
      {done ? (
        <Text accessibilityRole="alert" style={styles.muted}>
          {receiptLine(done)}
        </Text>
      ) : null}
      {!done && <TargetLine card={card} />}
      {!done && !!risk && (approval ? <ApprovalAction text={risk.action} /> : <Text style={styles.text}>{risk.action}</Text>)}
      {!done && !!risk && <RiskNote risk={risk} />}
      {!done && card.kind === 'plan' && !!card.plan && (
        <View style={{ gap: 8 }}>
          <ScrollView nestedScrollEnabled scrollEnabled={!sticky} style={sticky ? undefined : { maxHeight: 320 }}>
            {/* a plan is Markdown the agent wrote: read as headings and lists, never as raw marks */}
            {card.plan.text ? (
              <Markdown text={card.plan.text} />
            ) : (
              <Text style={styles.text}>This plan has no text. Read it on your Mac.</Text>
            )}
          </ScrollView>
          {card.plan.clipped && <Text style={styles.muted}>Only the start of the plan is shown. Read the rest on your Mac.</Text>}
          {!!card.plan.file && <Text style={styles.muted}>Saved as {card.plan.file}</Text>}
        </View>
      )}
      {!done && card.inApp ? <Text style={styles.muted}>Finish this request on your computer.</Text> : null}
      {!done && !!current && (
        <QuestionRows
          // each question has its own field, so one never opens with the keyboard or the caret of the one before
          key={current.id}
          q={current}
          draft={drafts[current.id] ?? NOTHING}
          change={(draft) => change((now) => ({ drafts: { ...now.drafts, [current.id]: draft } }))}
        />
      )}
      {!done &&
        card.schema?.properties &&
        Object.entries(card.schema.properties).map(([key, field]) => (
          <View key={key} style={{ gap: 8 }}>
            <Text style={styles.text}>{field.title ?? key}</Text>
            {Array.isArray(field.enum) ? (
              field.enum.map((option: unknown, i: number) => (
                // the rows a question's options have
                <OptionRow
                  key={JSON.stringify(option)}
                  label={field.enumLabels?.[i] ?? String(option)}
                  plain
                  on={values[key] === option}
                  multi={false}
                  onPress={() => setValues({ ...values, [key]: option })}
                />
              ))
            ) : field.type === 'boolean' ? (
              // two rows and not a switch: one that is off would look like an answer nobody gave
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {[true, false].map((value) => (
                  <View key={String(value)} style={{ flex: 1 }}>
                    <OptionRow
                      label={value ? 'Yes' : 'No'}
                      on={values[key] === value}
                      multi={false}
                      onPress={() => setValues({ ...values, [key]: value })}
                    />
                  </View>
                ))}
              </View>
            ) : (
              <Field
                placeholder={field.description ?? key}
                value={typeof values[key] === 'string' ? String(values[key]) : values[key] === undefined ? '' : JSON.stringify(values[key])}
                onChangeText={(v) => {
                  if (field.type === 'string' || !field.type) setValues({ ...values, [key]: v });
                  else {
                    try {
                      setValues({ ...values, [key]: JSON.parse(v) });
                    } catch {
                      setValues({ ...values, [key]: v });
                    }
                  }
                }}
              />
            )}
          </View>
        ))}
      {!done && card.url && <Text style={styles.muted}>Open this request on your computer: {card.url}</Text>}
    </>
  );
  const foot = (
    <>
      {!done && stepRow && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <CardButton
            title="Skip"
            disabled={closing ? off : pending}
            onPress={() => {
              const { [current.id]: _skipped, ...rest } = drafts;
              change(() => ({ drafts: rest }));
              if (closing) void submit(closing.key, given(rest));
              else setStep(step + 1);
            }}
          />
          <CardButton
            primary
            title={closing ? closing.label : 'Next'}
            disabled={closing ? off : pending}
            onPress={() => {
              if (closing) void submit(closing.key);
              else setStep(step + 1);
            }}
          />
        </View>
      )}
      {!done && !stepRow && !!main && (
        // a held choice keeps the button that fills as it is held; every other one is the card's 44 pt pill
        <View style={{ flexDirection: 'row' }}>
          {main.hold ? (
            <View style={{ flex: 1 }}>
              <Button disabled={off} hold title={main.label} onPress={() => void submit(main.key)} />
            </View>
          ) : (
            <CardButton primary disabled={off} title={main.label} onPress={() => void submit(main.key)} />
          )}
        </View>
      )}
      {!done && step > 0 && <CardLink title="Back" onPress={() => setStep(step - 1)} />}
      {/* the refusal stays one tap away on every question, not only the last */}
      {!done && others.length > 0 && (
        <View style={{ flexDirection: 'row', gap: 8 }}>
          {others.map((choice: Choice) => {
            // asking for changes to a plan is not a refusal to warn about: it keeps the card's words
            const title = card.kind === 'plan' && choice.deny ? 'Ask for changes' : choice.label;
            return choice.hold ? (
              <View key={choice.key} style={{ flex: 1 }}>
                <Button secondary hold disabled={off} title={title} onPress={() => void submit(choice.key)} />
              </View>
            ) : (
              <CardButton key={choice.key} disabled={off} title={title} onPress={() => void submit(choice.key)} />
            );
          })}
        </View>
      )}
      {!done && away && choices.length > 0 && (
        <Text style={{ ...typo.footnote, color: theme.ink2, textAlign: 'center' }}>{APPROVAL_OFFLINE_LINE}</Text>
      )}
    </>
  );
  // in a sheet the plan scrolls and its choices stay under the thumb
  if (sticky)
    return (
      <View style={{ flexShrink: 1, gap: 12 }}>
        <ScrollView keyboardShouldPersistTaps="handled" style={{ flexShrink: 1 }} contentContainerStyle={{ gap: 12 }}>
          {body}
        </ScrollView>
        <View style={{ gap: 8 }}>{foot}</View>
      </View>
    );
  return (
    <Box
      ref={cardOfFields}
      style={{ backgroundColor: theme.fill, borderRadius: radii.surface, padding: 16, gap: 12, marginTop: 6, marginBottom: 14 }}
    >
      {body}
      {foot}
    </Box>
  );
}
