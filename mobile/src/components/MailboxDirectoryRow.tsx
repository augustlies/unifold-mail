import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeProvider';
import { m3Shape, m3Typography } from '../theme/m3Tokens';
import { M3ListItem } from './m3/M3ListItem';
import { AddressText } from './ui/AddressText';

export function MailboxDirectoryRow({ headline, address, selected, leading, trailing }: {
  headline: string; address?: string; selected?: boolean; leading?: ReactNode; trailing?: ReactNode;
}) {
  const { m3Colors } = useTheme();
  if (!address && !selected) return <M3ListItem headline={headline} leading={leading} trailing={trailing} />;

  const foreground = selected ? m3Colors.onSecondaryContainer : m3Colors.onSurface;
  return <View style={{ minHeight: address ? 72 : 56, paddingHorizontal: 16, paddingVertical: 8,
    flexDirection: 'row', alignItems: 'center', gap: 16, borderRadius: selected ? m3Shape.cornerFull : 0,
    backgroundColor: selected ? m3Colors.secondaryContainer : m3Colors.surface }}>
    {leading && <View style={{ width: 40, minHeight: 40, justifyContent: 'center' }}>{leading}</View>}
    <View style={{ flex: 1 }}>
      <Text style={[m3Typography.bodyLg, { color: foreground }]}>{headline}</Text>
      {address && <AddressText address={address} style={[m3Typography.bodyMd,
        { color: selected ? foreground : m3Colors.onSurfaceVariant }]} />}
    </View>
    {trailing}
  </View>;
}
