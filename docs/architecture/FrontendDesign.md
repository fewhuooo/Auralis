# Auralis 前端视觉、交互与路由设计

更新时间：2026-12-22

文档状态：现行

权威范围：三端视觉令牌、字体与图标、路由地图、交互/IME/Escape 栈、异步防闪烁与复习 Zen UI

事实来源：`Auralis-PC/src/{styles,router,components}` 与 `Auralis-Mobile/src/{styles,router}`

## 视觉令牌体系

### PC 基础语义令牌（`Auralis-PC/src/styles/index.css`）
| 角色 | 浅色模式（`:root`） | 深色模式（`html.dark`） |
| --- | --- | --- |
| 页面底层 `--color-bg-page` | `#EEEEEE` | `#191816` |
| 主背景 `--color-bg-primary` | `#F7F2EB`（Zen Ivory） | `#1f1e1c` |
| 二级/三级/卡片表面 | `#FAF7F2`（elevated / card） | `#292825` / `#33312e` / `#252422` / `#3d3b38` |
| 主文字 `--text-primary` | `#1C1C1A`（Graphite） | `#e6dfd8`（Light Oatmeal） |
| 次文字 / 弱文字 | `#2C2C28` / `#7A7A75` | `#b0aca5` / `#8a867e` |
| 品牌强调 `--color-zen-sage` | `#8B9A6E`（悬停 `#76855B`） | `#8B9A6E`（渐变 `#9EAD80 → #8B9A6E`） |
| 状态色（成功 / 警告 / 危险 / 信息） | `#8B9A6E` / `#d9c5b2` / `#d4a3a3` / `#b3c0cf` | 同语义色系（按对比度适配） |
| 分割线 / 边框 | `#DDD5C7` / `rgba(0,0,0,0.06/0.10/0.18)` | 对应暗色弱透明度边框 |

> **视觉使用红线**：按语义角色（而非近似色值）选用主题变量；禁止在组件中硬编码字体族名称；禁止引入外部 Google Fonts CDN；禁止滥用高饱和渐变与厚重阴影。

### Editorial 扁平画布（Dashboard / Review / SubjectHall 局部令牌）
- 画布底色：`#F7F6F3`（深色 `#181816`）；卡片：`#FFFFFF`（深色 `#22211F`）；弱表面：`#F4F3EF`；纸感底：`#FAF9F6`（深色 `#272623`）；细边框：`#ECEAE4`。
- 橄榄绿实心主色：`#6B7B5C`（悬停 `#5B6B4D`，深色 `#5E6E4F`）；文字梯度：`#2C2E2B` / `#5C5B56` / `#8A8882`（深色 `#ECEAE4` / `#C4C1B8` / `#8E8B83`）。
- 复习状态与莫兰迪四档评分色（浅色 / 深色）：`忘记` `#C85550` / `#E07A74`、`模糊` `#B88042` / `#D7AE7E`、`熟悉` `#6B7B5C` / `#8B9A6E`、`极熟` `#467C6E` / `#6DB3A1`；待复习强调 `--due-accent` `#A97B48` / `#D7AE7E`。

### 间距、圆角、阴影、Z-Index 与布局常量（`index.css`）
- **4px 间距阶梯**：`--spacing-1`（4px）、`-2`（8px）、`-3`（12px）、`-4`（16px）、`-5`（20px）、`-6`（24px）、`-8`（32px）、`-10`（40px）、`-12`（48px）。
- **圆角**：`sm` `6px`、`md` `10px`、`lg` `16px`、`xl` `20px`、`full` `9999px`。
- **轻投影（Zen Minimalist）**：`--shadow-sm` `0 1px 2px rgba(0,0,0,0.03)`、`--shadow-md`、`--shadow-lg`、`--shadow-xl`（深色模式同步提高透明度）。
- **Z-Index 阶梯**：`base: 0`、`dropdown: 1000`、`sticky: 1020`、`fixed: 1030`、`modal-backdrop: 1040`、`modal: 1050`、`popover: 1060`、`tooltip: 1070`（动态模态栈自 `1100` 起按 `+10` 递增）。
- **导航与动效常量**：`--sidebar-width: 68px`、`--sidebar-expanded-width: 216px`、`--header-height: 64px`；过渡 `--transition-fast: 0.15s`、`--transition-normal: 0.25s`、`--transition-smooth: 0.4s cubic-bezier(0.16, 1, 0.3, 1)`。

