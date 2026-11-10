> 本文件由 docs/milestones 镜像生成，施工以 docs/milestones 为唯一依据，两者冲突时以 docs/milestones 为准。

# m3-remaining —— M3 剩余任务卡需求

来源：`docs/milestones/M3.md`。本 spec 只镜像尚未完成的卡：M3-T08b、M3-T08c、M3-T08d、M3-T09b1、M3-T09b2、M3-T10a、M3-T10b、M3-T10c。

## 用户故事

- **US-1（写信与回复）**：作为用户，我希望在网页上写信、回复、转发时自动带好标题前缀、收件人与引用正文，并默认选中收到原邮件的那个发信邮箱，这样我不用手动挑身份。
- **US-2（文件夹设置）**：作为用户，我希望在账号设置里看到每个远端文件夹的角色与同步开关，能手动微调并立即保存，这样我能控制哪些文件夹参与同步。
- **US-3（端到端可信）**：作为维护者，我希望 M3 的整理、SSE、发信与「已发送」去重都有端到端测试兜底，这样升级时不会悄悄坏掉。

## 验收标准（EARS）

### M3-T08b：回复/转发初始态与默认发信身份纯函数

- WHEN 调用 `buildComposeInitialState(mode, message, accounts)` 且 mode 为 `reply` / `reply_all` / `forward`，THE SYSTEM SHALL 生成 `Re:` / `Fwd:` 标题前缀，且原文已带同前缀时不再叠加。
- WHEN 生成引用内容，THE SYSTEM SHALL 输出原信引用头（发件人显示名与地址、发送时间、原收件人）与原信正文格式化（HTML 转纯文本后按既有约定加引用前缀）。
- WHEN mode 为 `reply`，THE SYSTEM SHALL 仅回填原发件人；mode 为 `reply_all` 时额外保留其余收件人（去掉自己）；mode 为 `forward` 时清空全部收件人并保留原正文与附件引用信息。
- WHEN 调用 `pickFromIdentity(mode, message, accounts)`，THE SYSTEM SHALL 只从 `receive_only == false` 的可用发信邮箱中挑选。
- WHEN 为回复/转发且原邮件 to/cc 命中某账号地址（忽略大小写），THE SYSTEM SHALL 默认选中该邮箱。
- WHEN 原收信邮箱为 `receive_only == true` 或不属于任何可用发信邮箱，THE SYSTEM SHALL 回退到首个可用发信邮箱并返回 `fallbackReason`。
- WHEN 没有任何可用发信邮箱，THE SYSTEM SHALL 返回空选择并附带禁用原因文案。
- WHEN 调用上述两个函数，THE SYSTEM SHALL 保持无副作用（不发请求、不改全局状态）。

### M3-T08c：ComposeModal 骨架与发件人身份下拉

- WHEN 打开 ComposeModal，THE SYSTEM SHALL 渲染主题输入框、正文 textarea、To/Cc/Bcc 三区（复用 `RecipientInput`）、附件区占位、底部「发送」按钮与保存状态占位区、错误提示条。
- WHEN 渲染发件人身份下拉，THE SYSTEM SHALL 仅列出 `receive_only == false` 的邮箱（带颜色圆点与显示名）。
- WHEN 为回复/转发，THE SYSTEM SHALL 用 `pickFromIdentity` 默认选中收到原邮件的邮箱。
- WHEN 原收信邮箱为 `receive_only == true` 或不可用，THE SYSTEM SHALL 自动回退到首个可用发信邮箱并展示温和提示条。
- WHEN 无任何可用发信邮箱，THE SYSTEM SHALL 禁用下拉并给出原因文案。
- WHEN 收件人为空、存在非法邮箱或发件身份未选中，THE SYSTEM SHALL 禁用「发送」按钮。
- WHEN 点击「发送」，THE SYSTEM SHALL 调用可注入的 `onSend` 回调（默认 no-op），本卡不发真实请求。

### M3-T08d：草稿防抖自动保存、发送请求与 InboxPage 入口

- WHEN 写信内容变动，THE SYSTEM SHALL 防抖 2 秒后调用 `POST /api/v1/drafts` 保存草稿，并展示保存状态（未保存 / 保存中 / 已保存 + 时间）。
- WHEN 首次保存成功，THE SYSTEM SHALL 持有 `draft_id`，后续保存走更新语义。
- WHEN 关闭或收起窗口且存在未落盘变更，THE SYSTEM SHALL 立即 flush 保存。
- WHEN 点击「发送」，THE SYSTEM SHALL 调用 `POST /api/v1/messages/send` 并携带当前 `draft_id`，发送中禁用按钮防重复提交。
- WHEN 发送成功，THE SYSTEM SHALL 关闭弹窗并触发收件箱列表刷新；发送失败时展示后端错误并保留草稿内容。
- WHEN 在 InboxPage 点击「写信」或阅读器「回复 / 转发」，THE SYSTEM SHALL 以正确模式与原信打开 ComposeModal。

### M3-T09b1：账号文件夹弹窗（列表、默认禁用原因、立即同步）

