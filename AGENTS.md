# AGENTS.md —— 「归一」(Unifold) 编程 Agent 最高执行规矩

> **注意**：每次开启新会话或执行任何任务前，必须先完整阅读本文件，再阅读 `docs/BLUEPRINT.md` 与当前里程碑任务卡（`docs/milestones/M1.md`…`M6.md`）。本文件每条规矩均为硬性约束，必须能被命令或脚本直接检查。

---

## 1. 项目一句话定位

**「归一」(Unifold)** 是一款从零洁净室（Clean-room）构建、以 **AGPL-3.0** 协议开源、专为 **1 vCPU / 1GB RAM** 微型服务器（如 GCP `e2-micro`）设计的自托管多邮箱聚合与 AI Agent 安全网关（内置 HTTP API 与 MCP Server，支持信封加密、双连接 IMAP 同步、中文编码兼容与 AI 发信人工确认锁）。

---

## 2. 目录地图（Monorepo 结构）

```text
unifold/
├── docs/
│   ├── BLUEPRINT.md                  # 最高架构宪章（数据表 DDL、接口、协议与安全细节全在此）
│   ├── DECISIONS.md                  # 已拍板的重大技术决定（只读，不可违背）
│   ├── QUESTIONS.md                  # 遇到蓝图未写清的问题写在这里并停下
│   ├── openapi.yaml                  # REST API 的 OpenAPI 3.1 规范契约
│   └── milestones/
│       ├── M1.md … M6.md             # 里程碑任务卡（每次只执行其中一个小任务）
├── AGENTS.md                         # 本文件：编程 Agent 根目录规矩
├── CLAUDE.md                         # 指向 AGENTS.md
├── Makefile                          # 构建、测试、Lint、生成代码与启动服务的统一入口
├── Dockerfile                        # 多阶段构建单容器镜像（<60MB）
├── docker-compose.yml                # 单容器部署与 Cloudflare Tunnel 配置
├── backend/                          # Go 1.23+ 后端工程
│   ├── cmd/unifold/main.go             # 唯一入口（支持 serve 与 rotate-master-key 子命令）
│   ├── internal/
│   │   ├── config/                   # 环境变量与主密钥（KEK）加载
│   │   ├── crypto/                   # AES-256-GCM 信封加密（DEK+KEK）、Argon2id、TOTP
│   │   ├── db/migrations/            # SQLite 增量迁移脚本（001_init.sql ...）
│   │   ├── db/repository/            # 数据库访问层（所有函数第一个业务参数必为 userID）
│   │   ├── autodiscover/             # 三级自动发现（内置表 + Thunderbird ISPDB + DNS MX）
│   │   ├── imapengine/               # 双连接 IMAP 引擎（IDLE + Worker、CONDSTORE、MOVE 回落、GBK 解码）
│   │   ├── smtpengine/               # SMTP 发信引擎与「已发送」按服务商去重
│   │   ├── search/                   # 双引擎搜索（≥3 字 FTS5 trigram + 1-2 字范围扫描 + 远端 SEARCH）
│   │   ├── sanitizer/                # 邮件 HTML 消毒与 <untrusted_email_content> 防提示词注入清洗
│   │   ├── events/                   # SSE 多端实时事件推送
│   │   ├── api/                      # HTTP 路由、限流、Cookie/JWT 与 Agent Token 鉴权中间件
│   │   └── mcpserver/                # MCP 协议服务端（/mcp 与 /mcp/sse）
│   └── pkg/                          # 通用无状态工具与测试用内存 Fake IMAP/SMTP Server
├── packages/
│   └── shared/                       # Web 与 Expo 共用的 TypeScript 类型、API Client 与中英词典
├── web/                              # React 19 + TypeScript + Vite + Tailwind CSS 前端（含 PWA）
└── mobile/                           # [M6 启用] Expo (React Native) 手机 App
```

---

## 3. 常用命令（构建 / 测试 / Lint / 起服务）

在仓库根目录下统一通过 `Makefile` 或直接运行以下命令：

| 操作类别 | 标准命令 | 说明 |
| :--- | :--- | :--- |
| **生成 API 类型** | `make gen-api` | 从 `docs/openapi.yaml` 生成 `packages/shared/src/types/openapi.d.ts` |
| **后端单元测试** | `cd backend && go test -v -race ./...` | 跑通全部 Go 单元测试与竞态检测（含内存假 IMAP/SMTP 测试） |
| **前端与共享包测试** | `pnpm --filter @unifold/shared test && pnpm --filter @unifold/web test` | 跑通前端与共享包测试 |
| **全量测试** | `make test` | 依次执行后端与前端全部自动化测试 |
| **代码静态检查 (Lint)** | `make lint` | 执行 `cd backend && go vet ./...` 与 `pnpm -r typecheck && pnpm -r lint` |
| **本地开发起服务** | `make dev` | 启动 Go 后端（`:8080`）与 Vite 前端开发服（`:5173`） |
| **编译单二进制** | `make build` | 编译前端静态资源并通过 `go:embed` 打包进 `backend/bin/unifold` |
| **主密钥轮换** | `./backend/bin/unifold rotate-master-key --old-key <old> --new-key <new>` | 在不重填邮箱授权码的情况下重包所有 DEK |
| **Docker 构建与运行** | `docker compose up --build -d` | 在限制 `1 vCPU / 1GB RAM` 条件下启动单容器服务 |

