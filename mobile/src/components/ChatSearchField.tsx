// The home's search field: it takes the header's place, so it is above the keyboard whatever else is on the page, and what it finds starts under it.
import { useState } from 'react';
import { useTheme } from '../theme';
import { typo } from '../typography';
import { Glass, GLASS_SIZE, GlassButton } from '../ui/ds/Glass';
import { TextInput } from '../ui/ds/TextInput';
import { useTranslation } from '../ui/i18n';
import type { ChatSearch } from './ChatSearch';
import { Icon } from './Icon';

/** The words grow with Dynamic Type as far as the field, which is as high as the header's discs, can hold them. */
const FIELD_SCALE_MAX = 1.5;

/** `toTop` brings the page back to its start, where what is found begins. */
export function ChatSearchField({ search, toTop }: { search: ChatSearch; toTop: () => void }) {
  const theme = useTheme();
  const { t } = useTranslation();
  const [text, setText] = useState('');
  return (
    <>
      <Glass shape="capsule" text style={{ flex: 1, paddingLeft: 14, gap: 8 }}>
        <Icon name="magnifyingglass" glyph="⌕" size={17} color={theme.ink2} />
        <TextInput
          autoFocus
          accessibilityLabel={t('homeList.searchChats')}
          placeholder={t('homeList.searchChats')}
          placeholderTextColor={theme.ink2}
          value={text}
          onChangeText={(next) => {
            setText(next);
            search.words.set(next);
            toTop();
          }}
          autoCorrect={false}
          autoCapitalize="none"
          clearButtonMode="while-editing"
          returnKeyType="search"
          maxFontSizeMultiplier={FIELD_SCALE_MAX}
          style={{ flex: 1, height: GLASS_SIZE, paddingRight: 10, ...typo.callout, color: theme.ink }}
        />
      </Glass>
      <GlassButton label={t('homeList.cancel')} onPress={search.hide}>
        <Icon name="xmark" glyph="×" size={20} color={theme.ink} />
      </GlassButton>
    </>
  );
}
