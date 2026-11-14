import type {ReactNode} from 'react';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Layout';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {List, ListItem} from '@astryxdesign/core/List';
import {Token} from '@astryxdesign/core/Token';
import {Badge} from '@astryxdesign/core/Badge';
import {Divider} from '@astryxdesign/core/Divider';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {Switch} from '@astryxdesign/core/Switch';
import {Banner} from '@astryxdesign/core/Banner';
import {Inbox, MailCheck, AtSign, Settings, ChevronLeft, Archive, Reply, PenLine, Search, Bot, CornerDownLeft, Plus, Paperclip} from 'lucide-react';
import {Page, ProviderGlyph, SenderAvatar, type Provider} from './shared';

const I = {size: 18, strokeWidth: 1.75} as const;

function TabBar({current, pending}: {current: string; pending: number}) {
  const items = [
    {id: 'inbox', label: '收件箱', icon: <Inbox {...I} />},
    {id: 'approvals', label: '待审批', icon: <MailCheck {...I} />},
    {id: 'accounts', label: '邮箱', icon: <AtSign {...I} />},
    {id: 'settings', label: '设置', icon: <Settings {...I} />},
  ];
  return (
    <HStack className="uf-tabbar" justify="center" paddingBlockStart={2} as="nav" aria-label="主导航">
      {items.map((it) => (
        <VStack key={it.id} gap={0.5} hAlign="center" className="uf-rail-item uf-tab-item" data-current={it.id === current ? 'true' : undefined}>
          <IconButton label={it.label} icon={it.icon} variant={it.id === current ? 'secondary' : 'ghost'} aria-current={it.id === current ? 'page' : undefined} />
          <Text size="sm" color={it.id === current ? 'primary' : 'secondary'} weight={it.id === current ? 'semibold' : 'normal'}>{it.label}</Text>
          {it.id === 'approvals' && pending ? <span className="uf-rail-count"><Badge label={String(pending)} variant="warning" /></span> : null}
        </VStack>
      ))}
    </HStack>
  );
}

function Phone({children, caption}: {children: ReactNode; caption: string}) {
  return (
    <VStack gap={4} hAlign="center">
      <Card padding={0} className="uf-phone" aria-label={caption}><VStack gap={0} className="uf-phone-screen">{children}</VStack></Card>
      <Text type="supporting" className="uf-phone-caption" justify="center">{caption}</Text>
    </VStack>
  );
}

const ROWS: Array<{id: string; from: string; via: Provider; subject: string; snippet: string; time: string; unread?: boolean; tag?: [string, 'blue' | 'green' | 'purple']}> = [
  {id: 'p1', from: '王思远', via: 'edu', subject: '组会改到下周三 14:00，地点 B204', snippet: '因为报告厅检修，下周组会改到 B204…', time: '09:12', unread: true, tag: ['重要', 'blue']},
  {id: 'p2', from: '招商银行信用卡', via: '163', subject: '11 月电子账单：应还 ¥3,486.20', snippet: '最后还款日 12 月 8 日…', time: '09:41', unread: true, tag: ['账单', 'green']},
  {id: 'p3', from: '12306', via: 'qq', subject: '您的验证码 482913', snippet: '5 分钟内有效。', time: '08:30', tag: ['验证码', 'purple']},
  {id: 'p4', from: 'GitHub', via: 'gmail', subject: '[unifold-mail] PR #91 需要你 review', snippet: 'hark-li requested your review…', time: '08:57'},
  {id: 'p5', from: '李晓雯', via: 'qq', subject: '周六香山路线我整理好了', snippet: '从北宫门进，走香炉峰再从东门下…', time: '昨天'},
  {id: 'p6', from: '教务处', via: 'edu', subject: '春季学期第二轮选课安排', snippet: '第二轮选课时间为 11 月 20 日…', time: '周二'},
];

function MobileList() {
  return (
    <List hasDividers edge="bleed" aria-label="邮件" className="uf-mlist">
      {ROWS.map((r) => (
        <ListItem key={r.id} itemKey={r.id} data-proto-open="reader" startContent={<SenderAvatar name={r.from} via={r.via} />}
          label={<HStack gap={2} vAlign="center"><Text weight={r.unread ? 'semibold' : 'normal'} maxLines={1}>{r.from}</Text>{r.tag ? <Token size="sm" color={r.tag[1]} label={r.tag[0]} /> : null}</HStack>}
          description={<VStack gap={0.5}><Text maxLines={1} weight={r.unread ? 'medium' : 'normal'}>{r.subject}</Text><Text type="supporting" maxLines={1}>{r.snippet}</Text></VStack>}
          endContent={<VStack gap={1} hAlign="end"><Text type="supporting" hasTabularNumbers>{r.time}</Text>{r.unread ? <StatusDot variant="accent" label="未读" /> : null}</VStack>}
          onClick={() => {}}
        />
      ))}
    </List>
  );
}

