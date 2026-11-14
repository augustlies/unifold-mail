import type {ReactNode} from 'react';
import {Theme} from '@astryxdesign/core/theme';
import {VStack} from '@astryxdesign/core/VStack';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Avatar} from '@astryxdesign/core/Avatar';
import {Badge} from '@astryxdesign/core/Badge';
import {Inbox, MailCheck, KeyRound, AtSign, Settings} from 'lucide-react';
import {unifoldTheme} from '../src/themes/unifold/unifold';
import '../src/themes/unifold/unifold.css';

export type Provider = 'gmail' | 'qq' | '163' | 'edu' | 'outlook';

/** 自绘简化服务商标识（内联 SVG，不外链）。 */
export function ProviderGlyph({p, size = 16}: {p: Provider; size?: number}) {
  const s = size;
  if (p === 'gmail')
    return (<svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7l9 6 9-6" fill="none" stroke="#EA4335" strokeWidth="2.6" strokeLinejoin="round"/><path d="M3 7v11h3V10" fill="#4285F4"/><path d="M21 7v11h-3V10" fill="#34A853"/><path d="M3 7l3 2" stroke="#FBBC04" strokeWidth="2.6"/></svg>);
  if (p === 'qq')
    return (<svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><ellipse cx="12" cy="11" rx="6" ry="7.5" fill="#1E2A3A"/><ellipse cx="12" cy="13" rx="4" ry="5" fill="#fff"/><circle cx="10" cy="8.5" r="1.1" fill="#fff"/><circle cx="14" cy="8.5" r="1.1" fill="#fff"/><path d="M7 14.5c2 1.6 8 1.6 10 0" stroke="#E5484D" strokeWidth="1.8" fill="none"/><ellipse cx="8.5" cy="20" rx="3" ry="1.4" fill="#F5A524"/><ellipse cx="15.5" cy="20" rx="3" ry="1.4" fill="#F5A524"/></svg>);
  if (p === '163')
    return (<svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="4" fill="#D7261E"/><text x="12" y="15.5" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#fff" fontFamily="system-ui">163</text></svg>);
  if (p === 'outlook')
    return (<svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3" fill="#0F6CBD"/><circle cx="10" cy="12" r="3.6" fill="none" stroke="#fff" strokeWidth="2"/></svg>);
  return (<svg width={s} height={s} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" fill="#2F7D5B"/><path d="M7 11l5-2.5 5 2.5-5 2.5z" fill="#fff"/><path d="M9.5 12.4v2.2c1.6 1 3.4 1 5 0v-2.2" fill="none" stroke="#fff" strokeWidth="1.2"/></svg>);
}

/** 发件人头像，右下角挂收件邮箱的服务商小标（Avatar 的 status 槽）。 */
export function SenderAvatar({name, via, size = 36}: {name: string; via: Provider; size?: 24 | 32 | 36 | 40}) {
  return (
    <Avatar
      name={name}
      size={size}
      status={<span className="uf-via"><ProviderGlyph p={via} size={12} /></span>}
    />
  );
}

const NAV = [
  {id: 'inbox', label: '收件箱', icon: <Inbox size={20} strokeWidth={1.75} />},
  {id: 'approvals', label: '待审批', icon: <MailCheck size={20} strokeWidth={1.75} />},
  {id: 'codes', label: '验证码', icon: <KeyRound size={20} strokeWidth={1.75} />},
  {id: 'accounts', label: '邮箱', icon: <AtSign size={20} strokeWidth={1.75} />},
  {id: 'settings', label: '设置', icon: <Settings size={20} strokeWidth={1.75} />},
];

/** 左侧钴蓝导航轨（嵌套暗色 Theme），每项图标 + 两字标签。 */
export function Rail({current, pending}: {current: string; pending: number}) {
  return (
    <Theme theme={unifoldTheme} mode="dark">
      <VStack className="uf-rail" gap={1} hAlign="center" paddingBlock={4} as="nav" aria-label="主导航">
        <img src="./mark-ondark.svg" alt="归一 Unifold" width={36} height={36} className="uf-mark" />
        <VStack gap={1} hAlign="center" paddingBlockStart={4}>
          {NAV.map((n) => (
            <VStack key={n.id} gap={0.5} hAlign="center" className="uf-rail-item" data-current={n.id === current ? 'true' : undefined}>
              <IconButton label={n.label} icon={n.icon} variant={n.id === current ? 'secondary' : 'ghost'} aria-current={n.id === current ? 'page' : undefined} />
              <span className="uf-rail-label">{n.label}</span>
              {n.id === 'approvals' && pending > 0 ? <span className="uf-rail-count"><Badge label={String(pending)} variant="warning" /></span> : null}
            </VStack>
          ))}
        </VStack>
        <span className="uf-rail-spacer" />
        <Avatar name="周 宁" size={32} />
      </VStack>
    </Theme>
  );
}

export function Page({children, title}: {children: ReactNode; title: string}) {
  return (
    <Theme theme={unifoldTheme}>
      <main className="uf-page" aria-label={title}>{children}</main>
    </Theme>
  );
}
