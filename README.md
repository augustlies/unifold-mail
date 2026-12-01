# 归一 (Unifold)

**All your inboxes, unified & AI-ready — on a 1 vCPU / 1 GB server.**  
**把十几个邮箱安全「归一」，自带 AI Agent 与 MCP 接口的轻量自托管邮件中心。**

[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](https://www.gnu.org/licenses/agpl-3.0)

---

## 简介 | Overview

**「归一」(Unifold)** 是一款从零构建、专为 **1 vCPU / 1GB RAM** 微型服务器（如 GCP `e2-micro`）设计的自托管多邮箱聚合器与 AI Agent 安全网关。一条 Docker 命令即可启动，天然适配 Cloudflare Tunnel。

**Unifold** is a clean-room, self-hosted multi-inbox email aggregator and secure AI Agent gateway engineered to run smoothly inside a single Docker container on a **1 vCPU / 1 GB RAM** instance (such as GCP `e2-micro`).

### 核心特性 | Key Features

* **极致轻量 (Ultra-Lightweight)**：Go + SQLite (WAL) + React 单二进制打包，无 Redis/Elasticsearch 等笨重依赖；采用头体分离、Zstd 正文压缩与每邮箱最多 2 条 IMAP 连接（1 IDLE + 1 Worker）设计。  
  *Single Go binary with embedded SQLite (WAL) & React SPA. Header-body separation, Zstd compression, and a strict 2-connection-per-account model keep RAM usage well under 1GB.*
* **本土与国际邮箱全兼容 (Universal Compatibility)**：内置网易（163/126/yeah）`IMAP ID` 破壁握手、GBK/GB18030/Big5 中文编码零乱码解析、Gmail 重复标签智能去重，以及「内置字典 + Thunderbird ISPDB + DNS MX 记录」三级自动配置（自动识别高校 `.edu.cn` 与企业邮箱）。  
  *Built-in NetEase `IMAP ID` handshake, GBK/GB18030/Big5 decoding, Gmail label deduplication, and 3-tier autodiscovery (built-in presets + Thunderbird ISPDB + DNS MX inference for `.edu.cn` & corporate mail).*
* **双引擎中英文秒搜 (Hybrid Full-Text Search)**：≥3 字走 FTS5 `trigram` 索引毫秒级检索；1–2 字中文短词（如「发票」「合同」）自动切换限定范围高速扫描，并支持穿透至远端 IMAP SEARCH。  
  *Combines SQLite FTS5 trigram indexing (≥3 chars) with scoped fast scanning for 1–2 character CJK queries and optional remote IMAP SEARCH passthrough.*
* **金融级安全基座 (Defense-in-Depth Security)**：管理员 Argon2id 密码 + TOTP 两步验证；邮箱凭据采用 **DEK+KEK 信封加密**（主密钥独立于数据卷存放，支持 `rotate-master-key` 无感轮换）；跨机器配置备份采用独立「备份密码」重新加密。  
  *Argon2id + TOTP 2FA, DEK+KEK envelope encryption with external Master Key and zero-downtime key rotation, plus Argon2id re-encrypted configuration backups.*
* **AI Agent 专属接口与确认锁 (MCP & AI Safety Lock)**：原生提供 REST API 与 MCP Server (`/mcp`)，支持三档权限令牌（`read` / `organize` / `send`）、`<untrusted_email_content>` 防提示词注入清洗，以及 **AI 发信人工待确认队列（网页/App 一键批准）** 或令牌级「免确认 + 每日上限」。  
  *Native MCP Server & HTTP API with 3-tier scoped tokens, prompt-injection sanitization (`<untrusted_email_content>`), human-in-the-loop send approval queue, and optional per-token daily auto-send quotas.*

---

## 快速开始 | Quick Start

照着下面三步做（与 `docker-compose.yml` 头部注释一致）：先建 `.env` 设好管理员密码，再生成主密钥，最后启动。  
Follow the three steps below (they match the header comment of `docker-compose.yml`): create `.env` with an admin password, generate the Master Key, then start.

```bash
# 1. 复制环境变量模板，编辑 .env 把 UNIFOLD_ADMIN_PASSWORD 改成自己的强密码（至少 12 位，
#    必须改掉占位串 change-me-to-a-long-password；首次启动建好管理员后可从 .env 删掉）
# 1. Copy the env template and edit .env: set UNIFOLD_ADMIN_PASSWORD to your own strong password
#    (at least 12 chars; you MUST replace the placeholder change-me-to-a-long-password;
#    it can be removed from .env after the first start has created the admin)
cp .env.example .env

# 2. 生成独立主密钥，把输出写进 .env 的 UNIFOLD_MASTER_KEY=
#    （或改用 export UNIFOLD_MASTER_KEY=$(openssl rand -hex 32)，二选一；
#    切勿与 ./data 混放，请妥善异地备份！）
# 2. Generate a standalone Master Key and put the output into UNIFOLD_MASTER_KEY= in .env
#    (or use export UNIFOLD_MASTER_KEY=$(openssl rand -hex 32) instead, pick one;
#    back it up separately from ./data!)
openssl rand -hex 32

# 3. 构建并启动单容器服务 | Build and start the single-container service
docker compose up --build -d
```

不设管理员密码时，首次启动会直接报错退出、容器反复重启；用 `docker compose logs unifold` 看到提示后，补上 `.env` 再启动。  
Without an admin password the first start exits with an error and the container keeps restarting; check `docker compose logs unifold`, fill in `.env`, then start again.

详细架构、数据库 DDL、API 规范与开发里程碑请参阅 [`docs/BLUEPRINT.md`](<docs/BLUEPRINT.md>) 与 [`AGENTS.md`](<AGENTS.md>)。  
See [`docs/BLUEPRINT.md`](<docs/BLUEPRINT.md>) and [`AGENTS.md`](<AGENTS.md>) for the full technical blueprint and milestone guides.

### 环境变量 | Environment Variables

| 变量名 / Variable | 默认值 / Default | 说明 / Description |
| :--- | :--- | :--- |
| `UNIFOLD_AI_CATALOG_URL` | `https://models.dev/api.json` | AI 服务商目录自动更新地址。设为 `off` 可关闭自动更新（离线或内网部署将使用内置快照）；自定义地址仅支持 `https://`。<br>AI provider catalog auto-refresh URL. Set to `off` to disable (offline/intranet deployments use the built-in snapshot); custom URLs must use `https://`. |
| `UNIFOLD_BODY_CACHE_MAX_MB` | `1024` | 邮件正文压缩缓存（`message_bodies`）后台预拉取的磁盘上限（MiB）。设为 `0` 可关闭后台预拉取（点开邮件时仍会按需拉取并缓存）。<br>Disk budget (MiB) for background message body caching (`message_bodies`). Set to `0` to disable background caching (on-demand opens still store bodies). |
| `VITE_DEFAULT_SKIN`（构建参数 / build arg） | 空 / empty | 网页默认皮肤：留空为白瓷，`kiroween` 为万圣节 Kiroween 皮肤，`glass` 为液态玻璃 Liquid Glass 皮肤（都有浅色与深色两套）。只在用户没选过皮肤时生效，设置里的选择永远优先。是构建期参数：`docker compose up --build -d` 会从 `.env` 读取并作为 build arg 传入，或 `docker build --build-arg VITE_DEFAULT_SKIN=kiroween .`；本地 `VITE_DEFAULT_SKIN=kiroween pnpm --filter @unifold/web build`。<br>Default web skin: empty = Porcelain, `kiroween` = the Kiroween Halloween skin, `glass` = the Liquid Glass skin (both light and dark). Used only when the user has not picked a skin; a stored choice always wins. Build-time: compose forwards it from `.env` as a build arg, or pass `--build-arg VITE_DEFAULT_SKIN=kiroween`. |

---

## 开源协议与贡献 | License & Contributing

本项目采用 **GNU Affero General Public License v3.0 (AGPL-3.0)** 协议开源（第三方依赖 100% 采用 MIT/Apache-2.0/BSD/ISC 宽松协议）。个人与企业自建部署完全免费；若修改源码并通过网络提供服务，必须按 AGPL-3.0 公开完整源码。项目作者保留商业双授权（Dual-Licensing）权利。外部贡献代码提交 PR 时必须附带 **DCO 签名**（`git commit -s`）。

完整协议文本见仓库根目录 `LICENSE`；作者保留的商业双授权需另行书面约定。

Licensed under the **AGPL-3.0** license (with Dual-Licensing reserved by the author). All external contributions must include a **DCO sign-off** (`git commit -s`). The full license text is in [`LICENSE`](<LICENSE>) at the repository root; any commercial dual-licensing must be agreed separately in writing.
