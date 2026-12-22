---
updated: 2026-12-22
status: active
scope: 三端视觉令牌、排版字体、路由地图、交互栈与复习界面设计
---

# Auralis 前端视觉、交互与路由设计

本页定义 Auralis 三端的画面风格、语义设计令牌（Design Token）、路由结构与通用交互约束。

> [!IMPORTANT]
> 按语义角色（而非近似色值）选用主题变量；禁止硬编码字体族名称；禁止引入外部 Google Fonts CDN；禁止滥用高饱和渐变与厚重阴影。

## 色彩与视觉令牌

### PC 基础语义令牌

`Auralis-PC/src/styles/index.css` 定义全局浅色与深色两套 Zen Minimalist 令牌：

| 语义角色 | 浅色模式（`:root`） | 深色模式（`html.dark`） |
| :--- | :--- | :--- |
| 页面底层 `--color-bg-page` | `#EEEEEE` | `#191816` |
| 主背景 `--color-bg-primary` | `#F7F2EB`（Zen Ivory） | `#1f1e1c` |
| 卡片与浮层表面 | `#FAF7F2` | `#252422` / `#33312e` / `#3d3b38` |
| 主文字 `--text-primary` | `#1C1C1A`（Graphite） | `#e6dfd8`（Light Oatmeal） |
| 次文字 / 弱文字 | `#2C2C28` / `#7A7A75` | `#b0aca5` / `#8a867e` |
| 品牌强调 `--color-zen-sage` | `#8B9A6E`（悬停 `#76855B`） | `#8B9A6E` |
| 成功 / 警告 / 危险 / 信息 | `#8B9A6E` / `#d9c5b2` / `#d4a3a3` / `#b3c0cf` | 继承 `:root` 原值（局部消息与卡片自行适配深色） |
| 分割线与边框 | `#DDD5C7` / `rgba(0,0,0,0.06–0.18)` | 暗色低透明度边框 |

### Editorial 扁平画布与复习语义色

Dashboard、Review 与 SubjectHall 采用局部纸感扁平令牌：

| 语义角色 | 浅色值 | 深色值 |
| :--- | :--- | :--- |
| 画布底 / 卡片底 | `#F7F6F3` / `#FFFFFF` | `#181816` / `#22211F` |
| 弱表面 / 纸感底 / 细边框 | `#F4F3EF` / `#FAF9F6` / `#ECEAE4` | 暗色弱透表面 / `#272623` / 暗边框 |
| 橄榄实心主色（悬停） | `#6B7B5C`（`#5B6B4D`） | `#5E6E4F` |
| 文字梯度（主 / 次 / 弱） | `#2C2E2B` / `#5C5B56` / `#8A8882` | `#ECEAE4` / `#C4C1B8` / `#8E8B83` |
| 评分：忘记 / 模糊 | `#C85550` / `#B88042` | `#E07A74` / `#D7AE7E` |
| 评分：熟悉 / 极熟 | `#6B7B5C` / `#467C6E` | `#8B9A6E` / `#6DB3A1` |
| 待复习强调 `--due-accent` | `#A97B48` | `#D7AE7E` |

### Mobile 与 Tablet 令牌

`Auralis-Mobile/src/styles/index.css` 共享 PC 浅色燕麦三层体系（目前仅支持浅色主题）。平板端通过 `:root[data-app-target='tablet']` 调整为更紧凑尺寸（`--text-base: 13px`、`--radius-card: 14px`、`--tablet-sidebar-width: clamp(50px, 4.2vw, 58px)`），并锁定页面初始缩放比例为 `1.0`，避免 Android WebView 在高分屏上出现分数倍缩放导致的文字与线条发虚。

## 排版、间距与布局常量

- **自托管可变字体**：`Auralis-PC/src/main.ts` 本地引入 `@fontsource-variable/dm-sans`、`@fontsource-variable/inter` 与 `@fontsource-variable/fira-code`。
  - `--font-family-base`：`'DM Sans Variable', 'DM Sans', 'Inter Variable', 'Inter', -apple-system, ...`
  - `--font-family-mono`：`'Fira Code Variable', 'Fira Code', ui-monospace, ...`
- **语义字阶**：用户可选字号档位 `12px` / `14px`（默认）/ `16px`，写入 `--ui-font-size-adjustment` 的是相对 `14px` 的偏移量（`-2px` / `0px` / `+2px`）。
  - 根字号 `16px` 基准下：`caption` 12px、`body-sm` 13px、`label` 14px、`body` 16px、`body-lg` 18px。
  - 标题与大号展示：`title-sm` 20px、`title` 24px、`title-lg` 30px、`display-sm` 48px、`display` 72px。
