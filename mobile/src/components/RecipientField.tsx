/**
 * 归一（Unifold）安卓收件人芯片输入（M9-T08）。
 *
 * 输入停顿 300ms 调 `client.suggestContacts(q)` 拉历史联系人补全（发过信的人优先）；
 * 回车 / 逗号 / 分号 / 空格把当前输入落成芯片，并做基本邮箱格式校验，不合法的留在
 * 输入框里并就地提示。芯片点一下即移除，读屏念「移除 <地址>」；触控区 ≥48dp。
 * M9-FIX3：芯片与补全里的地址走 `AddressText`，长地址单行中间省略而不是硬截尾。
 */
import { X } from 'lucide-react-native';
import { type ReactNode, useLayoutEffect, useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import type { ContactSuggestion, UnifoldClient } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, radius, shadows as shadowTokens, space } from '../theme/tokens';
import { typeScale } from '../theme/typography';
import { AddressText } from './ui/AddressText';

/** 联系人补全的防抖间隔（毫秒）。 */
export const RECIPIENT_DEBOUNCE_MS = 300;

/** 基本邮箱格式：本地部分 + @ + 带点的域名（不追 RFC 全量，够挡手滑）。 */
const EMAIL_PATTERN = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** 校验一个地址是否像邮箱（去空白后判断）。 */
export function isValidRecipient(value: string): boolean {
  return EMAIL_PATTERN.test(value.trim());
}

export interface RecipientFieldProps {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
  /** 联系人补全用；缺省时不请求（预览与旧测试）。 */
  client?: UnifoldClient | null;
  autoFocus?: boolean;
  placeholder?: string;
  testID?: string;
  disabled?: boolean;
  compact?: boolean;
  accessory?: ReactNode;
  onPendingChange?: () => void;
  onRegisterSubmit?: (submit?: (commitInput?: boolean) => { valid: boolean; values: string[]; pending: boolean }) => void;
}

