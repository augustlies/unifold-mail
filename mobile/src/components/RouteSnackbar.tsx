import { useIsFocused } from '@react-navigation/native';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { SnackbarHost } from './SnackbarHost';

/** Place feedback inside the focused native screen, above its content. */
export function RouteSnackbar({ children, aboveTabBar = false, enabled = true }: { children: ReactNode; aboveTabBar?: boolean; enabled?: boolean }) {
  const focused = useIsFocused();
  return <View style={{ flex: 1 }}>{children}{focused && enabled ? <SnackbarHost aboveTabBar={aboveTabBar} /> : null}</View>;
}