---

## 4. 八条铁律（违反任意一条即视为任务失败）

### 铁律 1：洁净室与依赖协议白名单（License Whitelist）
* 本项目从零编写，**严禁复制、参考或改写任何其他邮件客户端或任何 GPL/AGPL/LGPL 项目的代码**。
* 引入任何第三方 Go module 或 npm package 前，必须核查其 `LICENSE`：**仅允许使用 `MIT`、`Apache-2.0`、`BSD-2-Clause`、`BSD-3-Clause`、`ISC` 协议**（`dompurify` 明确按 `Apache-2.0` 选用；唯一例外见 `docs/DECISIONS.md` D-19：仅 `argparse`、`caniuse-lite`、`@csstools/color-helpers` 三个包名、仅限开发期传递依赖，其协议不因此进入白名单）。严禁引入任何传染性协议或商业受限协议依赖。

### 铁律 2：1核 1G 资源红线（Resource Hard Limits）
* 部署目标为 **1 vCPU / 1GB RAM**（GCP `e2-micro`）单容器：
  * **严禁引入外部重型中间件**（禁止 Redis、Elasticsearch、Meilisearch、PostgreSQL、MySQL、Kafka、RabbitMQ）。
  * **双连接上限**：每个启用的邮箱账号最多同时维持 **2 条** IMAP 连接（1 条仅对 `INBOX` 做 `IDLE`，1 条 Worker 连接做轮询、拉正文与同步操作）。
  * **头体分离与流式附件**：`messages` 主表严禁存正文；正文经 `zstd` 压缩后存入 `message_bodies`；`messages_fts` 必须使用 `content=''`（external content）模式；附件必须流式读写（单次请求内存增量 ≤ 4MB）。
  * 单代码文件（`.go` / `.ts` / `.tsx`）行数不得超过 **350 行**，超限必须按职责拆分。

### 铁律 3：全表 `user_id` 强制隔离（Multi-tenancy Isolation）
* 数据库所有核心业务表（`email_accounts`, `folders`, `messages`, `message_bodies`, `attachments`, `sync_actions`, `drafts`, `agent_tokens`, `outbound_approvals`, `audit_logs`）**必须包含 `user_id` 列**。
* `backend/internal/db/repository/` 下所有 CRUD 方法的签名必须以 `(ctx context.Context, userID string, ...)` 开头，且每条 SQL 查询/更新/删除语句必须包含 `WHERE user_id = ?`。严禁编写不带 `user_id` 过滤的业务 SQL。

### 铁律 4：数据库迁移只加不删（Additive-Only Migrations）
* 所有 SQLite 迁移脚本放在 `backend/internal/db/migrations/` 下，按 `001_xxx.sql` 顺序编号。
* 升级迁移**只允许做加法**（`CREATE TABLE`, `ALTER TABLE ADD COLUMN`, `CREATE INDEX`），**严禁删除已有表、严禁删除或破坏 `email_accounts` 中的加密凭据列**，确保任何版本升级都无需用户重填授权码。

### 铁律 5：密钥不进仓库，主密钥不进数据卷（Secrets Out of Repo & Data Volume）
* **严禁将任何密码、私钥、`.master.key`、`.env`、真实邮箱账号或 Token 提交进 Git 仓库**（必须在 `.gitignore` 中拦截）。
* 主密钥（Master Key / KEK）读取优先级必须严格为：环境变量 `UNIFOLD_MASTER_KEY` > 独立挂载密钥文件（`/run/secrets/unifold_master_key` 或 `/etc/unifold/master.key`）。**严禁将主密钥默认生成在 `./data/.master.key`（即与 SQLite 数据库相同的挂载卷内）**。

### 铁律 6：永不打印或回传凭据（Zero Credential Leakage）
* **严禁在任何日志（`log` / `slog` / `fmt`）、错误消息或 `audit_logs` 中打印**：明文密码、邮箱授权码、OAuth Token、DEK、Master Key、TOTP Secret、`gy_pat_` 完整令牌或备份密码。
* **严禁在任何 HTTP API 或 MCP 响应中返回** `encrypted_credential`、`encrypted_dek`、`password_hash`、`totp_secret_enc`、`token_hash`（Go struct 必须打上 `json:"-"` 标签）。

