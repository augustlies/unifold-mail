import {StackItem} from '@astryxdesign/core/Layout';
import {StatusDot} from '@astryxdesign/core/StatusDot';
import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {TextInput} from '@astryxdesign/core/TextInput';
import {Kbd} from '@astryxdesign/core/Kbd';
import {TabList, Tab} from '@astryxdesign/core/TabList';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {List, ListItem} from '@astryxdesign/core/List';
import {Badge} from '@astryxdesign/core/Badge';
import {Banner} from '@astryxdesign/core/Banner';
import {Token} from '@astryxdesign/core/Token';
import {Divider} from '@astryxdesign/core/Divider';
import {Avatar} from '@astryxdesign/core/Avatar';
import {TextArea} from '@astryxdesign/core/TextArea';
import {Archive, Trash2, MailOpen, Star, MoreHorizontal, Reply, ReplyAll, Forward, Languages, Search, PenLine, Paperclip, Bot, Minus, X} from 'lucide-react';
import {Page, Rail, ProviderGlyph, SenderAvatar, type Provider} from './shared';

const I = {size: 16, strokeWidth: 1.75} as const;

type Row = {id: string; from: string; via: Provider; subject: string; snippet: string; time: string; unread?: boolean; tag?: [string, 'blue' | 'green' | 'orange' | 'purple']; clip?: boolean};

const ROWS: Row[] = [
  {id: 'm2', from: '王思远', via: 'edu', subject: '组会改到下周三 14:00，地点 B204', snippet: '同学们好，因为报告厅检修，下周组会改到 B204。请把季度进展的三页 PPT 在周二晚上之前发我…', time: '09:12', unread: true, tag: ['重要', 'blue'], clip: true},
  {id: 'm1', from: '招商银行信用卡', via: '163', subject: '11 月电子账单：本期应还 ¥3,486.20', snippet: '尊敬的周先生，您 11 月账单已出，最后还款日 12 月 8 日，可在掌上生活 App 一键还款…', time: '09:41', unread: true, tag: ['账单', 'green']},
  {id: 'm3', from: 'GitHub', via: 'gmail', subject: '[unifold-mail] PR #91 需要你 review', snippet: 'hark-li requested your review on: fix(imap): QQ 企业邮用普通 LIST 发现文件夹…', time: '08:57'},
  {id: 'm4', from: '12306', via: 'qq', subject: '您的验证码 482913', snippet: '验证码 482913，5 分钟内有效。如非本人操作请忽略本短信邮件。', time: '08:30', tag: ['验证码', 'purple']},
  {id: 'm5', from: '李晓雯', via: 'qq', subject: '周六香山路线我整理好了', snippet: '从北宫门进，走香炉峰再从东门下，全程大概 9.6 公里。我带了两根登山杖，你要不要…', time: '昨天'},
  {id: 'm6', from: '京东', via: '163', subject: '订单 2786 已签收', snippet: '您购买的 绿联 USB-C 扩展坞 已由前台代收，如有问题可在 7 天内申请售后。', time: '昨天', tag: ['账单', 'green']},
  {id: 'm7', from: 'Figma', via: 'gmail', subject: 'Config 2027 早鸟票今天截止', snippet: 'Last chance to grab early bird pricing for Config. Join 9,000 designers in San Francisco…', time: '周二', tag: ['推广', 'orange']},
  {id: 'm8', from: '教务处', via: 'edu', subject: '2027 春季学期第二轮选课安排', snippet: '第二轮选课时间为 11 月 20 日 9:00 至 11 月 24 日 17:00，请登录教务系统完成…', time: '周二'},
];

const NEW_ROW: Row = {id: 'm0', from: '陈默', via: 'outlook', subject: '合同终版，签完扫描回我就行', snippet: '第 7 条付款节点按你说的改成验收后 15 个工作日，其余不变。附件是 PDF 终版…', time: '刚刚', unread: true, clip: true};

function MailRow({r, hidden}: {r: Row; hidden?: boolean}) {
  return (
    <ListItem
      itemKey={r.id}
      className="uf-row"
      data-proto-row={r.id}
      data-proto-via={r.via}
      data-unread={r.unread ? 'true' : undefined}
      data-proto-new={hidden ? 'true' : undefined}
      startContent={<SenderAvatar name={r.from} via={r.via} />}
      label={
        <HStack gap={2} vAlign="center">
          <Text weight={r.unread ? 'semibold' : 'normal'} maxLines={1}>{r.from}</Text>
          {r.tag ? <Token size="sm" color={r.tag[1]} label={r.tag[0]} /> : null}
        </HStack>
      }
      description={
        <VStack gap={0.5}>
          <Text weight={r.unread ? 'medium' : 'normal'} maxLines={1}>{r.subject}</Text>
          <Text type="supporting" maxLines={1}>{r.snippet}</Text>
        </VStack>
      }
      endContent={
        <VStack gap={1} hAlign="end">
          <Text type="supporting" hasTabularNumbers>{r.time}</Text>
          <HStack gap={1} vAlign="center">
            {r.clip ? <Paperclip size={14} strokeWidth={1.75} aria-label="有附件" /> : null}
            {r.unread ? <StatusDot variant="accent" label="未读" /> : null}
          </HStack>
        </VStack>
      }
      onClick={() => {}}
    />
  );
}

