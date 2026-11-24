# 待主人拍板的问题清单 (`docs/QUESTIONS.md`)

> 编程 Agent 在执行 `docs/milestones/M1.md`–`M6.md` 过程中，若遇到 `docs/BLUEPRINT.md` 与 `docs/DECISIONS.md` 未明确规定的行为，必须停下并按 `AGENTS.md` 第 7 节格式追加到本文件，严禁自行猜测发挥。

### Q-M9-T01a 许可检查

- **关联任务**：M9-T01a（`mobile/` Expo Android 工程初始化）
- **问题描述**：加入 `mobile/`（Expo SDK 58）后 `bash scripts/check-licenses.sh` 退出码 1，且失败点都不在本卡可改动的文件清单内。实测输出：

  ```text
  $ bash scripts/check-licenses.sh ; echo exit=$?
  FAIL npm: pnpm licenses list 运行失败
  FAIL lines backend/internal/db/repository/maintenance_repo_test.go: 391 行，超过上限 350 行
  lines: FAILED
  licenses: FAILED
  exit=1
  ```

  **① 脚本自身跑不起来（与 `mobile/` 无关，`main` 上同样失败）**

  `scripts/check-licenses.sh:71` 在仓库根执行 `pnpm -r licenses list --json`，而仓库根没有 `package.json`，pnpm 10.34.9 直接报错：

  ```json
  {
    "error": {
      "code": "ERR_PNPM_NO_IMPORTER_MANIFEST_FOUND",
      "message": "No package.json (or package.yaml, or package.json5) was found in \"/data/workspace/m9-wt\"."
    }
  }
  ```

  把整个 `mobile/` 移走后重跑，报错一字不差 → 与本卡无关，是根目录缺 `package.json` + pnpm 版本行为变化导致的既有问题。

  另外 pnpm 10.34.9 的 `pnpm licenses list` 已**不按 `--filter` / `-r` 区分项目**：在 `web/` 与 `mobile/` 目录下各跑一次，返回的都是同一批 820 个包（整个虚拟 store）。因此脚本第 82–83 行 `pnpm --filter "./mobile"` 与 `pnpm -r --filter "!./mobile"` 得到的「树内 / 树外」集合恒等，D-21 的按目录豁免会被一律判成「只在 mobile/ 豁免，但也出现在另一目录依赖树」。

  **② 行数检查（与 `mobile/` 无关，`main` 上已红）**

  `backend/internal/db/repository/maintenance_repo_test.go` 现为 391 行 > 350 行；`git log` 显示是 M7-R04（`d48a5d8`）加的 32 行，此前 359 行也已超限。该文件不在本卡可改文件清单内。

  **③ `mobile/` 依赖树里会触发许可规则的包**（脚本修好后仍会失败）

  | 包 | 协议 | 引入路径 | 现状 |
  | :--- | :--- | :--- | :--- |
  | `mdn-data@2.0.14` | **CC0-1.0** | `react-native-svg@15.16.0` → `css-tree@1.1.3` → `mdn-data` | **新协议**，D-02 / D-19 / D-21 均未覆盖 |
  | `lightningcss@1.33.0`、`lightningcss-linux-x64-gnu@1.33.0`、`lightningcss-linux-x64-musl@1.33.0` | MPL-2.0 | mobile：`expo@58.0.25` → `@expo/metro-config`；web：`vite@7.3.7` | 两棵树都有，D-21 只按目录放行 `mobile/` |
  | `lru-cache@11.5.3` | BlueOak-1.0.0 | mobile 与 web 两棵树都有 | 同上 |
  | `minimatch@10.2.6` | BlueOak-1.0.0 | mobile 与 web 两棵树都有 | 同上 |
  | `argparse@2.0.1` | Python-2.0 | `expo` → `@expo/cli` → `@expo/xcpretty` → `js-yaml` → `argparse` | D-19 的 dev-only 例外包，因 `expo` 是生产依赖而进了 `--prod` 集合 |
  | `caniuse-lite@1.0.30001823` | CC-BY-4.0 | `expo` → `babel-preset-expo` → `@babel/core` → `browserslist` → `caniuse-lite` | 同上 |

  其中 `lightningcss` / `lru-cache` / `minimatch` / `argparse` / `caniuse-lite` 在 `mobile/` 出现之前就已经在 `web/`、`packages/shared` 的依赖树里（`pnpm why` 可复现），所以 `main` 上这套检查同样是红的；只有 `mdn-data`（CC0-1.0）是本卡新引入的。