function InboxPhone() {
  return (
    <Phone caption="① 统一收件箱：点一封信，读信页从右侧推入；左上角返回">
      <VStack className="uf-stack" gap={0} data-proto="stack">
        <VStack gap={0} className="uf-layer" data-layer="list" data-pos="front">
          <VStack gap={3} padding={4} paddingBlockStart={10}>
            <HStack vAlign="center" gap={2}>
              <Heading level={2}>收件箱</Heading>
              <StackItem size="fill" />
              <IconButton label="搜索" variant="ghost" icon={<Search {...I} />} />
              <Button label="写信" variant={'ink' as 'primary'} icon={<PenLine size={16} strokeWidth={1.75} />} />
            </HStack>
            <HStack gap={2} isScrollable className="uf-chips">
              <Token label="全部 23" color="blue" />
              <Token label="Gmail 6" icon={<ProviderGlyph p="gmail" size={14} />} />
              <Token label="163 7" icon={<ProviderGlyph p="163" size={14} />} />
              <Token label="清华 5" icon={<ProviderGlyph p="edu" size={14} />} />
              <Token label="QQ 4" icon={<ProviderGlyph p="qq" size={14} />} />
            </HStack>
          </VStack>
          <Card padding={0} className="uf-phone-scroll uf-mcard"><MobileList /></Card>
        </VStack>
        <VStack gap={0} className="uf-layer" data-layer="reader" data-pos="right">
          <HStack padding={2} paddingBlockStart={10} gap={1} vAlign="center">
            <Button label="收件箱" variant="ghost" icon={<ChevronLeft {...I} />} data-proto="back" />
            <StackItem size="fill" />
            <IconButton label="归档" variant="ghost" icon={<Archive {...I} />} />
          </HStack>
          <Card padding={0} className="uf-phone-scroll uf-mcard">
            <VStack gap={4} padding={4}>
              <Token size="sm" color="blue" label="重要" />
              <Heading level={3}>组会改到下周三 14:00，地点 B204</Heading>
              <HStack gap={3} vAlign="center"><SenderAvatar name="王思远" via="edu" /><VStack gap={0}><Text weight="semibold">王思远</Text><Text type="supporting">发给 清华邮箱 · 今天 09:12</Text></VStack></HStack>
              <VStack gap={3} className="uf-prose">
                <Text as="p">同学们好：</Text>
                <Text as="p">因为二楼报告厅下周检修，组会改到下周三（11 月 25 日）14:00，B204。</Text>
                <Text as="p">请每人把这一季度的进展整理成三页 PPT，周二晚上 22:00 之前发我。</Text>
              </VStack>
              <Token label="组会安排-1125.pdf · 184 KB" icon={<Paperclip size={14} strokeWidth={1.75} />} />
            </VStack>
          </Card>
          <HStack padding={3} gap={2} className="uf-tabbar"><Button label="回复" variant="primary" icon={<Reply size={16} strokeWidth={1.75} />} width="100%" /></HStack>
        </VStack>
      </VStack>
      <TabBar current="inbox" pending={2} />
    </Phone>
  );
}