### 紧凑模式、主题过渡与滚动条
- `html.compact-layout` 收紧间距与内边距（`--layout-gap-reduction: 4px`、`--card-padding-reduction: 4px`、`--panel-padding-reduction: 8px`）。
- 主题切换通过 `html.theme-in-transition`（`0.48s cubic-bezier(0.16, 1, 0.3, 1)`）、`.theme-ambient-curtain` 与 View Transitions 平滑过渡；启动前由 `startupTheme.ts` 预同步持久化主题防闪白。
- 全局默认隐藏滚动条（`scrollbar-width: none`），仅 `.file-preview` 与 `.file-viewer-renderer` 保留 `6px` 细滚动条。

### Mobile / Tablet 令牌（`Auralis-Mobile/src/styles/index.css`）
与 PC 浅色共用燕麦三层体系（`#EEEEEE → #F7F2EB → #FAF7F2/#FCFBF9`、Sage `#8B9A6E`、Graphite `#1C1C1A`），目前仅支持浅色主题。平板端通过 `:root[data-app-target='tablet']` 收紧基础字号与圆角（`--text-base: 13px`、`--radius-card: 14px`、`--tablet-sidebar-width: clamp(50px, 4.2vw, 58px)`），并锁定 `initial-scale=1.0` 避免 Chromium WebView 分数缩放发糊。

## 字体与图标

- **自托管可变字体**（在 `Auralis-PC/src/main.ts` 本地导入，禁用外部字体 CDN）：`@fontsource-variable/dm-sans`、`@fontsource-variable/inter`、`@fontsource-variable/fira-code`。
  - `--font-family-base`：`'DM Sans Variable', 'DM Sans', 'Inter Variable', 'Inter', -apple-system, ...`
  - `--font-family-mono`：`'Fira Code Variable', 'Fira Code', ui-monospace, ...`
- **PC 语义字阶**（根 `16px` + `--ui-font-size-adjustment` 支持 12/14/16px 档位）：`caption` 12px、`body-sm` 13px、`label` 14px、`body` 16px、`body-lg` 18px、`title-sm` 20px、`title` 24px、`title-lg` 30px、`display-sm` 48px、`display` 72px。
- **图标规范**：PC 统一使用 `@tabler/icons-vue`（`stroke-width` 1.5–2）；学科语义图标限定在 `src/utils/subjectIcon.ts` 的 16 个图标内（默认 `book`）。

## 三端路由地图

### PC（`Auralis-PC/src/router/index.ts`，`createWebHistory`）
| 路径 | 视图 | 说明 |
| --- | --- | --- |
| `/login` | `Login` | 公开路由（登录/注册/重置密码） |
| `/` | `Dashboard` | 双栏启动台与快速入口 |
| `/subjects` | `SubjectHall` | 学科大厅主从视图 |
| `/subject/:id` | `SubjectWorkspace` | 学科三栏工作区（文件/笔记/知识块/复习/统计/AI） |
| `/asset` | `Asset` | 文件与笔记资源管理器及解析队列抽屉 |
| `/timeline` | `Timeline` | 日/周/月排期与未排期任务池 |
| `/pomodoro` | `Pomodoro` | 专注计时器与今日记录 |
| `/profile` | `Profile` | 个人资料、安全、同步、BYOK AI 设置与用量 |
| `/:pathMatch(.*)*` | 重定向 `/` | 通配兜底 |

### Phone（`Auralis-Mobile/src/router/phone.ts`，Hash 路由，7 页）
`/pages/mobile/{home,learn,review,pomodoro,profile,ai-search,login}/index`（`/` → `home`，通配 → `/`）。

