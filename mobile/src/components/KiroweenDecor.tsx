/**
 * Kiroween 边缘装饰层。
 *
 * 仅在 `skin === 'kiroween'` 时挂载；`porcelain` 下返回 `null`（零节点）。
 * 全程 `pointerEvents="none"`、`accessible={false}`、`importantForAccessibility="no-hide-descendants"`，
 * 不进入无障碍树、不拦截触摸；系统「减少动画」开启时停动。
 */
import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '../theme/ThemeProvider';
import { kiroweenDecor, space } from '../theme/tokens';
import { BatArt, CobwebArt, GhostArt, MoonArt, PumpkinArt, TombstoneArt } from './KiroweenArt';

export interface KiroweenDecorProps {
  /** 装饰布局变体：`login` 为登录页四角边缘，`scaffold` 为主壳顶部轻点缀。 */
  variant?: 'login' | 'scaffold';
  testID?: string;
}

const FLOAT_DISTANCE = 5;
const FLOAT_DURATION_MS = 2600;

export function KiroweenDecor({ variant = 'scaffold', testID = 'kiroween-decor' }: KiroweenDecorProps) {
  const { skin = 'porcelain', scheme = 'light', reduceMotion = false } = useTheme();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const floatAnim = useRef(new Animated.Value(0)).current;

  const active = skin === 'kiroween';

  useEffect(() => {
    if (!active || reduceMotion) {
      floatAnim.setValue(0);
      return;
    }
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(floatAnim, {
          toValue: 1,
          duration: FLOAT_DURATION_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
        Animated.timing(floatAnim, {
          toValue: 0,
          duration: FLOAT_DURATION_MS,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [active, reduceMotion, floatAnim]);

  if (!active) return null;

  const decorColors = kiroweenDecor[scheme];
  const isShort = height < 660;
  const isLandscape = width > height;
  const scale = isShort || isLandscape ? 0.78 : 1;
  const translateY = floatAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, reduceMotion ? 0 : -FLOAT_DISTANCE],
  });

  if (variant === 'scaffold') {
    return (
      <View
        testID={testID}
        pointerEvents="none"
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={[StyleSheet.absoluteFill, styles.container]}
      >
        <View style={[styles.topLeft, { top: insets.top, left: insets.left, opacity: 0.45 }]}>
          <CobwebArt size={Math.round(52 * scale)} colors={decorColors} />
        </View>
        <View style={[styles.topRight, { top: insets.top + space.xs, right: insets.right + space.sm, opacity: 0.55 }]}>
          <MoonArt size={Math.round(30 * scale)} colors={decorColors} />
          {!isShort ? (
            <Animated.View style={[styles.scaffoldBat, { transform: [{ translateY }] }]}>
              <BatArt size={Math.round(28 * scale)} colors={decorColors} />
            </Animated.View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View
      testID={testID}
      pointerEvents="none"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, styles.container]}
    >
      {!isShort ? (
        <View style={[styles.topLeft, { top: insets.top, left: insets.left, opacity: 0.65 }]}>
          <CobwebArt size={Math.round(68 * scale)} colors={decorColors} />
        </View>
      ) : null}

      <View style={[styles.topRight, { top: insets.top + space.sm, right: insets.right + space.md, opacity: 0.85 }]}>
        <MoonArt size={Math.round(46 * scale)} colors={decorColors} />
        <Animated.View style={[styles.loginBat, { transform: [{ translateY }] }]}>
          <BatArt size={Math.round(38 * scale)} colors={decorColors} />
        </Animated.View>
      </View>

      <View style={[styles.bottomLeft, { bottom: insets.bottom + space.sm, left: insets.left + space.md, opacity: 0.82 }]}>
        <PumpkinArt size={Math.round(42 * scale)} colors={decorColors} />
        {!isShort && !isLandscape ? (
          <Animated.View style={[styles.loginGhost, { transform: [{ translateY }] }]}>
            <GhostArt size={Math.round(34 * scale)} colors={decorColors} />
          </Animated.View>
        ) : null}
      </View>

      {!isShort && !isLandscape ? (
        <View style={[styles.bottomRight, { bottom: insets.bottom + space.sm, right: insets.right + space.md, opacity: 0.65 }]}>
          <TombstoneArt size={40} colors={decorColors} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { zIndex: 0, overflow: 'hidden' },
  topLeft: { position: 'absolute' },
  topRight: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: space.xs },
  bottomLeft: { position: 'absolute', flexDirection: 'row', alignItems: 'flex-end', gap: space.xs },
  bottomRight: { position: 'absolute' },
  scaffoldBat: { marginTop: space.xs },
  loginBat: { marginTop: space.md },
  loginGhost: { marginBottom: space.xs },
});
