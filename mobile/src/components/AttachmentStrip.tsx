// The files a message carries, in one row at the top of the composer's card: 64 pt pictures and named files with a ×, a ring while one is sent to the computer, and one line under them for those that did not get there.
import { useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';
import { pictureSource } from '../presentation/messagePictures';
import type { Item } from '../remote/useAttachments';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Tap } from '../ui/ds/Tap';
import { t } from '../ui/i18n';
import { ComposerNote } from './ComposerNote';
import { Icon } from './Icon';
import { ImageViewer } from './ImageViewer';
import { ProgressRing } from './ProgressRing';

const TILE = 64;
/** A file has no picture to know it by: its name needs this width. */
const NAMED = 148;
const RADIUS = 12;
/** How far the × of a tile reaches out of it. It is a button over another one (the picture opens, a failed one is sent again): inside a 56 pt tile it had the very middle, and a tap to see a picture took it out. */
const OUT = 6;
/** What is drawn over a picture, whose own colours are not ours: the same in light and dark. */
const OVER = { glyph: '#ffffff', track: 'rgba(255,255,255,0.35)', close: 'rgba(26,26,24,0.85)' };
const fill = { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' } as const;

const isImage = (item: Item) => item.file.mime.startsWith('image/');
const sourceOf = (item: Item) => pictureSource(item.file);
const percent = (item: Item) => Math.min(100, Math.round((item.sent / Math.max(1, item.total)) * 100));
const lost = (item: Item) => item.state === 'failed' || item.state === 'cancelled';
const stateWords = (item: Item) =>
  item.state === 'sending'
    ? `sending ${percent(item)}%`
    : item.state === 'done'
      ? 'attached'
      : item.state === 'cancelled'
        ? 'cancelled'
        : `failed: ${item.error}`;

export function AttachmentStrip({ items, retry, remove }: { items: Item[]; retry: (key: number) => void; remove: (key: number) => void }) {
  const theme = useTheme();
  // the key of the image being looked at; it closes with the tile (removed meanwhile)
  const [viewing, setViewing] = useState<number | null>(null);
  const images = items.filter(isImage);
  const at = images.findIndex((i) => i.key === viewing);
  const looked = images[at];
  const failed = items.filter(lost);
  if (!items.length) return null;
  return (
    <View style={{ gap: 6 }}>
      <ImageViewer
        uri={looked ? sourceOf(looked) : null}
        name={looked?.file.name ?? ''}
        pages={images.map((i) => ({ key: String(i.key), uri: sourceOf(i), name: i.file.name }))}
        index={Math.max(0, at)}
        onIndex={(to) => setViewing(images[to].key)}
        close={() => setViewing(null)}
      />
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ gap: 8, paddingTop: OUT, paddingRight: OUT }}
        style={{ flexGrow: 0, marginTop: -OUT }}
      >
        {items.map((item) => {
          const width = isImage(item) ? TILE : NAMED;
          return (
            <View key={item.key} style={{ width, height: TILE }}>
              <View
                accessible
                accessibilityLabel={`${item.file.name}, ${stateWords(item)}`}
                style={{
                  width,
                  height: TILE,
                  borderRadius: RADIUS,
                  overflow: 'hidden',
                  backgroundColor: theme.fill,
                  justifyContent: 'center',
                }}
              >
                {isImage(item) ? (
                  <Image source={{ uri: sourceOf(item) }} accessibilityLabel={item.file.name} style={{ width: TILE, height: TILE }} />
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, paddingRight: 30 }}>
                    <Icon name="doc" glyph="▤" size={18} color={theme.ink2} />
                    <Text numberOfLines={2} style={{ ...typo.footnote, color: theme.ink, flex: 1 }}>
                      {item.file.name}
                    </Text>
                  </View>
                )}
                {item.state === 'sending' && (
                  <View style={[fill, { backgroundColor: theme.scrim }]}>
                    <ProgressRing used={percent(item)} box={24} stroke={2.5} color={OVER.glyph} track={OVER.track} />
                  </View>
                )}
              </View>
              {/* a picture opens full screen; not while it uploads, and a failed one's tap is Retry (this sits under it) */}
              {isImage(item) && item.state !== 'sending' && (
                <Tap
                  feel="none"
                  accessibilityRole="button"
                  accessibilityLabel={`View ${item.file.name}`}
                  onPress={() => setViewing(item.key)}
                  style={[fill, { borderRadius: RADIUS }]}
                />
              )}
              {lost(item) && (
                <Tap
                  accessibilityRole="button"
                  accessibilityLabel={`Retry upload of ${item.file.name}`}
                  onPress={() => retry(item.key)}
                  style={[fill, { borderRadius: RADIUS, backgroundColor: theme.scrim }]}
                >
                  <Icon name="arrow.clockwise" glyph="↻" size={18} color={OVER.glyph} />
                </Tap>
              )}
              <Tap
                accessibilityRole="button"
                // no hit slop: what it needs beside its disc it has outward, never toward the middle of the tile
                accessibilityLabel={`Remove ${item.file.name}`}
                onPress={() => remove(item.key)}
                style={{
                  position: 'absolute',
                  top: -OUT,
                  right: -OUT,
                  width: 32,
                  height: 32,
                  paddingTop: OUT + 4,
                  paddingRight: OUT + 4,
                  alignItems: 'flex-end',
                }}
              >
                <View
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: OVER.close,
                  }}
                >
                  <Icon name="xmark" glyph="×" size={10} weight="semibold" color={OVER.glyph} />
                </View>
              </Tap>
            </View>
          );
        })}
      </ScrollView>
      {failed.length > 0 && (
        <ComposerNote
          bad
          text={[t('composer.notAttached', { total: failed.length }), failed[0].error].filter(Boolean).join(' ')}
          action={{
            label: t('composer.retry'),
            onPress: () => {
              for (const item of failed) retry(item.key);
            },
          }}
        />
      )}
    </View>
  );
}
