import { useQueryClient } from '@tanstack/react-query'
import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { t } from '../appI18n'
import { Alert } from './ui/alert'
import { Button } from './ui/button'

interface NoticeState {
  kind: 'success' | 'error'
  message: string
}

function readOAuth2Notice(): NoticeState | null {
  const params = new URLSearchParams(window.location.search)
  const status = params.get('oauth2')
  if (status !== 'success' && status !== 'error') return null
  const reason = params.get('reason')
  const message = status === 'success'
    ? t('accounts.oauth2.success')
    : reason === 'state'
      ? t('accounts.oauth2.errorState')
      : t('accounts.oauth2.error')
  return { kind: status, message }
}

function clearOAuth2Params() {
  const url = new URL(window.location.href)
  url.searchParams.delete('oauth2')
  url.searchParams.delete('reason')
  url.searchParams.delete('account')
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

/**
 * OAuth2 授权回跳提示条：读取 URL 参数展示一次成功或失败提示，
 * 成功后失效 `['accounts']` 查询，并用 `history.replaceState` 清理参数。
 */
export function OAuth2ReturnNotice() {
  const queryClient = useQueryClient()
  const [notice, setNotice] = useState<NoticeState | null>(() => readOAuth2Notice())

  useEffect(() => {
    if (!notice) return
    if (notice.kind === 'success') {
      void queryClient.invalidateQueries({ queryKey: ['accounts'] })
    }
    clearOAuth2Params()
  }, [notice, queryClient])

  if (!notice) return null

  // 白瓷提示条（M8-P12）：成功走龙泉绿浅釉、失败走钧红浅釉，只声明一次瓷边阴影，不叠裸边框。
  return (
    <div className="px-6 pt-4">
      <Alert
        variant={notice.kind === 'error' ? 'destructive' : 'default'}
        className={notice.kind === 'success'
          ? 'flex items-center justify-between gap-3 border-success/40 bg-success-soft text-success shadow-porcelain-btn'
          : 'flex items-center justify-between gap-3 shadow-porcelain-btn'}
      >
        <span>{notice.message}</span>
        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0"
          aria-label={t('accounts.wizard.close')} onClick={() => setNotice(null)}>
          <X aria-hidden="true" className="h-4 w-4" strokeWidth={1.75} />
        </Button>
      </Alert>
    </div>
  )
}
