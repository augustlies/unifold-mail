import {HStack} from '@astryxdesign/core/HStack';
import {VStack} from '@astryxdesign/core/VStack';
import {StackItem} from '@astryxdesign/core/Layout';
import {Card} from '@astryxdesign/core/Card';
import {Heading} from '@astryxdesign/core/Heading';
import {Text} from '@astryxdesign/core/Text';
import {Button} from '@astryxdesign/core/Button';
import {IconButton} from '@astryxdesign/core/IconButton';
import {Kbd} from '@astryxdesign/core/Kbd';
import {SegmentedControl, SegmentedControlItem} from '@astryxdesign/core/SegmentedControl';
import {List, ListItem} from '@astryxdesign/core/List';
import {Token} from '@astryxdesign/core/Token';
import {Divider} from '@astryxdesign/core/Divider';
import {Banner} from '@astryxdesign/core/Banner';
import {MetadataList, MetadataListItem} from '@astryxdesign/core/MetadataList';
import {Avatar} from '@astryxdesign/core/Avatar';
import {Bot, CornerDownLeft, ShieldCheck, ExternalLink, Code2, X} from 'lucide-react';
import {Page, Rail, ProviderGlyph, SenderAvatar} from './shared';

const QUEUE = [
  {id: 'a1', agent: '周报助手', to: '王思远', subject: 'Re: 组会改到下周三 14:00，地点 B204', time: '09:20', on: true},
  {id: 'a2', agent: '周报助手', to: 'team@lab.tsinghua.edu.cn', subject: '第 46 周课题组周报', time: '09:18'},
  {id: 'a3', agent: '报销小帮手', to: 'caiwu@company.cn', subject: '10 月差旅报销单（3 张发票）', time: '昨天', done: '已批准 · 已发送'},
  {id: 'a4', agent: '报销小帮手', to: 'li.qian@company.cn', subject: '能否把截止日延到周五', time: '周二', done: '已驳回'},
];

function QueueRow({q}: {q: (typeof QUEUE)[number]}) {
  return (
    <ListItem
      itemKey={q.id}
      className="uf-queue-item"
      data-proto-queue={q.id}
      isSelected={q.on}
      startContent={<Avatar name={q.agent} size={32} />}
      label={<Text weight="semibold" maxLines={1}>{q.subject}</Text>}
      description={<Text type="supporting" maxLines={1}>{q.agent} → {q.to}</Text>}
      endContent={
        <VStack gap={1} hAlign="end">
          <Text type="supporting" hasTabularNumbers>{q.time}</Text>
          {q.done ? <Token size="sm" color={q.done === '已驳回' ? 'red' : 'green'} label={q.done} /> : <Token size="sm" color="yellow" label="待批准" data-proto={q.on ? 'status' : undefined} />}
        </VStack>
      }
      onClick={() => {}}
    />
  );
}

