import type { UnifoldClient } from '@unifold/shared'
import { AgentTokensPage } from '../../pages/AgentTokensPage'
import { ApprovalsPage } from '../../pages/ApprovalsPage'
import { AuditLogsPage } from '../../pages/AuditLogsPage'
import { BackupRestorePage } from '../../pages/BackupRestorePage'
import { AISettingsPanel } from '../AISettingsPanel'
import { PasswordSessionPanel } from '../PasswordSessionPanel'
import type { SettingsRowId } from '../SecuritySettingsTabs'
import { SenderRulesPanel } from '../SenderRulesPanel'
import { TotpEnrollPanel } from '../TotpEnrollPanel'
import { UsernameChangePanel } from '../UsernameChangePanel'

export interface SettingsDialogBodyProps {
  row: SettingsRowId
  client: UnifoldClient
  username: string | null
}

/** 对话框行 → 原有面板（去掉卡片外壳 / 页面标题）。只在对话框打开时挂载，打开才发请求。 */
export function SettingsDialogBody({ row, client, username }: SettingsDialogBodyProps) {
  switch (row) {
    case 'translateModel':
      return <AISettingsPanel client={client} section="translate" />
    case 'aiClassify':
      return <AISettingsPanel client={client} section="classify" />
    case 'senderRules':
      return <SenderRulesPanel client={client} bare />
    case 'tokens':
      return <AgentTokensPage client={client} embedded />
    case 'approvals':
      return <ApprovalsPage client={client} embedded />
    case 'username':
      return <UsernameChangePanel client={client} username={username} bare />
    case 'password':
      return <PasswordSessionPanel client={client} section="password" bare />
    case 'totp':
      return <TotpEnrollPanel client={client} />
    case 'sessions':
      return <PasswordSessionPanel client={client} section="sessions" bare />
    case 'audit':
      return <AuditLogsPage client={client} embedded />
    case 'backupTransfer':
      return <BackupRestorePage client={client} section="transfer" />
    case 'backupSnapshot':
      return <BackupRestorePage client={client} section="snapshot" />
    default:
      return null
  }
}