- **可选方案**：
  - 方案 A：把 D-21 的按目录例外补成「跨目录共用」——`lightningcss`（MPL-2.0）、`lru-cache` / `minimatch`（BlueOak-1.0.0）在 `web/` 与 `mobile/` 两侧都放行；并为 `mdn-data` 的 CC0-1.0 单独加一条例外（CC0 是公共领域等效协议，只用不改）。优点：本卡可继续施工；缺点：白名单再放宽一次，CC0-1.0 需要主人明确批准。
  - 方案 B：把 `mdn-data` 从依赖树里去掉。不可行：它来自 Expo SDK 58 官方配套的 `react-native-svg@15.16.0`，换版本会脱离 SDK 配套。
  - 方案 C：先修脚本本身——给仓库根补一个 `private: true` 的 `package.json`，并把 `pnpm licenses list` 的调用改成在子项目目录里跑（或改用 `pnpm list --depth Infinity` 自行遍历依赖树）。优点：检查恢复可用；缺点：要动 `scripts/check-licenses.sh` 与根配置，超出本卡范围，需另开一张卡。
  - 方案 D：把 `mobile/` 依赖降到不引入这些包的组合。不可行：Expo SDK 58 的 metro / babel 链固定带 `lightningcss` 与 `browserslist`。
  - 方案 E（顺带）：行数超限的 `maintenance_repo_test.go` 另开一张卡拆分，或在对应里程碑卡里写「350 行豁免：`backend/internal/db/repository/maintenance_repo_test.go`（原因）」。
- **建议默认值**：方案 A（跨目录共用 + `mdn-data` CC0-1.0 单独放行）+ 另开一张卡做方案 C 的脚本修复 + 方案 E 处理行数超限。CC0-1.0 与跨目录放宽请主人明确拍板后写入 `docs/DECISIONS.md`，按主人 2026-11-16 定的默认「许可误报跑出来再记录待问」：本项先记录待问，不改脚本与例外表；安卓施工在 android-m9 分支（draft，不合并）继续，监工门禁只放过上表这些已记录项，出现新失败仍会停下。

- **状态**：已决（2026-11-16 16:50 CST，主人批准）
- **决定**（只放行以下各项，其他新许可仍拦）：
  - `mdn-data` 的 CC0-1.0：放行，**仅限 `mobile/` 依赖树**（来自 `react-native-svg` → `css-tree`）。
  - `lightningcss`（含 `lightningcss-linux-x64-gnu` / `-musl` 平台包，MPL-2.0）、`lru-cache`、`minimatch`（BlueOak-1.0.0）：同时出现在 `web/` 与 `mobile/` 依赖树可放行。
  - `argparse`（Python-2.0）、`caniuse-lite`（CC-BY-4.0）：因 `expo` 是生产依赖而进入 `--prod` 依赖集，可放行。
- **未决部分**：①脚本本身（根目录无 `package.json`、pnpm 不按目录区分）与 ②`maintenance_repo_test.go` 391 行超限仍按方案 C / E 另行处理；在那之前安卓线监工门禁（施工机本地脚本，不入仓库）按上述清单精确匹配包名+协议+失败类型放行，其余失败照常拦下。本次未改 `scripts/check-licenses.sh` 与例外表；正式写入 `docs/DECISIONS.md` / 例外表留给脚本修复卡。

### Q-M9-FX6 许可检查

