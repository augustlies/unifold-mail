import { Text, View } from 'react-native';

import type { UnifoldClient } from '@unifold/shared';

import { useAuthStore } from '../auth/authStore';
import { BrandMark } from '../components/BrandMark';
import type { InboxSelection } from '../components/AccountFolderSheet';
import { t } from '../i18n/mobileI18n';
import { useHeadingStyle, useTheme } from '../theme/ThemeProvider';
import { space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { InboxScreen } from './InboxScreen';

export interface MailboxHomeScreenProps {
  client?: UnifoldClient | null;
  initialSelection?: InboxSelection;
  onSearch?: (accountId?: string) => void;
  onOpenThread?: (threadId: string, category?: 'important' | 'promo' | 'billing' | 'otp') => void;
  onOpenOtp?: () => void;
  onCompose?: () => void;
  onAddAccount?: () => void;
  onOpenDrafts?: () => void;
  onComposeMessage?: (mode: 'reply' | 'replyAll' | 'forward', messageId: string) => void;
}

/** 首页直接呈现聚合邮件列表；范围与筛选在列表顶部原地切换。 */
export function MailboxHomeScreen({
  client: injected,
  initialSelection,
  onSearch,
  onOpenThread,
  onOpenOtp,
  onCompose,
  onAddAccount,
  onOpenDrafts,
  onComposeMessage,
}: MailboxHomeScreenProps) {
  const storeClient = useAuthStore((state) => state.client);
  const client = injected === undefined ? storeClient : injected;
  const { colors } = useTheme();
  const headingStyle = useHeadingStyle();
  return (
    <View testID="mailbox-home-screen" style={{ flex: 1 }}>
      <InboxScreen
        client={client}
        initialSelection={initialSelection}
        onSearch={onSearch}
        onOpenThread={onOpenThread}
        onOpenOtp={onOpenOtp}
        onCompose={onCompose}
        onAddAccount={onAddAccount}
        onOpenDrafts={onOpenDrafts}
        onComposeMessage={onComposeMessage}
        homeHeader={(
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
            <BrandMark size={24} accessibilityLabel={t('app.brand')} />
            <Text accessibilityRole="header" style={[headingStyle(typeScale.titleMedium, t('app.brand')), { color: colors.text }]}>{t('app.brand')}</Text>
          </View>
        )}
      />
    </View>
  );
}