export function RecipientField({ label, value, onChange, client = null, autoFocus = false, placeholder, testID, onRegisterSubmit, onPendingChange, disabled = false, compact = false, accessory }: RecipientFieldProps) {
  const { colors, scheme } = useTheme();
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<ContactSuggestion[]>([]);

  // 防抖补全：只请求当前输入片段，空串或已选过的地址不请求。
  const query = text.trim();
  useEffect(() => {
    if (!focused || !client || query.length === 0 || value.includes(query)) {
      setSuggestions([]);
      return undefined;
    }
    let active = true;
    const timer = setTimeout(() => {
      void client.suggestContacts(query, 5).then(
        (list) => { if (active) setSuggestions(list); },
        () => { if (active) setSuggestions([]); },
      );
    }, RECIPIENT_DEBOUNCE_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [client, focused, query, value]);

  /** 把一批原始输入落成芯片；返回是否全部合法。 */
  const commit = (raw: string[]): boolean => {
    const next = [...value];
    let invalid = '';
    for (const item of raw) {
      const address = item.trim().replace(/^[<"']+|[>"']+$/g, '');
      if (!address) continue;
      if (!isValidRecipient(address)) { invalid = address; continue; }
      if (!next.some((entry) => entry.toLowerCase() === address.toLowerCase())) next.push(address);
    }
    setError(invalid ? t('mobile.compose.recipientInvalid', { value: invalid }) : null);
    if (next.length !== value.length) onChange(next);
    return !invalid;
  };

  // 分隔符一出现就落成芯片，最后一个片段继续留在输入框。
  const change = (next: string) => {
    onPendingChange?.();
    const parts = next.split(/[\s,;]+/);
    if (parts.length === 1) { setText(next); return; }
    const rest = parts.pop() ?? '';
    commit(parts);
    const rejected = parts.filter((item) => item.trim() && !isValidRecipient(item));
    setText([...rejected, rest].filter(Boolean).join(','));
    setSuggestions([]);
  };

  const submit = () => {
    if (commit(text.split(/[,;\s]+/))) setText('');
    setSuggestions([]);
  };

  useLayoutEffect(() => {
    onRegisterSubmit?.((commitInput = false) => {
      const pending = text.split(/[,;\s]+/).map((item) => item.trim()).filter(Boolean);
      const valid = pending.every(isValidRecipient);
      if (commitInput && !valid) setError(t('mobile.compose.recipientInvalid', { value: pending.find((item) => !isValidRecipient(item)) ?? '' }));
      if (commitInput && valid && pending.length) { commit(pending); setText(''); setSuggestions([]); }
      return { valid, pending: Boolean(text.trim()), values: [...value, ...pending.filter(isValidRecipient)] };
    });
    return () => onRegisterSubmit?.(undefined);
  });

  const pick = (suggestion: ContactSuggestion) => {
    commit([suggestion.address]);
    setText('');
    setSuggestions([]);
  };

  const borderColor = error ? colors.destructive : focused ? colors.accent : colors.inputBorder;
  return (
    <View style={styles.field}>
      <View style={compact && [styles.compactRow, { borderBottomColor: focused ? colors.accent : colors.outline }]}>
        <Text style={[typeScale.labelMedium, !compact && styles.label, { color: colors.textMuted }]}>{label}</Text>
        <View style={[styles.frame, compact ? styles.compactFrame : { borderColor, borderWidth: focused || error ? 2 : 1, backgroundColor: colors.surface }]}>
          {value.map((address) => (
            <Pressable key={address} testID={`${testID ?? 'recipient'}-chip-${address}`} accessibilityRole="button"
              accessibilityLabel={t('mobile.compose.removeRecipient', { address })} onPress={() => { setError(null); onChange(value.filter((entry) => entry !== address)); }}
              style={({ pressed }) => [styles.chip, { backgroundColor: colors.accentSoft, opacity: pressed ? 0.7 : 1 }]}>
              <AddressText address={address} style={[typeScale.labelLarge, styles.chipText, { color: colors.accent }]} />
              <X size={14} color={colors.accent} />
            </Pressable>
          ))}
          <TextInput editable={!disabled} testID={testID} accessibilityLabel={label} accessibilityHint={error ?? undefined}
            value={text} onChangeText={change} onSubmitEditing={submit}
            onBlur={() => { setFocused(false); if (isValidRecipient(text)) submit(); }} onFocus={() => setFocused(true)}
            autoFocus={autoFocus} autoCapitalize="none" autoCorrect={false} keyboardType="email-address"
            returnKeyType="done" submitBehavior="submit"
            placeholder={value.length === 0 ? placeholder ?? t('compose.toPlaceholder') : undefined}
            placeholderTextColor={colors.textFaint}
            style={[typeScale.bodyLarge, styles.input, compact && styles.compactInput, { color: colors.text }]} />
        </View>
        {accessory}
      </View>
      {error ? <Text accessibilityLiveRegion="polite" style={[typeScale.bodySmall, { color: colors.destructive }]}>{error}</Text> : null}
      {suggestions.length > 0 ? (
        <View style={[styles.suggestions, { borderColor: colors.rim, backgroundColor: colors.popover, boxShadow: shadowTokens[scheme].float }]}>
          <Text style={[typeScale.labelSmall, styles.suggestionsTitle, { color: colors.textFaint }]}>{t('compose.suggestions')}</Text>
          {suggestions.map((suggestion) => (
            <Pressable key={suggestion.address} testID={`${testID ?? 'recipient'}-suggestion-${suggestion.address}`}
              accessibilityRole="button" accessibilityLabel={suggestion.address} onPressIn={() => pick(suggestion)}
              style={({ pressed }) => [styles.suggestion, { backgroundColor: pressed ? colors.surfaceVariant : 'transparent' }]}>
              {suggestion.name ? <Text numberOfLines={1} style={[typeScale.bodyMedium, { color: colors.text }]}>{suggestion.name}</Text> : null}
              <AddressText address={suggestion.address} style={[typeScale.bodySmall, { color: colors.textMuted }]} />
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { gap: space.xs },
  label: { marginBottom: space.xs },
  compactRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderBottomWidth: StyleSheet.hairlineWidth },
  compactFrame: { flex: 1, minWidth: 0, paddingHorizontal: 0, paddingVertical: 0, borderRadius: 0 },
  compactInput: { minWidth: 64, minHeight: MIN_TOUCH_SIZE },
  frame: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs, minHeight: MIN_TOUCH_SIZE, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.control },
  chip: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '100%', minHeight: MIN_TOUCH_SIZE, paddingHorizontal: space.sm, borderRadius: radius.control },
  chipText: { flexShrink: 1 },
  input: { flexGrow: 1, flexShrink: 1, minWidth: 120, minHeight: MIN_TOUCH_SIZE - space.sm, paddingVertical: space.xs },
  suggestions: { borderWidth: 1, borderRadius: radius.control, overflow: 'hidden' },
  suggestionsTitle: { paddingHorizontal: space.md, paddingTop: space.xs },
  suggestion: { minHeight: MIN_TOUCH_SIZE, justifyContent: 'center', paddingHorizontal: space.md, paddingVertical: space.xs },
});
