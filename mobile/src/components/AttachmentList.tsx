import { attachmentTransfer, downloadAttachment } from '../offline/downloadAttachment';
export { safeAttachmentFileName } from '../offline/downloadAttachment';
/**
 * 归一（Unifold）安卓附件列表（M9-T07b）。
 *
 * 每行一眼看清「是什么、多大、什么类型」：回形针图标 + 文件名（单行省略）+ 等宽字号的大小
 * 与 MIME 类型。点一行不是把文件塞进 JS 内存再转 Base64，而是用 `expo-file-system` 的
 * `createDownloadResumable` 带着 `Authorization: Bearer` 头**流式**写到 App 缓存目录（单次
 * 内存增量与文件大小无关），落盘后再交给 `expo-sharing` 打开安卓分享/预览面板。
 *
 * 令牌只从 Keystore 加密的安全存储里现取现用，不落 props、不进日志、不进错误消息
 * （AGENTS.md 铁律 6）。同一附件下载中不重复触发（行尾转圈），失败只弹 Snackbar。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Sharing from 'expo-sharing';
import { Download, Paperclip } from 'lucide-react-native';

import type { AttachmentMeta, UnifoldClient } from '@unifold/shared';

import { loadStoredSession } from '../auth/secureSession';
import { useAuthStore } from '../auth/authStore';
import { t } from '../i18n/mobileI18n';
import { useTheme } from '../theme/ThemeProvider';
import { MIN_TOUCH_SIZE, RADIUS, space } from '../theme/tokens';
import { tabularNums, typeScale } from '../theme/typography';
import { showSnackbar } from './SnackbarHost';

/** 缓存目录（下载落盘处，系统清缓存时一起清掉）。 */
const FALLBACK_MIME = 'application/octet-stream';

/** 附件大小：B / KB / MB，保留一位小数（与网页端同一套口径）。 */
export function formatAttachmentSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface AttachmentListProps {
  attachments: AttachmentMeta[];
  /** 缺省用登录状态机里的客户端（测试与预览可注入）。 */
  client: UnifoldClient | null;
  testID?: string;
}

/** 附件列表：点一行 → 流式下载到缓存 → 系统分享面板。 */
export function AttachmentList({ attachments, client, testID = 'attachment-list' }: AttachmentListProps) {
  const { colors } = useTheme();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [progress, setProgress] = useState(0);
  const taskRef = useRef<ReturnType<typeof attachmentTransfer> | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = useAuthStore.subscribe((state, previous) => {
      if (state.phase !== previous.phase || state.client !== previous.client ||
        state.username !== previous.username || state.serverUrl !== previous.serverUrl) taskRef.current?.cancel();
    });
    return () => { alive.current = false; taskRef.current?.cancel(); unsubscribe(); };
  }, []);

  const open = useCallback(async (attachment: AttachmentMeta) => {
    if (!client || busy.current) return;
    busy.current = true;
    const transfer = attachmentTransfer();
    taskRef.current = transfer;
    const initial = useAuthStore.getState();
    const current = () => {
      const state = useAuthStore.getState();
      return alive.current && transfer.current() && state.phase === 'authenticated' &&
        state.phase === initial.phase && state.client === initial.client &&
        state.username === initial.username && state.serverUrl === initial.serverUrl;
    };
    setBusyId(attachment.id); setProgress(0);
    try {
      const session = await loadStoredSession();
      if (!session || !current()) { transfer.cancel(); return; }
      const uri = await downloadAttachment(attachment, client, session, transfer, current, setProgress);
      if (!current()) return;
      const available = await Sharing.isAvailableAsync();
      if (!current()) return;
      if (!available) { showSnackbar({ message: t('mobile.thread.shareUnavailable') }); return; }
      await Sharing.shareAsync(uri, { mimeType: attachment.content_type || FALLBACK_MIME,
        dialogTitle: attachment.filename || t('mail.reader.unnamedAttachment') });
    } catch {
      if (alive.current) showSnackbar({ message: t(transfer.current() ? 'mobile.thread.downloadFailed' : 'mobile.compose.downloadCancelled') });
    } finally {
      taskRef.current = null; busy.current = false;
      if (alive.current) { setBusyId(null); setProgress(0); }
    }
  }, [client]);

  if (attachments.length === 0) return null;

  return (
    <View testID={testID} accessibilityLabel={t('mail.reader.attachmentList')} style={styles.list}>
      {attachments.map((attachment) => {
        const name = attachment.filename || t('mail.reader.unnamedAttachment');
        const meta = `${formatAttachmentSize(attachment.size_bytes)} · ${attachment.content_type || FALLBACK_MIME}`;
        const busy = busyId === attachment.id;
        return (
          <Pressable
            key={attachment.id}
            testID={`attachment-${attachment.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${name}, ${meta}`}
            accessibilityHint={t('mobile.thread.downloading', { name })}
            accessibilityState={{ busy, disabled: busyId !== null }}
            onPress={() => void open(attachment)}
            style={({ pressed }) => [
              styles.row,
              { backgroundColor: colors.surface, borderColor: colors.outline, opacity: pressed ? 0.8 : 1 },
            ]}
          >
            <Paperclip size={20} color={colors.textMuted} />
            <View style={styles.text}>
              <Text numberOfLines={1} style={[typeScale.bodyMedium, { color: colors.text }]}>
                {name}
              </Text>
              <Text numberOfLines={1} style={[typeScale.labelSmall, tabularNums, { color: colors.textMuted }]}>
                {meta}
              </Text>
            </View>
            {busy ? <><ActivityIndicator size="small" color={colors.accent} /><Text style={[typeScale.labelSmall, { color: colors.accent }]}>{Math.round(progress * 100)}%</Text><Pressable testID={`attachment-cancel-${attachment.id}`} accessibilityRole="button" accessibilityLabel={t('mobile.compose.cancelDownload')} onPress={() => void taskRef.current?.cancel()}><Text style={{ color: colors.destructive }}>{t('mobile.compose.cancel')}</Text></Pressable></> : <Download size={20} color={colors.accent} />}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space.sm },
  row: {
    minHeight: MIN_TOUCH_SIZE,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: RADIUS,
    borderWidth: 1,
  },
  text: { flex: 1, gap: 2 },
});
