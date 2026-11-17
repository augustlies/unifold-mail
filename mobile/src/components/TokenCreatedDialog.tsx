/**
 * 归一（Unifold）安卓「AI 钥匙已签发」一次性明文弹窗（M9-T10）。
 *
 * 完整 `gy_pat_…` 明文只在这里显示一次（服务端只存哈希），所以顶部是赭黄警告条，
 * 明文用等宽字体整段可选中；两个复制按钮分别写「钥匙」与「MCP 接入配置」到系统剪贴板
 * （`expo-clipboard`），绝不写安全存储、绝不进日志。关闭要二次确认，因为关掉就再也看不到。
 */
import { useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AlertTriangle } from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CreateAgentTokenResult } from '@unifold/shared';

import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { radius, shadows as shadowTokens, space } from '../theme/tokens';
import { fontFamily, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';
import { AppButton } from './ui/Primitives';

/** 后端两个 MCP 端点（`backend/internal/mcpserver/server.go`）。 */
const MCP_STREAMABLE_PATH = '/mcp';
const MCP_SSE_PATH = '/mcp/sse';

/**
 * 生成可直接粘贴进 AI 客户端的 `mcpServers` JSON：主传输 streamable HTTP，
 * 附带 SSE 回落；请求头带 `Authorization: Bearer <令牌>`。由对象序列化而来，
 * 因此一定是合法 JSON（不含注释）。
 */
export function buildMcpConfig(token: string, serverUrl: string): string {
  const base = serverUrl.replace(/\/+$/, '');
  const headers = { Authorization: `Bearer ${token}` };
  return JSON.stringify(
    {
      mcpServers: {
        unifold: {
          type: 'http',
          url: `${base}${MCP_STREAMABLE_PATH}`,
          headers,
          fallback: { type: 'sse', url: `${base}${MCP_SSE_PATH}`, headers },
        },
      },
    },
    null,
    2,
  );
}

export interface TokenCreatedDialogProps {
  /** 创建接口返回的一次性明文令牌；null 表示弹窗关闭。 */
  created: CreateAgentTokenResult | null;
  /** 当前服务器根地址，用来拼 MCP 接入配置里的 url。 */
  serverUrl: string;
  onClose: () => void;
}

/**
 * 签发成功后的明文弹窗：警告条 + 等宽明文 + 两个复制按钮 + 二次确认关闭。
 * 明文只留在组件状态与剪贴板里，关闭即丢，不做任何持久化。
 */
export function TokenCreatedDialog({ created, serverUrl, onClose }: TokenCreatedDialogProps) {
  const { colors, reduceMotion, scheme } = useTheme();
  const insets = useSafeAreaInsets();
  const [copied, setCopied] = useState<'token' | 'mcp' | null>(null);
  const [confirmClose, setConfirmClose] = useState(false);

  if (!created) return null;

  async function copy(kind: 'token' | 'mcp', text: string) {
    try {
      await Clipboard.setStringAsync(text);
      setCopied(kind);
      showSnackbar({ message: t('tokens.mcp.copied') });
    } catch {
      showSnackbar({ message: t('tokens.mcp.copyFailed') });
    }
  }

  return (
    <Modal visible transparent animationType={reduceMotion ? 'none' : 'fade'} statusBarTranslucent onRequestClose={() => setConfirmClose(true)}>
      <View style={[styles.root, { paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + space.lg }]}>
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
        <View
          testID="token-created-dialog"
          accessibilityViewIsModal
          style={[styles.card, { backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float }]}
        >
          <ScrollView contentContainerStyle={styles.body}>
            <Text accessibilityRole="header" style={[typeScale.titleLarge, { color: colors.text }]}>{t('tokens.mcp.title')}</Text>
            <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.mcp.subtitle')}</Text>

            <View style={[styles.warning, { backgroundColor: colors.warningSoft }]}>
              <View style={styles.warningHead}>
                <AlertTriangle size={18} color={colors.warning} />
                <Text style={[typeScale.labelLarge, styles.warningTitle, { color: colors.warning }]}>{t('tokens.mcp.warningTitle')}</Text>
              </View>
              <Text style={[typeScale.bodySmall, { color: colors.textMuted }]}>{t('tokens.mcp.warningBody', { name: created.name })}</Text>
            </View>

            <Text selectable testID="token-plaintext" style={[typeScale.bodyMedium, styles.token, { color: colors.text, backgroundColor: colors.surfaceVariant, borderColor: colors.outline }]}>
              {created.token}
            </Text>

            <AppButton
              testID="copy-token"
              label={t('tokens.mcp.copyToken')}
              variant={copied === 'token' ? 'tonal' : 'outlined'}
              onPress={() => void copy('token', created.token)}
              fullWidth
            />
            <AppButton
              testID="copy-mcp"
              label={t('mobile.gateway.copyMcp')}
              variant={copied === 'mcp' ? 'tonal' : 'outlined'}
              onPress={() => void copy('mcp', buildMcpConfig(created.token, serverUrl))}
              fullWidth
            />
            <Text style={[typeScale.bodySmall, { color: colors.textFaint }]}>{t('tokens.mcp.endpointsHint')}</Text>

            <AppButton testID="token-close" label={t('tokens.mcp.saved')} onPress={() => setConfirmClose(true)} fullWidth />
          </ScrollView>
        </View>
      </View>

      {confirmClose ? (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => setConfirmClose(false)}>
          <View style={styles.dialogRoot}>
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.text, opacity: 0.45 }]} />
            <View
              testID="token-close-dialog"
              accessibilityViewIsModal
              style={[styles.dialog, { backgroundColor: colors.popover, borderColor: colors.rim, boxShadow: shadowTokens[scheme].float }]}
            >
              <Text accessibilityRole="header" style={[typeScale.titleMedium, { color: colors.text }]}>{t('tokens.mcp.warningTitle')}</Text>
              <Text style={[typeScale.bodyMedium, { color: colors.textMuted }]}>{t('tokens.mcp.closeConfirm')}</Text>
              <View style={styles.dialogActions}>
                <AppButton testID="token-close-cancel" label={t('tokens.create.cancel')} variant="text" onPress={() => setConfirmClose(false)} />
                <AppButton testID="token-close-confirm" label={t('mobile.gateway.closeConfirm')} variant="destructive" onPress={onClose} />
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.md },
  card: { width: '100%', maxWidth: 460, maxHeight: '100%', borderRadius: radius.control, borderWidth: 1 },
  body: { gap: space.md, padding: space.lg },
  warning: { gap: space.xs, padding: space.md, borderRadius: radius.control },
  warningHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  warningTitle: { flex: 1 },
  token: { fontFamily: fontFamily.mono, padding: space.md, borderRadius: radius.control, borderWidth: 1, overflow: 'hidden' },
  dialogRoot: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl },
  dialog: { width: '100%', maxWidth: 420, gap: space.md, padding: space.xl, borderRadius: radius.control, borderWidth: 1 },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
