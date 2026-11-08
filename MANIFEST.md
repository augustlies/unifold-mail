# 「归一」(Unifold) 定稿工程文档清单 (`MANIFEST.md`)

| 文件路径 | 一句话说明 |
| :--- | :--- |
| [`README.md`](<README.md>) | 面向用户的中英双语项目简介、核心特性、快速启动命令与 AGPL-3.0 协议声明。 |
| [`AGENTS.md`](<AGENTS.md>) | 给编程 Agent（DeepSeek V4）的根目录最高执行规矩，涵盖项目定位、目录地图、常用命令、八条铁律、完成定义（DoD）、Git 提交格式与遇疑停笔机制。 |
| [`CLAUDE.md`](<CLAUDE.md>) | 兼容 Claude Code 等工具的入口规则文件，指向 `AGENTS.md`。 |
| [`docs/BLUEPRINT.md`](<docs/BLUEPRINT.md>) | 定稿产品与技术架构总蓝图（Single Source of Truth），采用「大白话解释 + 给 AI 的技术规范」双层写法，包含功能演进、核心细节、安全设计、技术选型、13 张核心表 DDL、API/MCP 列表及 AGPL-3.0 协议说明。 |
| [`docs/DECISIONS.md`](<docs/DECISIONS.md>) | 主人已拍板的 18 条核心架构与工程决定清单（含决定、理由与日期 `2026-11-08`）。 |
| [`docs/QUESTIONS.md`](<docs/QUESTIONS.md>) | 供编程 Agent 在遇到文档未明确规定之处时记录问题并停下待拍板的清单（当前状态为「暂无」）。 |
| [`docs/milestones/M1.md`](<docs/milestones/M1.md>) | 里程碑 1 任务卡（12 个细粒度小任务）：地基搭建、SQLite WAL、DEK+KEK 信封加密与主密钥轮换、Argon2id + TOTP 两步验证、三级邮箱自动发现引擎与 Docker 单容器打包。 |
| [`docs/milestones/M2.md`](<docs/milestones/M2.md>) | 里程碑 2 任务卡（12 个细粒度小任务）：双连接（1 IDLE + 1 Worker）收信引擎、CONDSTORE 增量同步、GBK/Big5 中文解码、头体分离与 Zstd 压缩、Gmail 标签与跨邮箱去重、线程归并及双引擎全文搜索（≥3 字 FTS5 + 1–2 字范围扫描 + 远端穿透）。 |
| [`docs/milestones/M3.md`](<docs/milestones/M3.md>) | 里程碑 3 任务卡（10 个小任务）：本地乐观更新与离线队列、不支持 MOVE 扩展的三级回落、SSE 多端实时同步、SMTP 多身份发信与「已发送」副本按服务商去重。 |
| [`docs/milestones/M4.md`](<docs/milestones/M4.md>) | 里程碑 4 任务卡（10 个小任务）：AI Agent 三档权限令牌、`<untrusted_email_content>` 防提示词注入清洗、AI 发信人工确认队列（一键批准）与「免确认 + 每日上限」模式、原生 MCP Server。 |
| [`docs/milestones/M5.md`](<docs/milestones/M5.md>) | 里程碑 5 任务卡（8 个小任务）：独立「备份密码」（Argon2id 派生）重新加密的配置备份导出与导入恢复、中英双语词典、手机端 PWA 桌面化与 1核 1G 内存红线压测。 |
| [`docs/milestones/M6.md`](<docs/milestones/M6.md>) | 里程碑 6 任务卡（8 个小任务）：Gmail 与微软 Outlook 的 OAuth2 弹窗授权与 `XOAUTH2` 自动续期，以及基于 `packages/shared` 的 Expo (React Native) 原生手机 App。 |
| [`MANIFEST.md`](<MANIFEST.md>) | 本文件，列出 `out/` 下全部定稿工程文档及其一句话说明。 |