### Tablet（`Auralis-Mobile/src/router/tablet.ts`，Hash 路由，8 页）
`/pages/tablet/{dashboard,subject-hall,workspace,handwriting,pomodoro,profile,ai-search,login}/index`（`/` → `dashboard`，通配 → `/`；`handwriting` 入口受 `VITE_TABLET_HANDWRITING_NOTES_ENABLED` 开关控制，默认关闭）。

## 通用交互、可访问性与浮层栈

- **LIFO 模态框栈（`modalManager.ts`）**：`BASE_MODAL_Z_INDEX = 1100`、`MODAL_Z_STEP = 10`；锁定背景滚动，仅顶层模态响应 `Escape`，启用 `Tab`/`Shift+Tab` 焦点陷阱；全局键盘监听自动忽略 `isComposing`、`keyCode === 229` 及外部可见浮层。
- **非模态 `Escape` 与右键菜单**：所有非模态 `Escape` 处理器统一校验 `isComposing || keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()`；右键上下文菜单统一使用 `--z-index-dropdown: 1000`。
- **全局浮层与 Tooltip**：Element Plus 的 `el-overlay`/`el-message`/`el-notification`/`el-message-box` 样式在 `main.ts` 显式挂载并按 Zen 燕麦/炭灰重塑；`Teleport` 弹层使用全局语义变量（`--text-primary`/`--text-muted`），避免依赖页面局部 CSS 变量。`useZenTooltip` 替代原生暗色 tooltip 并做视口边界裁剪。
- **移动端触控反馈**：`PlatformFeedbackHost.vue` 配合 `touchFeedback.ts`（110ms 按压动画，滑动 `> 10px` 取消）。
- **异步防闪烁与草稿保护**：冷启动经 `StartupSplashScreen.vue` 守候 SQLite 与路由就绪；数据刷新期保留上一次有效视图，提交锁定防重复点击，失败时保留用户草稿并复位加载态。
- **Chat 渐进呈现**：`ChatProcessArea.vue` 无边框纵向步骤行交错展示脱敏思考（`#8C887F`，13px）与中文工具状态；`smoothStreamBuffer.ts` 平滑吐字；`ChatContentRenderer.vue` 使用 `marked` + `katex` + `dompurify` 安全渲染；`chatSmartScroll.ts` 按 50px 阈值智能跟随滚动。

## FSRS-6 复习 Zen UI

- **概览页（`ReviewDashboard.vue`）**：无外框顶眉（学科名 + `已结课`/倒计时/`长期记忆` 标签 + 柔和 `标记结课`/`恢复学习` 切换；大号 `tabular-nums` 待复习数字与 `开始计划复习`/`开始自由自测` 主按钮）+ 双模式 Tab（`计划复习` / `自由自测`）+ 可选来源筛选下拉 + 双扁平白卡（`掌握进度` 百分比/三段进度条/`今日到期`/`待学习`/`复习中`/`已掌握`；`即将出题` 前 3 条预览与可展开全部队列抽屉）。
- **学习台（`ReviewSessionView.vue`）**：`minmax(0, 1fr) 288px` 双栏布局。左栏纯白闪卡：正面展示序号、来源、状态标签、标题与回想提示（底部 `Space` 翻面 / `Esc` 结束）；背面滚动呈现 Markdown + KaTeX 正文，底部为单行横向 **无边框低饱和莫兰迪四色评分按钮**：`忘记`（`#C85550`）、`模糊`（`#B88042`）、`熟悉`（`#6B7B5C`）、`极熟`（`#467C6E`），不显示间隔副文案。右栏展示本轮进度与评分计数、未来 5 张队列与快捷键图例（`Space`、`1–4`、`Ctrl+Z`、`Esc`）。
- **结算页（`ReviewSessionSummary.vue`）**：展示召回率、评分分布条、逐卡明细表（`知识块`/`评估`/`下次间隔`）与 `返回概览` / `继续巩固薄弱卡` 操作。
