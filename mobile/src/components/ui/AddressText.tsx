/**
 * 归一（Unifold）安卓邮箱地址单行文本（M9-FIX3）。
 *
 * 地址是一个整体：放得下就整行显示，放不下用中间省略（`ellipsizeMode="middle"`）保住开头
 * 与域名结尾，并把完整地址挂到 `accessibilityLabel` 上让读屏念全址——绝不出现「截掉一半又
 * 没有省略号」的哑截断。`flexShrink: 1` 保证它永远由父容器约束宽度、由本组件自己算省略，
 * 而不是溢出后被父级硬裁。
 */
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

export interface AddressTextProps {
  /** 完整地址：既是文本内容，也是读屏标签。 */
  address: string;
  /** 字体 / 颜色等外观，由调用方按场景传（地址行一般是等宽小字）。 */
  style?: StyleProp<TextStyle>;
  /** 长按可选中复制；所在行本身可点时不要开（会和行点击抢手势）。 */
  selectable?: boolean;
  testID?: string;
}

/** 单行中间省略的邮箱地址。 */
export function AddressText({ address, style, selectable = false, testID }: AddressTextProps) {
  return (
    <Text
      testID={testID}
      selectable={selectable}
      numberOfLines={1}
      ellipsizeMode="middle"
      accessibilityLabel={address}
      style={[styles.address, style]}
    >
      {address}
    </Text>
  );
}

const styles = StyleSheet.create({
  address: { flexShrink: 1 },
});
