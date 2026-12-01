# 待主人拍板的问题清单 (`docs/QUESTIONS.md`)

> 编程 Agent 在执行 `docs/milestones/M1.md`–`M6.md` 过程中，若遇到 `docs/BLUEPRINT.md` 与 `docs/DECISIONS.md` 未明确规定的行为，必须停下并按 `AGENTS.md` 第 7 节格式追加到本文件，严禁自行猜测发挥。

### [Q-01] 关联任务：GL-01
- **问题描述**：任务卡要求在根 `DESIGN.md` 末尾追加「16. 液态玻璃皮肤（GL-01）」，但 `DESIGN.md` 已有「16. 历史存档」与「17. 禁用清单」，用 16 会出现重号；任务卡同时规定已有内容不许改，不能把旧节往后挪。本卡已先按方案 A 追加为「18. 液态玻璃皮肤（GL-01，可切换）」。
- **可选方案**：
  - 方案 A：保留为第 18 节，放在禁用清单之后（优点：不动已有内容，编号不冲突；缺点：皮肤说明与第 15 节 Kiroween 不相邻，且第 18 节放开了第 17 节的部分禁用项，读者要往回对照）。
  - 方案 B：把液态玻璃插为新第 16 节，历史存档与禁用清单顺延为 17、18（优点：三套皮肤说明挨着；缺点：要改已有节号，其他文档里对「第 16/17 节」的引用要一起改，违反本卡「只追加」的限制）。
- **建议默认值**：方案 A，维持现状为第 18 节。

### [Q-02] 关联任务：GL-01
- **问题描述**：两处皮肤专属外观被现有守卫挡住，本卡没有自行改旧断言：
  1. Apple 规范的主按钮是胶囊形（`rounded.pill`），要在 glass.css 里改按钮圆角只能靠 `ui/button` 的 `[data-slot="button"]` 钩子，但 `web/src/components/kiroween/KiroweenSkinIsolation.test.tsx` 断言 kiroween.css 以外的样式表不许出现 `[data-shell|dot|slot|badge]` 选择器，所以主按钮仍是 8px 圆角。
  2. 同一条守卫也挡住了 `[data-shell="app"]`，App 根的 isolation（让 `fixed -z-10` 的环境色场画在根底色之上）改用 `:root[data-theme="glass"] :has(> .gl-backdrop)`。不支持 `:has()` 的浏览器（如 Firefox 121 以前、Safari 15.3 以前）看不到背景色场，玻璃直接压在实色画布上；文字对比度不受影响。
- **可选方案**：
  - 方案 A：维持现状（优点：不碰 Kiroween 守卫，零回归风险；缺点：按钮不是胶囊，老浏览器无色场）。
  - 方案 B：放宽守卫，允许 glass.css 也使用这些中性钩子，再在 glass.css 里加 `[data-slot="button"]` 胶囊圆角与 `[data-shell="app"]` isolation（优点：更贴近 Apple 规范，不依赖 `:has()`；缺点：要改 `KiroweenSkinIsolation.test.tsx` 的断言，需主人批准，且以后两套皮肤共用钩子需要互相避让）。
  - 方案 C：新增 glass 专用钩子（如 `data-gl-shape="pill"` 挂到按钮、`data-gl-root` 挂到 App 根）（优点：不改旧断言；缺点：要改共享组件 `ui/button` 和 `App.tsx`，给 shadcn 原语加皮肤专属属性）。
- **建议默认值**：方案 A；若主人想要胶囊按钮，倾向方案 B（只把 `slot`、`shell` 放行给 glass.css）。