### 铁律 7：每次只做当前任务卡的一个小任务（One Task at a Time）
* 严格按照 `docs/milestones/M1.md` 至 `M6.md` 的编号顺序推进。
* 每次会话只聚焦完成当前指定的小任务（例如 `M1-T03`），**严禁跨任务、跨里程碑超前编写无关代码**，也严禁顺手重构未在当前任务卡中列出的模块。

### 铁律 8：改完必须跑通测试与静态检查（Test Before Commit）
* 任何代码修改完成后，必须实际运行对应小任务卡中列出的**验收命令**以及 `go test ./...` / `pnpm typecheck`。测试未全部通过前，严禁标记任务完成或提交代码。

---

## 5. 完成定义（Definition of Done, DoD）

一个里程碑小任务（如 `M1-T04`）只有在同时满足以下 6 项条件时才算「完成」：
1. 任务卡指定要新建/修改的文件已全部实现，且每个代码文件不超过 350 行；
2. 编写了对应的自动化测试（单元测试或集成测试），正常路径与异常边界均有覆盖；
3. 运行该小任务的**验收命令**，退出码为 `0`；
4. 运行全量 `make test` 与 `make lint` 零报错；
5. 检查 `git status` 与 `git diff`，确认未混入任何临时密钥文件、测试数据库文件（`*.db`, `*.db-wal`）或未授权的第三方依赖；
6. 已按规范格式完成一次独立的 Git Commit。

---

## 6. Git 提交信息格式（Conventional Commits + DCO）

每次完成一个小任务并通过测试后，立即提交，格式必须为：

```text
<type>(<scope>): [M<X>-T<YY>] <简明中文描述>

Signed-off-by: <Name> <email>
```

* **允许的 `<type>`**：`feat`（新功能）、`fix`（修 Bug）、`test`（补测试）、`docs`（改文档）、`refactor`（重构）、`chore`（构建/配置）。
* **允许的 `<scope>`**：`config`, `crypto`, `db`, `auth`, `autodiscover`, `imap`, `smtp`, `search`, `sanitizer`, `events`, `api`, `mcp`, `shared`, `web`, `mobile`, `docker`。
* **示例**：
  * `feat(crypto): [M1-T02] 实现 AES-256-GCM 信封加密与 rotate-master-key 命令`
  * `feat(imap): [M2-T03] 实现双连接模型与 CONDSTORE 增量标志同步`

---

## 7. 遇到蓝图没写清楚时怎么办（Stop-and-Ask Protocol）

如果在执行任务过程中，发现：
1. `docs/BLUEPRINT.md`、`docs/DECISIONS.md` 或当前 `docs/milestones/M*.md` 中存在未定义的行为、缺失的字段或相互矛盾的要求；
2. 需要引入某个不在技术选型表中的新外部服务或存疑依赖；

**必须立即采取以下步骤**：
1. **停止在该模糊点上自由发挥或瞎猜**；
2. 打开 `docs/QUESTIONS.md`，按如下模板追加问题记录：
   ```markdown
   ### [Q-编号] 关联任务：M<X>-T<YY>
   - **问题描述**：简明说明哪里不明确或有冲突。
   - **可选方案**：
     - 方案 A：...（优缺点）
     - 方案 B：...（优缺点）
   - **建议默认值**：...
   ```
3. 暂停当前受阻任务并向人类报告，等待人类拍板写入 `docs/DECISIONS.md` 后再继续。

## 防屎山规矩（2026-11-10 起，所有卡适用）

1. **开工先读 `CODE_MAP.md`**（根目录代码地图）。鉴权、错误返回、JSON 读写、数据库调用、邮件解析/清洗、事件发布等已有现成函数的，必须复用，不许另写一份。新增公共函数时，顺手在 `CODE_MAP.md` 对应位置补一行。
2. **拆分按业务动作命名**：禁止 `_part2`、`_2`、`_ext`、`misc`、`common2`、`helper2`、`utils2` 这类无意义文件名（如 `send_validate.go`、`draft_autosave.ts` 才对）。确实拆不开、硬拆会更乱时，不要乱砍：停下输出 BLOCKED 说明原因，由任务卡加一行「350 行豁免：`路径`（原因）」，该文件放宽到 500 行。
3. **前后端类型统一**：`web/` 里禁止自定义 API 数据类型（请求、响应、实体的 interface/type），一律从 `@unifold/shared`（`packages/shared`）引用；共享包缺类型，按卡在共享包里补。
自查脚本和审计会检查以上三条。
