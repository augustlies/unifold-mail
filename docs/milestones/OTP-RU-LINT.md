# OTP-RU：俄语文本验证码与验收检查修复

范围：修复邮件文本中俄语验证码关键词未识别的问题，并修复阻塞本次交付的许可扫描入口与测试文件行数检查。图片验证码按 D-28 暂不识别。

## 实施要求

- 复用 `otpcode` 规则提取器，添加常见俄语验证码表达；覆盖大小写及无验证码的普通登录提醒。
- 不增加 OCR、视觉模型、第三方依赖或远程邮件数据处理路径。
- 许可检查从有 `package.json` 的工作区包启动，仍递归检查全部工作区；按目录例外和生产依赖限制保持不变，未知协议和命令失败仍拒绝。
- 用脚本回归测试验证无根清单的工作区、未知/禁用许可、双许可、目录例外越界、开发期例外进入生产、命令失败与无效 JSON。
- 按职责拆分数据库维护摘要测试与 IMAP 同步夹具，完整保留原有测试函数及断言，不增加行数豁免。
- 将旧任务文档和 instant-open 规格中的真实账号标识替换为示例地址，使既有个人信息扫描通过；不降低扫描规则。
- 不修改数据库结构、发信审批、凭据处理、前端外观或 GitHub Actions。

## 验收命令

```sh
bash scripts/check-licenses.test.sh
cd backend && go test -race -count=1 ./internal/otpcode/ ./internal/db/repository/ ./internal/imapengine/
cd .. && make test
make lint
make build
git diff --check
```

## 验收结果（2026-11-27，Titan）

- 使用 Go 1.27.1 与 pnpm 10.15.1，本地执行全部验收，未调用 GitHub CI。
- 9 项许可门禁回归测试通过；未知/禁用许可、目录例外越界、开发期豁免进入生产及扫描失败仍被拒绝。
- `otpcode`、数据库 repository、IMAP 引擎 3 包以 `-race -count=1` 通过。
- `make test` 通过：后端全量测试及竞态检测、共享包 133 个测试、Web 1085 个测试全部通过。
- `make lint` 通过：真实依赖许可扫描、350 行检查、`go vet`、两包类型检查与个人信息扫描均通过。
- `make build` 与 `git diff --check` 通过。
- 原测试块与拆分后的对应内容逐字比对一致，数据库维护 9 个与 IMAP 同步 5 个测试函数完整保留；4 个相关测试文件分别为 242、155、248、116 行。
- 未改依赖、锁文件、GitHub Actions、数据库迁移或发信路径。
