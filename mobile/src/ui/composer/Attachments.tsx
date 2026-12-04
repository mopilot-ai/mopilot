// The attached files in the rebuilt composer: thumbnails with Remove, a progress mark while uploading, Retry on a failed one and "That picture is too large." for a picture over the Mac's limit (plan R6), drawn from plain tiles.
import { useState } from 'react';
import { Image as Thumbnail, Text, View } from 'react-native';
import { MAX_FILE_BYTES } from '../../../../shared/remote/schema.mjs';
import { ImageViewer } from '../../components/ImageViewer';
import { pictureSource } from '../../presentation/messagePictures';
import { bytesOf } from '../../remote/upload';
import type { Item } from '../../remote/useAttachments';
import { typo } from '../../typography';
import { copy, useCopyLanguage } from './copy';
import { FileText, X } from './icons';
import { colors, feedback, radii, spacing, themedStyleSheet, useMobileColorScheme } from './theme';
import type { AttachmentView } from '../items/viewModels';
import { Tap } from '../ds/Tap';

/** One attachment as the strip draws it: the view-model's tile and what its state needs to say. */
export type AttachmentTile = AttachmentView & {
  /** Upload progress, 0 to 100, while `uploading`. */
  percent: number;
  /** Why a failed upload failed, in the Mac's or the phone's words. */
  reason: string;
  /** The upload was called off (it can be tried again, like a failed one). */
  cancelled: boolean;
  /** A picture over the Mac's size limit: trying again cannot help, so it only offers Remove. */
  tooLarge: boolean;
};

/** The tiles for the composer's attachments, in order; `id` is the attachment's key as text. */
export function attachmentTiles(items: Item[]): AttachmentTile[] {
  return items.map((item) => {
    const image = item.file.mime.startsWith('image/');
    const failed = item.state === 'failed' || item.state === 'cancelled';
    return {
      id: String(item.key),
      kind: image ? 'image' : 'file',
      name: item.file.name,
      ...(image ? { uri: pictureSource(item.file) } : {}),
      state: item.state === 'sending' ? 'uploading' : failed ? 'failed' : 'ready',
      percent: Math.min(100, Math.round((item.sent / Math.max(1, item.total)) * 100)),
      reason: item.error ?? '',
      cancelled: item.state === 'cancelled',
      tooLarge: image && item.state === 'failed' && bytesOf(item.file) > MAX_FILE_BYTES,
    };
  });
}

/** What a screen reader says of one tile. */
export const tileWords = (t: AttachmentTile): string =>
  t.tooLarge
    ? `${t.name}, ${copy('composer.tooLarge')}`
    : t.state === 'uploading'
      ? copy('composer.attachment.sending', { name: t.name, percent: t.percent })
      : t.state === 'ready'
        ? copy('composer.attachment.done', { name: t.name })
        : t.cancelled
          ? copy('composer.attachment.cancelled', { name: t.name })
          : copy('composer.attachment.failed', { name: t.name, reason: t.reason });

export type AttachmentTilesProps = {
  tiles: AttachmentTile[];
  onRemove: (id: string) => void;
  onRetry: (id: string) => void;
  /** A picture was tapped; not offered while it uploads or when it failed. */
  onOpen: (id: string) => void;
};