- WHEN 打开账号文件夹弹窗，THE SYSTEM SHALL 调用 `GET /api/v1/accounts/:id/folders` 列出远端文件夹，展示 `remote_name`、未读数/总数、角色下拉与 `sync_enabled` 开关。
- WHEN 文件夹角色为 `all` / `important` 且 `sync_enabled == false`，THE SYSTEM SHALL 展示原因标签「系统已默认关闭同步，避免与收件箱产生重复邮件」。
- WHEN 点击「立即同步」，THE SYSTEM SHALL 调用 `POST /api/v1/accounts/:id/sync`，同步中禁用按钮并展示进度/结果提示。
- WHEN 加载中、文件夹为空或请求失败，THE SYSTEM SHALL 分别展示加载态、空态与错误态并提供重试入口。
- WHEN 本卡渲染角色下拉与同步开关，THE SYSTEM SHALL 以受控但「保存待接入」的状态呈现，不提交 PATCH。

### M3-T09b2：文件夹角色/同步开关实时保存与 AccountsPage 入口

- WHEN 切换角色或同步开关，THE SYSTEM SHALL 调用 `PATCH /api/v1/accounts/:id/folders/:folder_id`，采用乐观更新并在失败时回滚与提示。
- WHEN 用户对系统默认关闭同步的 `all` / `important` 文件夹手动开启同步，THE SYSTEM SHALL 先给出二次确认（说明可能与收件箱产生重复邮件），确认后才发 PATCH。
- WHEN 在 AccountsPage 的账号卡片操作区点击「文件夹设置」，THE SYSTEM SHALL 打开 AccountFoldersModal 并传入该账号。

### M3-T10a：M3 端到端测试夹具

- WHEN 需要多账号 fakemail 实例，THE SYSTEM SHALL 提供至少三种夹具：IMAP Capability 不含 `MOVE` 的实例、模拟 qq.com 账号、模拟 163.com 账号（要求 APPEND 到远端 Sent），并给出各实例 SMTP/IMAP 端口与账号密码获取方法。
- WHEN 需要等待账号注册、文件夹同步或邮件投递到位，THE SYSTEM SHALL 提供带超时的等待辅助，避免偶发抖动。
- WHEN 需要读取 SSE 事件，THE SYSTEM SHALL 提供带鉴权 Cookie 的 `GET /api/v1/events` 读取辅助，按事件名等待并解析 JSON，返回首个匹配事件或超时错误。
- WHEN 需要断言远端 IMAP 命令，THE SYSTEM SHALL 提供 COPY / `\Deleted` / EXPUNGE / MOVE / APPEND 的调用计数辅助（APPEND 复用既有 `AppendCount` / `AppendedMessages`，其余由 `recorder.go` 提供）。
- WHEN 本卡交付，THE SYSTEM SHALL 只提供夹具与辅助函数，不新增测试用例，且既有后端测试保持全绿。

### M3-T10b：SSE 实时事件与「不支持 MOVE」回落端到端

- WHEN 建立 SSE 连接后调用 `POST /api/v1/messages/batch-action` 标已读并归档，THE SYSTEM SHALL 在配置为不支持 `MOVE` 的 fakemail 实例上通过 `COPY + \Deleted + EXPUNGE` 在远端完成移动。
- WHEN 断言远端命令计数，THE SYSTEM SHALL 验证 MOVE 计数为 0 且 COPY / `\Deleted` / EXPUNGE 均被调用。
- WHEN 操作完成，THE SYSTEM SHALL 通过 SSE 收到 `message.updated` 事件，负载为 `{message_ids, action, target_folder_id}`，标已读与归档各一条，action 分别为 `mark_read` / `archive`。
- WHEN 需要核对已读状态与所在文件夹，THE SYSTEM SHALL 通过 `GET /api/v1/messages/{id}` 读回验证（事件负载不含 `is_read` / folder 字段）。

### M3-T10c：草稿发信联动与 qq.com / 163.com「已发送」去重端到端

- WHEN 创建草稿后调用 `POST /api/v1/messages/send` 发信，THE SYSTEM SHALL 自动删除关联草稿（`GET /api/v1/drafts` 不再返回它）。
- WHEN 用模拟 qq.com 账号发信，THE SYSTEM SHALL 验证 fakemail SMTP 收到邮件且未触发 IMAP APPEND。
- WHEN 用模拟 163.com 账号发信，THE SYSTEM SHALL 验证 SMTP 收到邮件、自动 APPEND 副本到远端 Sent 并写入本地数据库，且本地「已发送」不出现重复记录。
- WHEN 发信成功且本地「已发送」副本入库，THE SYSTEM SHALL 发布 `events.TypeMessageNew`；关联草稿删除后发布 `events.TypeMessageUpdated`（Hub 为 nil 时跳过）。
- WHEN 全流程执行，THE SYSTEM SHALL 通过 SSE 辅助断言收到对应事件（事件类型以 `events/hub.go` 常量为准，没有 `message.created`）。

## 非目标

- 本 spec 不覆盖 M3 已完成卡（M3-T01 ~ M3-T07、M3-T08a、M3-T09a、M3-T10a 之外的已完成项以任务清单为准）。
- 不覆盖 M4 的 Agent 令牌、防注入清洗、审批队列与 MCP（见 `m4-agent-core`、`m4-web-console`）。
