import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Elevation, m3Spacing, m3Typography } from '../../theme/m3Tokens';
import { M3IconButton, type M3IconButtonProps } from './M3IconButton';

export interface M3TopAppBarProps {
  title: string;
  subtitle?: string;
  elevated?: boolean;
  leadingAction?: M3IconButtonProps;
  trailingActions?: readonly (M3IconButtonProps & { id: string })[];
}

export function M3TopAppBar({ title, subtitle, elevated = false, leadingAction,
  trailingActions }: M3TopAppBarProps) {
  const { m3Colors: colors } = useTheme();
  const insets = useSafeAreaInsets();
  return <View style={{ paddingTop: insets.top, paddingLeft: insets.left, paddingRight: insets.right,
    backgroundColor: elevated ? colors.surfaceContainer : colors.surface,
    elevation: elevated ? m3Elevation.level2 : m3Elevation.level0 }}>
    <View style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: m3Spacing.xs2,
      paddingHorizontal: m3Spacing.xs2 }}>
      {leadingAction && <M3IconButton {...leadingAction} />}
      <View style={{ flex: 1, minWidth: 0, paddingStart: leadingAction ? 0 : m3Spacing.xs2 }}>
        <Text accessibilityRole="header" numberOfLines={1}
          style={[m3Typography.titleLg, { color: colors.onSurface, includeFontPadding: false }]}>{title}</Text>
        {subtitle !== undefined && <Text numberOfLines={1}
          style={[m3Typography.bodySm, { color: colors.onSurfaceVariant, includeFontPadding: false }]}>{subtitle}</Text>}
      </View>
      {trailingActions?.map(({ id, ...action }) => <M3IconButton key={id} {...action} />)}
    </View>
  </View>;
}