export default function ApprovalPrototype() {
  return (
    <Page title="归一 · 审批 Agent 外发邮件">
      <HStack gap={0} className="uf-shell">
        <Rail current="approvals" pending={2} />
        <VStack gap={3} className="uf-main" padding={4} paddingInlineStart={5}>
          <HStack gap={4} vAlign="center" className="uf-head">
            <VStack gap={0}>
              <Heading level={1}>待审批</Heading>
              <Text type="supporting" hasTabularNumbers><span className="uf-count" data-proto="pending">2</span> 封等你确认 · 今天已批准 5 封、驳回 1 封</Text>
            </VStack>
            <StackItem size="fill" />
            <SegmentedControl value="pending" onChange={() => {}} label="审批状态">
              <SegmentedControlItem value="pending" label="待批准" />
              <SegmentedControlItem value="sent" label="已发送" />
              <SegmentedControlItem value="rejected" label="已驳回" />
              <SegmentedControlItem value="all" label="全部" />
            </SegmentedControl>
          </HStack>
          <HStack gap={3} className="uf-panes">
            <Card padding={0} className="uf-listcard uf-queue" aria-label="审批队列">
              <List hasDividers edge="bleed" className="uf-list" aria-label="审批单">
                {QUEUE.map((q) => <QueueRow key={q.id} q={q} />)}
              </List>
            </Card>
            <HStack gap={3} className="uf-mirror">
              <Card padding={0} className="uf-col" aria-label="被回复的原信">
                <VStack gap={4} padding={6}>
                  <Text type="supporting">它回复的是这封信</Text>
                  <Heading level={3}>组会改到下周三 14:00，地点 B204</Heading>
                  <HStack gap={3} vAlign="center">
                    <SenderAvatar name="王思远" via="edu" size={36} />
                    <VStack gap={0}>
                      <Text weight="semibold">王思远</Text>
                      <Text type="code" color="secondary">wangsy@tsinghua.edu.cn</Text>
                    </VStack>
                    <StackItem size="fill" />
                    <Text type="supporting" hasTabularNumbers>今天 09:12</Text>
                  </HStack>
                  <VStack gap={3} className="uf-prose">
                    <Text as="p" color="secondary">同学们好：</Text>
                    <Text as="p" color="secondary">因为二楼报告厅下周检修，组会改到下周三（11 月 25 日）14:00，B204。时长不变，两个小时。</Text>
                    <Text as="p" color="secondary">请每人把这一季度的进展整理成三页 PPT：做了什么、卡在哪里、下季度打算。周二晚上 22:00 之前发我。</Text>
                  </VStack>
                  <Divider />
                  <MetadataList label={{width: 88}}>
                    <MetadataListItem label="Agent 令牌"><HStack gap={2} vAlign="center"><Bot size={16} strokeWidth={1.75} /><Text>周报助手</Text><Token size="sm" label="send · 需人工确认" /></HStack></MetadataListItem>
                    <MetadataListItem label="可用邮箱">清华邮箱、zhouning@gmail.com</MetadataListItem>
                    <MetadataListItem label="今天已发"><Text hasTabularNumbers>3 / 20 封</Text></MetadataListItem>
                    <MetadataListItem label="提交时间"><Text hasTabularNumbers>2026-11-14 09:20:41</Text></MetadataListItem>
                  </MetadataList>
                </VStack>
              </Card>
              <Card padding={0} className="uf-col uf-col-draft" aria-label="Agent 写的草稿" data-proto="draft">
                <VStack gap={0}>
                  <VStack gap={4} padding={6} className="uf-draft-body">
                    <HStack gap={2} vAlign="center">
                      <Text type="supporting">将原样发出</Text>
                      <StackItem size="fill" />
                      <Token size="sm" color="yellow" label="待批准" data-proto="status-top" />
                    </HStack>
                    <MetadataList label={{width: 88}}>
                      <MetadataListItem label="发件"><HStack gap={2} vAlign="center"><ProviderGlyph p="edu" size={16} /><Text type="code">zn2021@mails.tsinghua.edu.cn</Text></HStack></MetadataListItem>
                      <MetadataListItem label="收件"><Text type="code">wangsy@tsinghua.edu.cn</Text></MetadataListItem>
                      <MetadataListItem label="主题">Re: 组会改到下周三 14:00，地点 B204</MetadataListItem>
                    </MetadataList>
                    <Banner status="success" icon={<ShieldCheck size={18} strokeWidth={1.75} />} title="HTML 正文与纯文本一致" description="没有隐藏文字，链接 1 个，已列在下面。" />
                    <VStack gap={3} className="uf-prose">
                      <Text as="p">王老师好，</Text>
                      <Text as="p">收到，下周三 14:00 我准时到 B204。三页进展 PPT 我会在 <strong>周二（11 月 24 日）20:00 前</strong> 发给您，重点写数据清洗卡住的那部分：目前 1.2 万条样本里有 7.4% 的标注不一致，想听听您的建议。</Text>
                      <Text as="p">另外我把上次讨论的对比实验结果放在共享盘了：</Text>
                      <Text as="p" color="accent">https://pan.tsinghua.edu.cn/s/7Kq2xRm</Text>
                      <Text as="p">周宁</Text>
                    </VStack>
                    <HStack gap={2}>
                      <Token label="打开链接前先核对域名" icon={<ExternalLink size={14} strokeWidth={1.75} />} />
                      <Token label="查看 HTML 源" icon={<Code2 size={14} strokeWidth={1.75} />} onClick={() => {}} />
                    </HStack>
                  </VStack>
                  <span className="uf-seal" aria-hidden="true">
                    <svg viewBox="0 0 100 100" fill="none" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="50" cy="50" r="44" stroke="var(--color-success)" />
                      <path d="M30 51l13 13 27-28" stroke="var(--color-success)" />
                    </svg>
                  </span>
                  <VStack padding={4} paddingInline={6} gap={3} className="uf-decision">
                    <Divider />
                    <HStack gap={2} vAlign="center">
                      <Text type="supporting" data-proto="decision-hint">看过正文再批，批准后在后台发送。</Text>
                      <StackItem size="fill" />
                      <Button label="驳回…" variant="ghost" data-proto="reject" />
                      <Button label="批准并发送" variant="primary" icon={<CornerDownLeft size={16} strokeWidth={1.75} />} data-proto="approve" />
                    </HStack>
                  </VStack>
                </VStack>
              </Card>
            </HStack>
          </HStack>
        </VStack>
      </HStack>
      <Card padding={3} elevation="high" className="uf-toast" data-proto="toast" hidden aria-live="polite">
        <HStack gap={2} vAlign="center"><ShieldCheck size={16} strokeWidth={1.75} /><Text data-proto="toast-text">已批准，正在从清华邮箱发出…</Text><IconButton label="关闭" variant="ghost" size="sm" icon={<X size={16} strokeWidth={1.75} />} /></HStack>
      </Card>
    </Page>
  );
}
