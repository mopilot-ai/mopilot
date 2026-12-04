// The "Up next" list under the composer: one card per message waiting for its turn, each with its status line and Retry, Edit and Remove, an in-place editor, drawn from plain view-model rows (plan R6, queued editor).
import { Fragment, useState, type ReactNode } from 'react';
import { Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { Field } from '../../components/ui';
import { QueuedCardText } from '../../../vendor/orca/composer/queued/QueuedCardText';
import { QUEUED_ROW_NARROW_WIDTH, queuedMessageStyles as styles } from '../../../vendor/orca/composer/queued/queuedMessageStyles';
import { typo } from '../../typography';
import { copy, useCopyLanguage } from './copy';
import { Alert, Clock, Image, Pencil, Trash } from './icons';
import { colors, feedback, radii, spacing, themedStyleSheet, useMobileColorScheme } from './theme';
import { Tap } from '../ds/Tap';

/** One waiting message as the list draws it. */
export type QueuedRow = {
  id: string;
  /** The message's own words: what the editor starts from. */
  text: string;
  /** What the card shows: the words, or a count of pictures or files for a message that has none. */
  line: string;
  /** Local previews of the pictures that go with it. */
  pictures: string[];
  /** Pictures that go with it and have no preview on this phone (a count only). */
  images: number;
  /** Files that go with it: a message with files may be saved without words. */
  attachments: number;
  state: 'queued' | 'sending' | 'failed';
  /** The quiet line: waiting for the Mac, going now, or why it did not go. */
  statusLine: string;
  /** `inline` edits the words here; `takeBack` hands the message back to the composer; null where editing is not offered or the message already went out. */
  edit: 'inline' | 'takeBack' | null;
  /** A refused message that can be sent again. */
  retry: boolean;
  /** The message can be taken out of the queue. */
  remove: boolean;
};

export type QueuedEditorProps = {
  rows: QueuedRow[];
  /** Edit was tapped: for `takeBack` rows this is the call that takes the message back. */
  onEdit: (id: string) => void;
  /** Rewrites a waiting message; true when the queue took the new words (the editor then closes). */
  onSave: (id: string, text: string) => boolean;
  /** An edit was discarded. */
  onCancel: (id: string) => void;
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  /** The row's pictures, drawn above its words. */
  media?: (row: QueuedRow) => ReactNode;
  /** Wraps one finished card (the chat's rise-in and its pin); the result takes the card's place in the list. */
  frame?: (frame: { id: string; index: number; last: boolean; children: ReactNode }) => ReactNode;
  onLayout?: (event: LayoutChangeEvent) => void;
  /** Where the cards' box starts under the heading; it may be heard before or after a card's own place. */
  onBoxLayout?: (y: number) => void;
};

/** A small text action on a card, with a full-size target. */
function Action({
  icon,
  title,
  label,
  onPress,
  disabled = false,
}: {
  icon?: ReactNode;
  title: string;
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <Tap
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      hitSlop={8}
      dimTo={feedback.pressedOpacity}
      style={[local.action, disabled && { opacity: feedback.disabledOpacity }]}
    >
      {icon}
      <Text style={styles.actionLabel}>{title}</Text>
    </Tap>
  );
}

export function QueuedEditor({
  rows,
  onEdit,
  onSave,
  onCancel,
  onRemove,
  onRetry,
  media,
  frame,
  onLayout,
  onBoxLayout,
}: QueuedEditorProps) {
  useCopyLanguage();
  useMobileColorScheme();
  const narrow = useWindowDimensions().width < QUEUED_ROW_NARROW_WIDTH;
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  // the whole message is open on one card at a time
  const [open, setOpen] = useState<string | null>(null);
  if (!rows.length) return null;
  return (
    <View onLayout={onLayout} style={styles.closedList}>
      <Text accessibilityRole="header" style={local.title}>
        {copy('composer.queued.title')}
      </Text>
      <View style={styles.closedBox} onLayout={(event) => onBoxLayout?.(event.nativeEvent.layout.y)}>
        {rows.map((row, index) => {
          // the message went out (or was refused) while it was being edited: the edit has nowhere to land
          const mine = row.edit === 'inline' && editing?.id === row.id ? editing : null;
          const failed = row.state === 'failed';
          const card = (
            <View testID="queued-card-row" style={[styles.card, index > 0 && styles.divided]}>
              <View style={styles.textColumn}>
                <View style={[styles.metaLine, local.meta]}>
                  {failed && <Alert size={12} color={colors.statusRed} />}
                  {row.state === 'queued' && <Clock size={12} color={colors.textSecondary} />}
                  <Text style={[styles.metaText, failed && local.failed]} numberOfLines={2}>
                    {row.statusLine}
                  </Text>
                  {row.images > 0 && (
                    <View
                      style={[styles.metaLine, styles.metaFixed]}
                      accessible
                      accessibilityLabel={copy(row.images === 1 ? 'composer.queued.picture_one' : 'composer.queued.picture_other', {
                        count: row.images,
                      })}
                    >
                      <Image size={12} color={colors.textSecondary} />
                      <Text style={styles.metaText}>{row.images}</Text>
                    </View>
                  )}
                </View>
                {media?.(row)}
                {mine ? (
                  <Field
                    multiline
                    autoFocus
                    accessibilityLabel={copy('composer.queued.a11y.edit')}
                    value={mine.text}
                    onChangeText={(text) => setEditing({ id: row.id, text })}
                    style={local.field}
                  />
                ) : (
                  <View style={local.body}>
                    <QueuedCardText
                      text={row.line}
                      lines={narrow ? 2 : 1}
                      expanded={open === row.id}
                      onToggle={() => setOpen(open === row.id ? null : row.id)}
                    />
                  </View>
                )}
                <View style={local.actions}>
                  {mine ? (
                    <>
                      <Action
                        title={copy('composer.queued.cancel')}
                        label={copy('composer.queued.a11y.discard')}
                        onPress={() => {
                          setEditing(null);
                          onCancel(row.id);
                        }}
                      />
                      <Action
                        title={copy('composer.queued.save')}
                        label={copy('composer.queued.a11y.save')}
                        disabled={!mine.text.trim() && !row.attachments}
                        onPress={() => {
                          if (onSave(row.id, mine.text)) setEditing(null);
                        }}
                      />
                    </>
                  ) : (
                    <>
                      {row.retry && (
                        <Action
                          title={copy('composer.queued.retry')}
                          label={copy('composer.queued.a11y.retry')}
                          onPress={() => onRetry(row.id)}
                        />
                      )}
                      {row.edit && (
                        <Action
                          icon={<Pencil size={12} color={colors.textPrimary} />}
                          title={copy('composer.queued.edit')}
                          label={copy('composer.queued.a11y.edit')}
                          onPress={() => {
                            if (row.edit === 'inline') setEditing({ id: row.id, text: row.text });
                            onEdit(row.id);
                          }}
                        />
                      )}
                      {row.remove && (
                        <Action
                          icon={<Trash size={12} color={colors.textPrimary} />}
                          title={copy('composer.queued.remove')}
                          label={copy('composer.queued.a11y.remove')}
                          onPress={() => onRemove(row.id)}
                        />
                      )}
                    </>
                  )}
                </View>
              </View>
            </View>
          );
          return (
            <Fragment key={row.id}>{frame ? frame({ id: row.id, index, last: index === rows.length - 1, children: card }) : card}</Fragment>
          );
        })}
      </View>
    </View>
  );
}

const local = themedStyleSheet(() => ({
  title: { ...typo.caption, color: colors.textMuted, paddingHorizontal: spacing.md, paddingBottom: spacing.xs },
  meta: { paddingTop: spacing.sm, paddingHorizontal: spacing.md },
  failed: { color: colors.statusRed },
  body: { paddingHorizontal: spacing.md },
  field: {
    marginHorizontal: spacing.md,
    marginTop: spacing.xs,
    borderWidth: 0,
    borderRadius: radii.control,
    backgroundColor: colors.bgRaised,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    color: colors.textPrimary,
  },
  actions: { flexDirection: 'row', gap: spacing.lg, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
  action: { minHeight: 32, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
}));