- **关联任务**：M9-FX6
- **问题描述**：按要求运行 `bash ~/m9/lint.sh` 后，除 Q-M9-T01a 已记录的许可与后端行数失败外，本卡新增两个 350 行上限失败，必须停止施工。完整输出：

  ```text
  FAIL npm argparse@2.0.1: 协议 Python-2.0，dev-only 豁免包进入生产依赖（D-19）；引入路径提示：pnpm -r why argparse（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/argparse@2.0.1/node_modules/argparse）
  FAIL npm caniuse-lite@1.0.30001823: 协议 CC-BY-4.0，dev-only 豁免包进入生产依赖（D-19）；引入路径提示：pnpm -r why caniuse-lite（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/caniuse-lite@1.0.30001823/node_modules/caniuse-lite）
  FAIL npm lru-cache@11.5.3: 协议 BlueOak-1.0.0，只在 mobile/（D-21） 依赖树里豁免，但它也出现在其他目录的依赖树；引入路径提示：pnpm -r why lru-cache（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/lru-cache@11.5.3/node_modules/lru-cache）
  FAIL npm minimatch@10.2.6: 协议 BlueOak-1.0.0，只在 mobile/（D-21） 依赖树里豁免，但它也出现在其他目录的依赖树；引入路径提示：pnpm -r why minimatch（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/minimatch@10.2.6/node_modules/minimatch）
  FAIL npm lightningcss@1.33.0: 协议 MPL-2.0，只在 mobile/（D-21） 依赖树里豁免，但它也出现在其他目录的依赖树；引入路径提示：pnpm -r why lightningcss（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/lightningcss@1.33.0/node_modules/lightningcss）
  FAIL npm lightningcss-linux-x64-gnu@1.33.0: 协议 MPL-2.0，只在 mobile/（D-21） 依赖树里豁免，但它也出现在其他目录的依赖树；引入路径提示：pnpm -r why lightningcss-linux-x64-gnu（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/lightningcss-linux-x64-gnu@1.33.0/node_modules/lightningcss-linux-x64-gnu）
  FAIL npm lightningcss-linux-x64-musl@1.33.0: 协议 MPL-2.0，只在 mobile/（D-21） 依赖树里豁免，但它也出现在其他目录的依赖树；引入路径提示：pnpm -r why lightningcss-linux-x64-musl（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/lightningcss-linux-x64-musl@1.33.0/node_modules/lightningcss-linux-x64-musl）
  FAIL npm mdn-data@2.0.14: 协议 CC0-1.0，不在白名单且无豁免；引入路径提示：pnpm -r why mdn-data（安装位置 /data/workspace/m9-wt/node_modules/.pnpm/mdn-data@2.0.14/node_modules/mdn-data）
  FAIL lines backend/internal/db/repository/maintenance_repo_test.go: 391 行，超过上限 350 行
  FAIL lines mobile/src/__tests__/e2eConsoleFlow.test.tsx: 352 行，超过上限 350 行
  FAIL lines mobile/src/screens/SettingsScreen.test.tsx: 352 行，超过上限 350 行
  lines: FAILED
  licenses: FAILED
  LICGATE-NEW-FAIL（新的许可/行数失败，未批准也未记录待问）:
  FAIL lines mobile/src/__tests__/e2eConsoleFlow.test.tsx: 352 行，超过上限 350 行
  FAIL lines mobile/src/screens/SettingsScreen.test.tsx: 352 行，超过上限 350 行
  ```

  输出中的包名与协议清单：`argparse@2.0.1` Python-2.0；`caniuse-lite@1.0.30001823` CC-BY-4.0；`lru-cache@11.5.3` BlueOak-1.0.0；`minimatch@10.2.6` BlueOak-1.0.0；`lightningcss@1.33.0` MPL-2.0；`lightningcss-linux-x64-gnu@1.33.0` MPL-2.0；`lightningcss-linux-x64-musl@1.33.0` MPL-2.0；`mdn-data@2.0.14` CC0-1.0。上述许可问题已在 Q-M9-T01a 有记录；两项新增测试行数失败是本卡新问题。
- **可选方案**：拆分/压缩本卡测试文件至 350 行以内后重新验收；不改变许可脚本或许可例外。
- **建议默认值**：先让两项测试文件满足行数限制，再由监工安排继续验收。
- **处理结果**：已拆分目录测试至 `mobile/src/screens/settings/SettingsScreen.test.tsx`，两项超限消失；FX6 mobile typecheck/test、`bash ~/m9/lint.sh`（含 licgate）与 `make test` 均通过。许可门禁只剩 Q-M9-T01a 已记录/批准项。

### [Q-M9-M36] 关联任务：M9-M36（写信附件入口）
- **问题描述**：设计要求写信页展示附件 IconButton，但当前安卓写信流程没有选择、上传或移除附件的动作；AttachmentList 只负责读信下载。新增上传流程违反本卡业务零改动要求。
- **可选方案**：A：本卡只迁移已有控件，不展示写信附件按钮；B：另立功能卡先实现写信附件，再为实际动作接入图标按钮。
- **建议默认值**：本卡按 A 验收，避免展示无法操作的入口；若需要附件发信，再单独排 B。
- 监工 2026-11-24 拍板：按方案 A

### [Q-M9-M36-02] 关联任务：M9-M36（正式代码文件上限）

- 监工 2026-11-24 拍板：按方案 A（仅本卡豁免「每卡最多修改 5 个正式代码文件」上限，文件数量不限；其余铁律不变）。已写入 M36.note.md 第 10 条，直接开工，勿再等待确认。
- **问题描述**：卡单通用说明每卡最多改 5 个正式代码文件。本卡要求一次迁完九组页面，仅各组现有入口就分布在 10 个正式代码文件（登录与账号为两个），尚未计入写信头部及设置子页。不能靠修改全局基元或合并模块来满足页级要求而不波及卡外。
- **可选方案**：
  - 方案 A：仅为 M36 豁免 5 文件上限，允许修改九组页面及其直接展示组件；可一次完成，保留原模块边界。
  - 方案 B：保留 5 文件上限，拆分任务卡并明确每卡允许修改的文件；能保留小卡上限，但不能在 M36 一次迁完。
- **建议默认值**：方案 A；业务零改动、零依赖、不改后端及 500 行硬门禁保持不变。
