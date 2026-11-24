# 「归一」(Unifold) 已拍板决定清单 (`docs/DECISIONS.md`)

> 本文件记录主人与架构审查已最终拍板的决定。每条决定一行（包含：决定、理由、日期），编程 Agent 必须严格遵守，不得违背。

| 编号 | 决定（Decision） | 理由（Rationale） | 日期（Date） |
| :--- | :--- | :--- | :--- |
| D-01 | 产品定名「归一」(Unifold)，采用洁净室（Clean-room）方式从零构建，严禁参考、复制或改写任何其他邮件客户端或 AGPL/GPL 项目代码 | 确保代码版权 100% 干净独立，无外部传染性协议污染 | 2026-11-08 |
| D-02 | 项目开源协议采用 **AGPL-3.0**（外部贡献须签署 DCO），作者保留商业双授权可能；第三方依赖仅允许 MIT/Apache-2.0/BSD-2-Clause/BSD-3-Clause/ISC（`dompurify` 按 Apache-2.0 选用） | 既采用主流 OSI 开源协议防止云厂商闭源包装 SaaS 白嫖，又通过纯宽松依赖保证作者拥有独立商业授权权利 | 2026-11-08 |
| D-03 | 部署目标锁定 **1 vCPU / 1GB RAM**（如 GCP `e2-micro`）Docker 单容器 + Cloudflare Tunnel，后端选型 Go 1.23+ 与内嵌纯 Go SQLite (`modernc.org/sqlite` WAL 模式) | 省去 MySQL/Postgres/Redis/Elasticsearch 等吃内存中间件，常驻内存控制在 150MB 内 | 2026-11-08 |
| D-04 | 手机端采取「先 PWA，再 Expo（React Native）」路线，通过 OpenAPI 自动生成 `packages/shared` 供网页与 Expo 复用 | 先零成本满足手机桌面安装与通知，再平滑复用 70% 接口与状态代码构建原生 App | 2026-11-08 |
| D-05 | 搜索采用双引擎分流：关键词 ≥3 字符走 SQLite FTS5 `trigram` 索引（`content=''` 外部内容模式）；1–2 字符（如「发票」「合同」）回落为限定范围（最近 N 天/指定邮箱）扫描并设上限 100 条；可选穿透 IMAP SEARCH | 解决 FTS5 trigram 分词器无法匹配少于 3 字符短词的问题，同时避免 FTS5 重复存储正文撑爆磁盘 | 2026-11-08 |
| D-06 | 主密钥（Master Key）严禁默认存放在 `./data/.master.key`；优先读环境变量 `UNIFOLD_MASTER_KEY`，其次独立挂载路径（`/run/secrets/unifold_master_key` 或 `/etc/unifold/master.key`），首次自动生成时在日志与网页大字提醒备份 | 防止 `./data` 数据卷被整体拷走时「数据库（锁）和主密钥（钥匙）一起丢失」 | 2026-11-08 |
| D-07 | 邮箱凭据采用 **DEK+KEK 信封加密**（每邮箱独立随机 DEK 加密凭据，主密钥 KEK 包裹 DEK，记录 `key_version`），并提供 `unifold rotate-master-key` 命令 | 轮换主密钥时只需在事务内重包各邮箱的 DEK，无需用户重新输入十几个邮箱的授权码 | 2026-11-08 |
| D-08 | 导出配置备份包必须用用户另设的「备份密码」（Argon2id 派生密钥）解密后再重新加密；界面讲清整库备份与主密钥分开保管且缺一不可 | 原库密文绑定原机器主密钥，换机器直接导入会无法解密，必须用独立备份密码重加密才能跨机器恢复 | 2026-11-08 |
| D-09 | 默认不同步 Gmail 的 `[Gmail]/All Mail` 与 `[Gmail]/Important` 文件夹；统一收件箱跨文件夹及跨邮箱（含自动转发邮件）按 `Message-ID`（Gmail 优先结合 `X-GM-MSGID`）去重，只显示一份 | 消除 Gmail 标签映射为多文件夹以及多邮箱自动转发造成的同信重复刷屏 | 2026-11-08 |
| D-10 | 每个启用邮箱最多维护 **2 条** IMAP 连接：1 条专职对 `INBOX` 做 `IDLE` 实时监听，1 条 Worker 工作连接负责其余文件夹轮询（5–15 分钟）、拉正文与执行同步队列 | `IDLE` 连接不能同时发普通命令，双连接既避免频繁打断 `IDLE`，又严格遵守 163/QQ 的并发连接数限制 | 2026-11-08 |
| D-11 | 头体分离与压缩存储：`messages` 主表不存正文，正文单独存 `message_bodies` 表并用 `zstd` 压缩；首次同步只拉信头 + 纯文本片段，完整 HTML 正文点开再拉或后台低优先级补齐 | 大幅降低首次同步耗时、内存峰值与 1GB 小机器的磁盘占用，保证邮件列表翻页毫秒级响应 | 2026-11-08 |
| D-12 | Go 后端必须显式注册 `github.com/emersion/go-message/charset`（依赖 `golang.org/x/text`，BSD 协议）解码 GBK/GB2312/GB18030/Big5 编码邮件，并在网易邮箱登录时自动发送 RFC 2971 `IMAP ID` | 彻底解决国内传统邮件系统中文乱码问题，以及网易 163/126/yeah 邮箱报错 `Unsafe Login` 拦截问题 | 2026-11-08 |
| D-13 | 发信后存「已发送」按服务商智能判断：Gmail、QQ、Outlook 等服务器会自动存已发送副本的跳过 `IMAP APPEND`，网易、高校及自定义邮箱执行 `IMAP APPEND` | 避免在 Gmail/QQ 等邮箱的「已发送」文件夹里产生两封一模一样的重复邮件 | 2026-11-08 |
| D-14 | 邮箱自动配置采用「内置主流服务商表 + Mozilla Thunderbird ISPDB + 查询域名 DNS MX 记录推断（识别高校 `.edu.cn` 与腾讯/网易/阿里企业邮）」三级引擎 | 让普通用户不仅能秒配 163/QQ/Gmail，输入学校或公司邮箱也能自动识别出背后的企业邮服务器 | 2026-11-08 |
| D-15 | 增量同步优先使用 `CONDSTORE`/`QRESYNC` 的 `MODSEQ` 增量拉取标志位，不支持才分批 `FETCH FLAGS`；移动邮件不支持 `MOVE` 扩展时回落为 `COPY + \Deleted + UID EXPUNGE`（兼顾无 `UIDPLUS` 安全回落） | 兼容从现代云邮箱到老旧高校/政企自建邮局的全部 IMAP 服务器差异 | 2026-11-08 |
| D-16 | 登录安全在 M1 即内置 Argon2id 密码哈希、TOTP 两步验证（含恢复码）与防爆破限流；Web 端用 `httpOnly` Cookie 会话，App 用短期 JWT + Refresh Token；多端状态通过 SSE (`/api/v1/events`) 实时同步 | 守住汇聚十几个邮箱的总大门，同时保证网页与移动端已读状态和新信通知实时同步 | 2026-11-08 |
| D-17 | AI Agent 访问采用三档权限令牌（`read`/`organize`/`send`），返回给 Agent 的邮件强制剥离隐藏样式并套 `<untrusted_email_content>` 标签；发信默认进待确认队列由人类在网页/App 一键批准，也可按令牌单独开「免确认 + 每日上限」 | 兼顾防提示词注入安全底线（人工一键确认）与高频可信自动化脚本的便利性（免确认限额） | 2026-11-08 |
| D-18 | 所有核心业务表（含 `sync_actions`）统一强制包含 `user_id` 外键，字段名统一小写 `snake_case`（修正 `is_answered`）；保留 M1–M6 里程碑顺序（TOTP 入 M1、Gmail 去重与双连接入 M2、配置备份入 M5） | 保证多租户隔离铁律无死角，且每个里程碑交付物清晰、可由 DeepSeek V4 编程 Agent 逐卡执行 | 2026-11-08 |
| D-19 | 依赖协议白名单的**点名例外**（仅三个包名，仅限开发期传递依赖）：`argparse`（Python-2.0，`openapi-typescript` → `@redocly/openapi-core` → `js-yaml` 引入）、`caniuse-lite`（CC-BY-4.0，`browserslist` 引入）、`@csstools/color-helpers`（MIT-0，`jsdom` → `@asamuzakjp/css-color` 引入）。它们只在开发/构建/测试时使用，不得进入生产依赖、构建产物或单二进制；Python-2.0、CC-BY-4.0、MIT-0 这三种协议本身**不加入**白名单，其他包用这些协议仍按 D-02 拒绝 | 三者均为宽松、非传染协议，且只在开发工具链中出现、不随产品分发；为不改动上游工具链而做最窄放行，不削弱 D-02 | 2026-11-11 |
| D-20 | `main` 分支受保护：只能经 PR 合并，必须通过 CI 的 `backend`、`web` 两个检查（与 `make test`/`make lint` 一致），线性历史，禁止强推和删除，管理员也不例外；自动施工每张卡推 `card/<卡号>` 分支开 PR，CI 全过后自动 rebase 合并（保留原作者与 Signed-off-by） | 防止未过测试或未审的改动直接进 main，也防误操作强推覆盖历史 | 2026-11-11 |
| D-21 | 依赖协议的**按目录例外**（主人 2026-11-12 08:54 批准「OK，放」，允许运行期使用）：① `web/`：shadcn/ui 的 Dialog、AlertDialog、Sheet、Select、DropdownMenu、Popover、Command 等组件经 `react-remove-scroll` 等带进的 `tslib`（0BSD），仅此一个包名、仅限 `web/` 依赖树；② `mobile/`：Expo / React Native 依赖树中协议为 `MPL-2.0`、`BlueOak-1.0.0`、`Unlicense`、`0BSD` 的包（如 `lightningcss`、`glob`/`minimatch`/`lru-cache`/`sax`、`big-integer`、`stream-buffers`、`jsc-safe-url`），仅限 `mobile/` 依赖树；`MPL-2.0` 的包只用不改其文件（不 patch、不把其源码复制进仓库）。这四种协议本身**不加入**白名单：同一个包若也出现在 `backend/`、`packages/*` 或其他目录的依赖树仍按 D-02 拒绝；以后出现的其他新许可仍须先问主人。登记在 `scripts/license-exceptions.txt`（`scope=web` / `scope=mobile`），由 `scripts/check-licenses.sh` 检查 | 均为宽松或文件级弱 copyleft 协议，只用不改不传染本项目代码；按目录最窄放行，换来 shadcn 完整组件（弹窗、下拉、浮层）与 Expo 安卓端可施工，不削弱 D-02 | 2026-11-12 |
| D-22 | 读信与审批页**外部图片默认直接显示**（主人 2026-11-13 10:00「根本没必要」）：去掉拦截提示条与「显示本次图片」按钮；DOMPurify 消毒（脚本、iframe、表单、事件属性、javascript: 链接）与沙箱 iframe（无 allow-scripts / allow-same-origin）保留不降级，图片请求不带 Referer | 自用场景下拦截带来的麻烦大于追踪像素的隐私收益；真正的安全边界是消毒与沙箱，不受影响 | 2026-11-13 |
| D-23 | **AI 接口（用户自带 key）**（主人 2026-11-13 10:10/10:12）：设置里填 OpenAI 兼容地址 + key + 模型，用于①新邮件自动分类、②一键翻译。AI 只读信不发信，不新增发信路径；key 用信封加密存 `ai_settings`，参与主密钥轮换，任何响应/日志/审计不回显；只送发件人、主题与开头片段（分类）或清洗后的纯文本（翻译），邮件内容一律包在不可信标签里；翻译结果不入库、不覆盖原文；分类只有四类 important（重要/通知/待回复合并）、promo（订阅推广）、billing（账单订单）、otp（验证码），其余 other，只在归一本地标记、不移动远端邮件；每日调用上限；不引新依赖。验证码识别以规则为主（关键词 + 4–8 位码），AI 只作补充。2026-11-13 11:39–11:54 主人补：AI 改为「供应商」可插拔——「分类」「翻译」两组各自选供应商与 key/模型；适配器 OpenAI 兼容、Anthropic Messages、Gemini 原生（纯 HTTP，不引依赖），分类另有决策模型 TypeSafe Jev（产品默认，`api.typesafe.ai/v1/systemone` choice 题）与 Articul8 Bivia（`api.articul8.ai/bivia/choice`，弃权记 other）；state 截约 2000 字；前端预设一键填地址；演示环境测试时分类用 Bivia | 主人觉得服务商自带分法都不好、要统一四类；只读与加密把风险压到最低 | 2026-11-13 |
| D-24 | **发信附件整块读入内存，铁律 2「附件流式、单次请求内存增量 ≤4MB」对发信附件这一处例外**（2026-11-13 Hark 施工线改 M6-H08a 卡）：人工发信的附件读入内存后交给 go-mail，靠上限兜底：单个 ≤20MB、合计 ≤25MB、最多 10 个；同一进程同时只组装/发送 1 封带附件的邮件。上传（H08b）与转发原附件（H08c 拷临时文件）仍是流式落盘，只有组装发信这一步整块。 | 仓库锁定的 go-mail v0.4.4 的 `AttachReader` 先 `io.ReadAll`，`msgWriter.writeBody` 把每个部分的整段 base64 写进内存缓冲；查过最新 v0.8.2 的 `writeBody` 仍是同样写法，升级同一依赖也做不到流式，自己拼 multipart 又要重写已有发信、已发送副本（`SendResult.Raw`）和测试。限额 + 单并发让最坏峰值约 100MB，在 1GB 机器上可控。以后若 go-mail 改成流式或另有合规库，再改回流式 | 2026-11-13 |

- 2026-11-08｜产品英文名 Unifold，中文名归一
- 2026-11-08｜部署在主人自己的域名下（具体地址不写进仓库）
- 2026-11-08｜仓库 unifold-mail，包名 @augustlies/unifold

- D-25（2026-11-24）｜手机端视觉体系由白瓷/墨釉切换为 Material 3，以 `mobile/docs/DESIGN-M3.md` 为准。信息架构与业务行为不变；单文件行数超过 350 行提醒，超过 500 行门禁失败。
