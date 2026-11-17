/**
 * 归一（Unifold）安卓邮箱地址单行文本（M9-FIX3 / M9-FIX3b）。
 *
 * 地址是一个整体：放得下就整行显示，放不下用中间省略（`ellipsizeMode="middle"`）保住开头
 * 与域名结尾，并把完整地址挂到 `accessibilityLabel` 上让读屏念全址——绝不出现「截掉一半又
 * 没有省略号」的哑截断。`flexShrink: 1` 保证它永远由父容器约束宽度、由本组件自己算省略，
 * 而不是溢出后被父级硬裁。
 *
 * M9-FIX3b：本组件**不接受** `selectable`。安卓 TextView 在可选中（textIsSelectable）时
 * 不画省略号，长地址会变成没有省略号的哑截断，所以单行地址永远不可选中；复制地址的需求
 * 以后另做（例如长按弹菜单），不在本组件里开。
 */
import { StyleSheet, Text, type StyleProp, type TextStyle } from 'react-native';

export interface AddressTextProps {
  /** 完整地址：既是文本内容，也是读屏标签。 */
  address: string;
  /** 字体 / 颜色等外观，由调用方按场景传（地址行一般是等宽小字）。 */
  style?: StyleProp<TextStyle>;
  testID?: string;
}

/** 单行中间省略的邮箱地址（不可选中，保证省略号一定画得出来）。 */
export function AddressText({ address, style, testID }: AddressTextProps) {
  return (
    <Text
      testID={testID}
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
