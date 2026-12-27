// The row under the chats that reads the next page; it says so while the page is on its way.
import { useTranslation } from '../ui/i18n';
import { FoldRow } from './HomeSections';

export function LoadMoreChats({ loading, disabled, onPress }: { loading: boolean; disabled: boolean; onPress: () => void }) {
  const { t } = useTranslation();
  return <FoldRow label={loading ? t('homeList.loading') : t('homeList.loadMore')} disabled={loading || disabled} onPress={onPress} />;
}
