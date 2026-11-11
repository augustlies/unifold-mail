import { t } from '../appI18n'
import { usePWAInstall } from '../hooks/usePWAInstall'

/** 与主导航里现有按钮一致的样式（本卡不改任何布局与样式）。 */
const BUTTON_CLASS =
  'rounded-lg px-4 py-2 text-sm text-slate-600 transition hover:bg-slate-50'

/**
 * 「安装到桌面」入口：可安装时显示按钮；iOS Safari 且未安装时显示
 * 「分享 → 添加到主屏幕」提示；已在独立窗口中运行时什么都不显示。
 */
export function InstallAppButton() {
  const { canInstall, promptInstall, isStandalone, isIOS } = usePWAInstall()

  if (isStandalone) return null

  if (canInstall) {
    return (
      <button type="button" className={BUTTON_CLASS} onClick={() => void promptInstall()}>
        {t('pwa.install')}
      </button>
    )
  }

  if (isIOS) {
    return (
      <p className="px-2 text-xs leading-relaxed text-slate-500">{t('pwa.iosInstallHint')}</p>
    )
  }

  return null
}