- **间距与圆角**：4px 阶梯（`--spacing-1` 4px 至 `--spacing-12` 48px）；圆角 `sm` 6px、`md` 10px、`lg` 16px、`xl` 20px、`full` 9999px。
- **投影与过渡**：轻 Zen 投影（`--shadow-sm` 至 `--shadow-xl`）；过渡 `--transition-fast: 0.15s`、`--transition-normal: 0.25s`、`--transition-smooth: 0.4s`。
- **主题切换**：`0.48s` 平滑过渡，并由 `startupTheme.ts` 在挂载前预同步持久化主题以防闪白。
- **导航与紧凑模式**：`--sidebar-width: 68px`、`--sidebar-expanded-width: 216px`、`--header-height: 64px`；`html.compact-layout` 收紧间距与内边距。
- **Z-Index 层级阶梯**：基础层 `0`、下拉菜单 `1000`、吸顶栏 `1020`、固定定位层 `1030`、弹窗遮罩 `1040`、模态对话框 `1050`、气泡浮层 `1060`、悬浮提示 `1070`；动态模态栈自 `1100` 起按 `+10` 递增。
- **图标规范**：PC 统一使用 `@tabler/icons-vue`（`stroke-width` 1.5–2），学科图标限定 16 个（默认 `book`）。
- **滚动条**：全局隐藏滚动条，仅 `.file-preview` 与 `.file-viewer-renderer` 保留 `6px` 细滚动条。

## 三端路由地图

PC 端使用 `createWebHistory`（`Auralis-PC/src/router/index.ts`）：

| 路径 | 视图 | 说明 |
| :--- | :--- | :--- |
| `/login` | `Login` | 公开登录、注册与重置密码页 |
| `/` | `Dashboard` | 双栏启动台与快捷入口 |
| `/subjects` | `SubjectHall` | 学科大厅主从视图 |
| `/subject/:id` | `SubjectWorkspace` | 学科三栏工作区 |
| `/asset` | `Asset` | 文件与笔记资源管理器及解析队列 |
| `/timeline` | `Timeline` | 日/周/月排期与未排期任务池 |
| `/pomodoro` | `Pomodoro` | 专注计时器与今日记录 |
| `/profile` | `Profile` | 个人资料、安全、同步、BYOK 与用量 |
| `/:pathMatch(.*)*` | 重定向 `/` | 通配兜底 |

移动端均使用 Hash 路由：

- **Phone（7 路由，`src/router/phone.ts`）**：`/pages/mobile/{home,learn,review,pomodoro,profile,ai-search,login}/index`（`/` 重定向 `home`）。
- **Tablet（8 路由，`src/router/tablet.ts`）**：`/pages/tablet/{dashboard,subject-hall,workspace,handwriting,pomodoro,profile,ai-search,login}/index`（`/` 重定向 `dashboard`；`handwriting` 默认关闭）。

## 通用交互与无障碍约束

- **后开先关的弹窗栈（LIFO，`modalManager.ts`）**：打开弹窗时锁定页面背景滚动，按 `Esc` 仅关闭最顶层弹窗，按 `Tab`/`Shift+Tab` 将键盘焦点限制在当前弹窗内（焦点陷阱）。
- **输入法拼字保护**：全局与非模态 `Escape` 监听均忽略中文/日文输入法正在拼字选词时的按键（IME 组合态：`isComposing` 或 `keyCode === 229`）以及外部可见浮层，避免误触关闭；右键菜单统一使用 `--z-index-dropdown: 1000`。
- **浮层与传送门弹层**：Element Plus 弹窗与通知样式在 `main.ts` 显式挂载并按 Zen 风格换肤；挂载到 `body` 下的传送门弹层（Vue `Teleport`）禁止依赖局部样式变量，只能引用全局语义变量。
- **提示与触控反馈**：`useZenTooltip` 替代原生暗色提示并裁剪视口边界；移动端由 `PlatformFeedbackHost.vue` 配合 `touchFeedback.ts` 提供 110 ms 按压反馈（滑动超 10px 取消）。
- **防闪烁与渐进流式**：冷启动由 `StartupSplashScreen.vue` 守候 SQLite 就绪；数据刷新保留上次有效缓存，提交失败保留草稿；Chat 过程区以无边框步骤行交错展示经安全过滤、不含内部字段的模型思考过程（`#8C887F`，13px）与中文工具状态。

## FSRS-6 复习 Zen 界面

- **概览页**（`ReviewDashboard.vue`）：采用无外框顶部标题区（学科名、结课/倒计时/长期标签与柔和结课按钮；大号等宽数字 `tabular-nums` 防数值跳动抖动与主按钮），配合双模式 Tab、来源筛选与双扁平白卡（`掌握进度` 与 `即将出题`）。
- **学习台**（`ReviewSessionView.vue`）：`minmax(0, 1fr) 288px` 双栏布局；左卡正面展示序号、来源、状态、标题与回想提示，背面渲染 Markdown + KaTeX，底部为单行**无边框莫兰迪四色评分按钮**（对应 FSRS-6 四档：忘记 / 模糊 / 熟悉 / 极熟）；右栏展示本轮进度、未来 5 张队列与快捷键图例（`Space`、`1–4`、`Ctrl+Z`、`Esc`）。
- **结算页**（`ReviewSessionSummary.vue`）：展示召回率、评分分布条、逐卡明细表（`知识块` / `评估` / `下次间隔`）以及 `返回概览` / `继续巩固薄弱卡` 操作。
