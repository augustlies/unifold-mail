import { useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../theme/ThemeProvider';
import { m3Shape, m3Spacing, m3StateLayer, m3Typography } from '../../theme/m3Tokens';

export interface M3NavDestination<Route extends string = string> {
  route: Route;
  label: string;
  icon: (color: string) => ReactNode;
  badge?: ReactNode;
  accessibilityLabel?: string;
}

export interface M3NavBarProps<Route extends string = string> {
  destinations: readonly M3NavDestination<Route>[];
  activeRoute: Route;
  onNavigate: (route: Route) => void;
}

function NavTab<Route extends string>({ destination, selected, onNavigate }: {
  destination: M3NavDestination<Route>;
  selected: boolean;
  onNavigate: (route: Route) => void;
}) {
  const { m3Colors: colors } = useTheme();
  const [focused, setFocused] = useState(false);
  const color = selected ? colors.onSecondaryContainer : colors.onSurfaceVariant;
  return <Pressable accessibilityRole="tab" accessibilityState={{ selected }}
    accessibilityLabel={destination.accessibilityLabel ?? destination.label}
    onPress={() => onNavigate(destination.route)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
    android_ripple={{ color: `${color}1F`, foreground: true }}
    style={{ flex: 1, minWidth: 64, minHeight: 80, alignItems: 'center', justifyContent: 'center',
      borderRadius: m3Shape.cornerLg, overflow: 'hidden', paddingVertical: m3Spacing.xs2 }}>
    {focused && <View pointerEvents="none" style={{ position: 'absolute', inset: 0,
      backgroundColor: color, opacity: m3StateLayer.focus }} />}
    <View accessible={false} importantForAccessibility="no-hide-descendants"
      style={{ alignItems: 'center', justifyContent: 'center', width: '100%' }}>
      <View style={{ position: 'absolute', width: 64, height: 32, borderRadius: m3Shape.cornerFull,
        backgroundColor: selected ? colors.secondaryContainer : undefined }} />
      <View>
        {destination.icon(color)}
        {destination.badge != null && <View style={{ position: 'absolute', bottom: '50%', start: '70%' }}>
          {destination.badge}
        </View>}
      </View>
      <Text numberOfLines={1} style={[m3Typography.labelMd, { color, includeFontPadding: false }]}>
        {destination.label}
      </Text>
    </View>
  </Pressable>;
}

export function M3NavBar<Route extends string>({ destinations, activeRoute, onNavigate }: M3NavBarProps<Route>) {
  const { m3Colors: colors } = useTheme();
  const insets = useSafeAreaInsets();
  return <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.surface,
    paddingBottom: insets.bottom, paddingLeft: insets.left, paddingRight: insets.right }}>
    {destinations.map(destination => <NavTab key={destination.route} destination={destination}
      selected={destination.route === activeRoute} onNavigate={onNavigate} />)}
  </View>;
}