function ApprovalPhone() {
  return (
    <Phone caption="② 待审批：底部抽屉里看全文，一键批准（封缄动效）">
      <VStack className="uf-stack is-sheet-open" gap={0} data-proto="sheet-host">
        <VStack gap={3} padding={4} paddingBlockStart={10}>
          <Heading level={2}>待审批</Heading>
          <Card padding={0}>
            <List hasDividers edge="bleed" aria-label="审批单">
              <ListItem itemKey="q1" startContent={<Bot {...I} />} label="Re: 组会改到下周三 14:00" description="周报助手 → 王思远" endContent={<Token size="sm" color="yellow" label="待批准" />} onClick={() => {}} data-proto="sheet-open" />
              <ListItem itemKey="q2" startContent={<Bot {...I} />} label="第 46 周课题组周报" description="周报助手 → 课题组" endContent={<Token size="sm" color="yellow" label="待批准" />} onClick={() => {}} />
            </List>
          </Card>
        </VStack>
        <span className="uf-sheet-scrim" data-proto="sheet-close" />
        <Card padding={0} elevation="high" className="uf-sheet uf-col-draft" data-proto="draft">
          <span className="uf-grabber" />
          <VStack gap={3} padding={4} className="uf-draft-body">
            <HStack gap={2} vAlign="center"><Text weight="semibold">周报助手想代你发</Text><StackItem size="fill" /><Token size="sm" color="yellow" label="待批准" data-proto="status-top" /></HStack>
            <Text type="supporting">清华邮箱 → wangsy@tsinghua.edu.cn</Text>
            <Banner status="success" title="HTML 正文与纯文本一致" />
            <VStack gap={2} className="uf-prose">
              <Text as="p">王老师好，收到，下周三 14:00 我准时到 B204。三页进展 PPT 我会在周二 20:00 前发给您。</Text>
              <Text as="p" color="accent">https://pan.tsinghua.edu.cn/s/7Kq2xRm</Text>
            </VStack>
          </VStack>
          <span className="uf-seal" aria-hidden="true"><svg viewBox="0 0 100 100" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"><circle cx="50" cy="50" r="44" stroke="var(--color-success)" /><path d="M30 51l13 13 27-28" stroke="var(--color-success)" /></svg></span>
          <VStack gap={2} padding={4} paddingBlockStart={0} className="uf-decision">
            <Text type="supporting" data-proto="decision-hint">看过正文再批，批准后在后台发送。</Text>
            <Button label="批准并发送" variant="primary" size="lg" width="100%" icon={<CornerDownLeft size={16} strokeWidth={1.75} />} data-proto="approve" />
            <Button label="驳回…" variant="ghost" width="100%" data-proto="reject" />
          </VStack>
        </Card>
      </VStack>
      <TabBar current="approvals" pending={2} />
    </Phone>
  );
}

const ACCTS: Array<{p: Provider; addr: string; ok: boolean; sync: string}> = [
  {p: 'gmail', addr: 'zhouning@gmail.com', ok: true, sync: '1 分钟前同步'},
  {p: 'edu', addr: 'zn2021@mails.tsinghua.edu.cn', ok: true, sync: '刚刚同步 · IDLE 在线'},
  {p: '163', addr: 'zhou_ning@163.com', ok: false, sync: '授权码失效，点这里重新填写'},
  {p: 'qq', addr: '1873…@qq.com', ok: true, sync: '4 分钟前同步'},
  {p: 'outlook', addr: 'ning.zhou@company.cn', ok: true, sync: 'OAuth · 2 分钟前同步'},
];

function AccountsPhone() {
  return (
    <Phone caption="③ 邮箱管理：每个邮箱一行，状态一眼看清，开关即停/启同步">
      <VStack gap={3} padding={4} paddingBlockStart={10} className="uf-phone-scroll">
        <HStack vAlign="center"><Heading level={2}>我的邮箱</Heading><StackItem size="fill" /><Button label="添加" variant="secondary" icon={<Plus size={16} strokeWidth={1.75} />} /></HStack>
        <Card padding={0}>
          <List hasDividers edge="bleed" aria-label="邮箱">
            {ACCTS.map((a) => (
              <ListItem key={a.addr} itemKey={a.addr} startContent={<ProviderGlyph p={a.p} size={28} />}
                label={<Text type="code" maxLines={1}>{a.addr}</Text>}
                description={<HStack gap={1.5} vAlign="center"><StatusDot variant={a.ok ? 'success' : 'warning'} label={a.ok ? '正常' : '需处理'} /><Text type="supporting" color={a.ok ? 'secondary' : 'primary'}>{a.sync}</Text></HStack>}
                endContent={<Switch label={`同步 ${a.addr}`} isLabelHidden value={a.ok} onChange={() => {}} />}
              />
            ))}
          </List>
        </Card>
        <Divider />
        <Text type="supporting">邮箱密码与授权码只存加密后的密文，换机器要连主密钥一起备份。</Text>
      </VStack>
      <TabBar current="accounts" pending={2} />
    </Phone>
  );
}

export default function MobilePrototype() {
  return (
    <Page title="归一 · 手机网页版">
      <HStack className="uf-phones">
        <InboxPhone />
        <ApprovalPhone />
        <AccountsPhone />
      </HStack>
    </Page>
  );
}