const ACCOUNTS: Array<{id: string; label: string; p?: Provider; n: number}> = [
  {id: 'all', label: '全部邮箱', n: 23},
  {id: 'gmail', label: 'zhouning', p: 'gmail', n: 6},
  {id: 'qq', label: '1873…@qq', p: 'qq', n: 4},
  {id: '163', label: 'zhou_ning@163', p: '163', n: 7},
  {id: 'edu', label: '清华邮箱', p: 'edu', n: 5},
  {id: 'outlook', label: '工作 Outlook', p: 'outlook', n: 1},
];

function Reader() {
  return (
    <Card padding={0} className="uf-reader" data-proto-reader="m2" aria-label="邮件阅读">
      <VStack gap={0}>
        <HStack padding={3} paddingInline={5} gap={1} vAlign="center" className="uf-reader-bar">
          <IconButton label="归档（E）" tooltip="归档 · E" variant="ghost" icon={<Archive {...I} />} data-proto="archive" />
          <IconButton label="移入废纸篓（#）" tooltip="移入废纸篓 · #" variant="ghost" icon={<Trash2 {...I} />} />
          <IconButton label="标为未读（U）" tooltip="标为未读 · U" variant="ghost" icon={<MailOpen {...I} />} />
          <IconButton label="加星标（S）" tooltip="星标 · S" variant="ghost" icon={<Star {...I} />} />
          <StackItem size="fill" />
          <Button label="翻译" variant="ghost" size="sm" icon={<Languages {...I} />} />
          <IconButton label="更多操作" variant="ghost" icon={<MoreHorizontal {...I} />} />
        </HStack>
        <Divider />
        <VStack gap={5} padding={8} paddingBlockStart={6} className="uf-reader-body">
          <VStack gap={2}>
            <HStack gap={2} vAlign="center">
              <Token size="sm" color="blue" label="重要" />
              <Token size="sm" label="2 封" />
            </HStack>
            <Heading level={2}>组会改到下周三 14:00，地点 B204</Heading>
          </VStack>
          <HStack gap={3} vAlign="center" className="uf-folded" data-proto="folded">
            <Avatar name="周宁" size={24} />
            <Text weight="medium">你</Text>
            <Text type="supporting" maxLines={1}>收到，老师。我周二晚上前把 PPT 发您。</Text>
            <StackItem size="fill" />
            <Text type="supporting" hasTabularNumbers>昨天 21:40</Text>
          </HStack>
          <VStack gap={4} className="uf-message">
            <HStack gap={3} vAlign="center">
              <SenderAvatar name="王思远" via="edu" size={40} />
              <VStack gap={0}>
                <HStack gap={2} vAlign="center">
                  <Text weight="semibold">王思远</Text>
                  <Text type="code" color="secondary">wangsy@tsinghua.edu.cn</Text>
                </HStack>
                <Text type="supporting">发给 清华邮箱 zn2021@mails.tsinghua.edu.cn · 抄送 课题组（14 人）</Text>
              </VStack>
              <StackItem size="fill" />
              <Text type="supporting" hasTabularNumbers>今天 09:12</Text>
            </HStack>
            <VStack gap={3} className="uf-prose">
              <Text as="p">同学们好：</Text>
              <Text as="p">因为二楼报告厅下周检修，组会改到 <strong>下周三（11 月 25 日）14:00，B204</strong>。时长不变，两个小时。</Text>
              <Text as="p">请每人把这一季度的进展整理成三页 PPT：做了什么、卡在哪里、下季度打算。周二晚上 22:00 之前发我，我提前看一遍，组会上只讨论卡住的地方。</Text>
              <Text as="p">新来的两位同学这次先旁听，不用准备材料。</Text>
              <Text as="p" color="secondary">王思远</Text>
            </VStack>
            <HStack gap={2}>
              <Token label="组会安排-1125.pdf · 184 KB" icon={<Paperclip size={14} strokeWidth={1.75} />} onClick={() => {}} />
              <Token label="进展模板.pptx · 2.1 MB" icon={<Paperclip size={14} strokeWidth={1.75} />} onClick={() => {}} />
            </HStack>
          </VStack>
          <HStack gap={2}>
            <Button label="回复" variant="secondary" icon={<Reply {...I} />} />
            <Button label="回复全部" variant="ghost" icon={<ReplyAll {...I} />} />
            <Button label="转发" variant="ghost" icon={<Forward {...I} />} />
          </HStack>
        </VStack>
      </VStack>
    </Card>
  );
}