export function AttachmentTiles({ tiles, onRemove, onRetry, onOpen }: AttachmentTilesProps) {
  useCopyLanguage();
  useMobileColorScheme();
  if (!tiles.length) return null;
  return (
    <View style={local.strip}>
      {tiles.map((t) => (
        <View key={t.id} style={local.slot}>
          <View accessible accessibilityLabel={tileWords(t)} style={local.tile}>
            {t.kind === 'image' ? (
              <Thumbnail source={{ uri: t.uri }} accessibilityLabel={t.name} style={local.fill} />
            ) : (
              <View style={local.file}>
                <FileText size={22} color={colors.textSecondary} />
                <Text numberOfLines={2} style={local.fileName}>
                  {t.name}
                </Text>
              </View>
            )}
            {t.state === 'uploading' && (
              <View style={[local.cover, local.uploading]}>
                <Text style={local.percent}>{`${t.percent}%`}</Text>
              </View>
            )}
            {t.tooLarge && (
              <View style={[local.cover, local.failed]}>
                <Text numberOfLines={3} style={local.tooLarge}>
                  {copy('composer.tooLarge')}
                </Text>
              </View>
            )}
          </View>
          {t.kind === 'image' && t.state === 'ready' && (
            <Tap
              accessibilityRole="button"
              accessibilityLabel={copy('composer.attachment.view', { name: t.name })}
              onPress={() => onOpen(t.id)}
              style={local.cover}
            />
          )}
          {t.state === 'failed' && !t.tooLarge && (
            <Tap
              accessibilityRole="button"
              accessibilityLabel={copy('composer.attachment.retry', { name: t.name })}
              onPress={() => onRetry(t.id)}
              style={[local.cover, local.failed]}
            >
              <View style={local.alert}>
                <Text style={local.alertMark}>!</Text>
              </View>
            </Tap>
          )}
          <Tap
            accessibilityRole="button"
            // no hit slop: the failed tile's mark sits at its centre, and a wider target would take a tap meant for Retry
            accessibilityLabel={copy('composer.attachment.remove', { name: t.name })}
            onPress={() => onRemove(t.id)}
            dimTo={feedback.pressedOpacity}
            style={local.remove}
          >
            <X size={13} color={colors.bgBase} />
          </Tap>
        </View>
      ))}
    </View>
  );
}

/** Today's strip, in the rebuilt look: the composer's attachments, a picture opening full screen. */
export function AttachmentStripV2({
  items,
  retry,
  remove,
}: {
  items: Item[];
  retry: (key: number) => void;
  remove: (key: number) => void;
}) {
  useCopyLanguage();
  // the key of the picture being looked at; it closes with its tile (removed meanwhile)
  const [viewing, setViewing] = useState<number | null>(null);
  const tiles = attachmentTiles(items);
  const images = tiles.filter((t) => t.kind === 'image');
  const looked = images.find((t) => t.id === String(viewing));
  return (
    <>
      <ImageViewer
        uri={looked?.uri ?? null}
        name={looked?.name ?? ''}
        pages={images.map((t) => ({ key: t.id, uri: t.uri!, name: t.name }))}
        index={Math.max(0, looked ? images.indexOf(looked) : 0)}
        onIndex={(to) => setViewing(Number(images[to].id))}
        close={() => setViewing(null)}
      />
      <AttachmentTiles
        tiles={tiles}
        onRemove={(id) => remove(Number(id))}
        onRetry={(id) => retry(Number(id))}
        onOpen={(id) => setViewing(Number(id))}
      />
    </>
  );
}

const TILE = 72;
const local = themedStyleSheet(() => ({
  strip: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  slot: { width: TILE, height: TILE },
  tile: {
    width: TILE,
    height: TILE,
    borderRadius: radii.surface,
    overflow: 'hidden',
    backgroundColor: colors.bgRaised,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fill: { width: TILE, height: TILE },
  file: { alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm },
  fileName: { ...typo.caption2, color: colors.textSecondary, textAlign: 'center' },
  cover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radii.surface,
  },
  uploading: { backgroundColor: 'rgba(0,0,0,0.4)' },
  failed: { backgroundColor: 'rgba(0,0,0,0.45)' },
  percent: { ...typo.subheadSemibold, color: '#ffffff' },
  tooLarge: { ...typo.caption2, color: '#ffffff', textAlign: 'center', paddingHorizontal: spacing.xs },
  alert: {
    width: 28,
    minHeight: 28,
    aspectRatio: 1,
    borderRadius: 14,
    backgroundColor: colors.statusRed,
    alignItems: 'center',
    justifyContent: 'center',
  },
  alertMark: { ...typo.calloutSemibold, color: '#ffffff' },
  remove: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 24,
    minHeight: 24,
    aspectRatio: 1,
    borderRadius: 12,
    backgroundColor: colors.textPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