function Composer() {
  return (
    <Card padding={0} elevation="high" className="uf-compose" data-proto="compose-card" aria-label="写邮件" hidden>
      <HStack padding={3} paddingInline={4} gap={2} vAlign="center">
        <Text weight="semibold">新邮件</Text>
        <Text type="supporting">草稿已保存</Text>
        <StackItem size="fill" />
        <IconButton label="最小化" variant="ghost" size="sm" icon={<Minus {...I} />} />
        <IconButton label="关闭" variant="ghost" size="sm" icon={<X {...I} />} data-proto="compose-close" />
      </HStack>
      <Divider />
      <VStack gap={3} padding={4}>
        <HStack gap={2} vAlign="center"><Text type="supporting">发件</Text><Token label="zhouning@gmail.com" icon={<ProviderGlyph p="gmail" size={14} />} /></HStack>
        <TextInput label="收件人" isLabelHidden placeholder="收件人" value="" onChange={() => {}} />
        <TextInput label="主题" isLabelHidden placeholder="主题" value="" onChange={() => {}} />
        <TextArea label="正文" isLabelHidden rows={6} placeholder="写点什么…" value="" onChange={() => {}} />
        <HStack gap={2}><Button label="发送" variant="primary" /><IconButton label="添加附件" variant="ghost" icon={<Paperclip {...I} />} /></HStack>
      </VStack>
    </Card>
  );
}

export default function InboxPrototype() {
  return (
    <Page title="归一 · 统一收件箱">
      <HStack gap={0} className="uf-shell">
        <Rail current="inbox" pending={2} />
        <VStack gap={3} className="uf-main" padding={4} paddingInlineStart={5}>
          <HStack gap={4} vAlign="center" className="uf-head">
            <VStack gap={0}>
              <Heading level={1}>收件箱</Heading>
              <Text type="supporting" hasTabularNumbers>全部邮箱 · 第 1–50 封，共 3,862 封 · <span data-proto="unread-count">23</span> 封未读</Text>
            </VStack>
            <StackItem size="fill" />
            <span className="uf-search">
              <TextInput label="搜索邮件" isLabelHidden placeholder="搜索发件人、主题、正文" startIcon={Search} value="" onChange={() => {}} width={360} />
              <Kbd keys="mod+k" />
            </span>
            <Button label="写信" variant={'ink' as 'primary'} size="lg" icon={<PenLine {...I} />} data-proto="compose" />
          </HStack>
          <TabList value="all" onChange={() => {}} className="uf-accounts" aria-label="选择邮箱">
            {ACCOUNTS.map((a) => (
              <Tab key={a.id} value={a.id} label={a.label} data-proto-acct={a.id}
                icon={a.p ? <ProviderGlyph p={a.p} size={16} /> : undefined}
                endContent={<Badge label={String(a.n)} variant={a.id === 'all' ? 'info' : 'neutral'} />} />
            ))}
          </TabList>
          <HStack gap={3} className="uf-panes">
            <Card padding={0} className="uf-listcard" aria-label="邮件列表">
              <VStack gap={0}>
                <HStack padding={3} paddingInline={4} gap={2} vAlign="center">
                  <SegmentedControl value="all" onChange={() => {}} label="智能分类" size="sm">
                    <SegmentedControlItem value="all" label="全部" />
                    <SegmentedControlItem value="important" label="重要" />
                    <SegmentedControlItem value="billing" label="账单" />
                    <SegmentedControlItem value="promo" label="推广" />
                    <SegmentedControlItem value="otp" label="验证码" />
                  </SegmentedControl>
                </HStack>
                <Banner
                  status="warning"
                  container="section"
                  icon={<Bot size={18} strokeWidth={1.75} />}
                  title="「周报助手」有 2 封外发邮件等你批准"
                  description="Agent 写好了，发出前需要你看过正文。"
                  endContent={<Button label="去审批" size="sm" variant="secondary" />}
                />
                <List hasDividers edge="bleed" className="uf-list" aria-label="邮件">
                  <MailRow r={NEW_ROW} hidden />
                  {ROWS.map((r) => <MailRow key={r.id} r={r} />)}
                </List>
              </VStack>
            </Card>
            <Reader />
          </HStack>
        </VStack>
      </HStack>
      <Composer />
    </Page>
  );
}
