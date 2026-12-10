<template>
  <section
    class="subject-stats"
    :class="{ 'is-embedded': props.embedded }"
    :data-again-count="stats?.ratingCounts.againCount"
    @scroll.passive="hideZenTooltip"
  >
    <div class="subject-stats__container">
      <!-- 独立顶栏（在工作区独立视图展示，在学科大厅嵌入态隐藏） -->
      <header v-if="!props.embedded" class="subject-stats__header" :data-range="days">
        <div class="subject-stats__title-wrap">
          <div class="subject-stats__title-row">
            <h2>{{ t({ 'zh-CN': '学科统计', en: 'Subject statistics', ja: '科目の統計' }) }}</h2>
            <span class="subject-stats__range-badge">{{ t({ 'zh-CN': '近 {days} 天', en: 'Last {days} days', ja: '直近 {days} 日間' }, { days }) }}</span>
          </div>
        </div>
      </header>

      <!-- 状态与异常提示 -->
      <div v-if="isSubjectStatsLoading && !stats" class="subject-stats__notice" role="status">
        <div class="subject-stats__spinner"></div>
        <span>{{ t({ 'zh-CN': '正在加载学科统计…', en: 'Loading subject statistics…', ja: '科目の統計を読み込み中…' }) }}</span>
      </div>
      <div v-else-if="subjectStatsError && !stats" class="subject-stats__notice subject-stats__notice--error" role="alert">
        <span>{{ subjectStatsError }}</span>
        <button type="button" @click="reload">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</button>
      </div>
      <template v-else-if="stats">
        <div class="subject-stats__stage">
          <div v-if="reviewSyncError" class="subject-stats__notice" role="status">{{ reviewSyncError }}</div>
        <div v-if="stats?.historyCoverage === 'INCOMPLETE'" class="subject-stats__notice" role="status">
          {{ t({ 'zh-CN': '当前设备历史复习记录未完全同步，趋势图仅统计当前已有记录。', en: 'Review history on this device is not fully synced yet. The trend chart only includes locally available records.', ja: 'この端末の復習履歴はまだ完全に同期されていません。推移グラフには現在保存されている記録のみが表示されます。' }) }}
        </div>
        <div v-if="(stats?.pendingReviewCommandCount ?? 0) > 0" class="subject-stats__notice" role="status">
          {{ t({ 'zh-CN': '{count} 条复习记录已保存在本地，等待联网同步。', en: '{count} review records saved locally, waiting to sync online.', ja: '{count} 件の復習記録がローカルに保存され、オンライン同期を待機しています。' }, { count: stats?.pendingReviewCommandCount ?? 0 }) }}
        </div>
        <div v-if="subjectStatsError" class="subject-stats__notice subject-stats__notice--error" role="alert">
          <span>{{ t({ 'zh-CN': '统计刷新失败，当前显示上次成功的数据：{error}', en: 'Failed to refresh statistics. Showing last loaded data: {error}', ja: '統計の更新に失敗しました。前回のデータを表示しています：{error}' }, { error: subjectStatsError }) }}</span>
          <button type="button" @click="reload">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</button>
        </div>

        <!-- 第一级：学科掌握度与即时行动 -->
        <section class="subject-stats__section subject-stats__section--hero" :aria-label="t({ 'zh-CN': '学科掌握度', en: 'Subject mastery', ja: '科目の習熟度' })">
          <div class="subject-stats__hero-card">
            <!-- 左侧：掌握度核心 -->
            <div class="subject-stats__hero-mastery">
              <div v-if="!props.embedded" class="subject-stats__subject-header">
                <div class="subject-stats__subject-icon-box">
                  <IconBook :size="18" :stroke-width="1.8" />
                </div>
                <div class="subject-stats__subject-info">
                  <strong
                    class="subject-stats__subject-name"
                    @mouseenter="showZenTooltip($event, 'subject-name', currentSubjectName)"
                    @mouseleave="hideZenTooltip"
                  >
                    {{ currentSubjectName }}
                  </strong>
                  <span class="subject-stats__subject-meta">{{ t({ 'zh-CN': '知识库 {blocks} 个知识块 · 资料 {materials} 份', en: 'Knowledge base: {blocks} blocks · {materials} materials', ja: '知識庫 {blocks} 件 · 資料 {materials} 件' }, { blocks: stats.overview.activeKnowledgeBlockCount, materials: displayedMaterialCount }) }}</span>
                </div>
              </div>

              <div v-else class="subject-stats__card-eyebrow">{{ t({ 'zh-CN': '学科掌握度', en: 'Subject mastery', ja: '科目の習熟度' }) }}</div>

              <div class="subject-stats__mastery-display">
                <span class="subject-stats__mastery-val">{{ displayedMasteredPercent }}<small>%</small></span>
                <div class="subject-stats__mastery-text-group">
                  <span class="subject-stats__mastery-fraction">
                    {{ t({ 'zh-CN': '已掌握', en: 'Mastered', ja: '習得済み' }) }} <strong>{{ stats.overview.masteredCount }}</strong> {{ t({ 'zh-CN': '/ {total} 知识块', en: '/ {total} blocks', ja: '/ {total} 件' }, { total: stats.overview.activeKnowledgeBlockCount }) }}
                  </span>
                </div>
              </div>

              <div v-if="masteryProportions.total > 0" class="subject-stats__mastery-bar-wrap">
                <div
                  class="subject-stats__bar-track"
                  tabindex="0"
                  @mouseenter="showZenTooltip($event, 'mastery-bar', masteryBarTooltipText)"
                  @mouseleave="hideZenTooltip"
                  @focus="showZenTooltip($event, 'mastery-bar', masteryBarTooltipText)"
                  @blur="hideZenTooltip"
                >
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--new" :style="{ width: `${masteryProportions.pendingPct}%` }"></div>
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--due" :style="{ width: `${masteryProportions.reviewingPct}%` }"></div>
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--mastered" :style="{ width: `${masteryProportions.masteredPct}%` }"></div>
                </div>
                <div class="subject-stats__bar-legend">
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--new"></i>
                    {{ t({ 'zh-CN': '待学习 {pct}%', en: 'To learn {pct}%', ja: '未学習 {pct}%' }, { pct: masteryProportions.pendingPct }) }}
                  </span>
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--due"></i>
                    {{ t({ 'zh-CN': '复习中 {pct}%', en: 'Reviewing {pct}%', ja: '復習中 {pct}%' }, { pct: masteryProportions.reviewingPct }) }}
                  </span>
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--mastered"></i>
                    {{ t({ 'zh-CN': '已掌握 {pct}%', en: 'Mastered {pct}%', ja: '習得済み {pct}%' }, { pct: masteryProportions.masteredPct }) }}
                  </span>
                </div>
              </div>
            </div>

            <!-- 右侧：三态扁平发丝线行动行 -->
            <div class="subject-stats__hero-actions">
              <div class="subject-stats__action-list">
                <!-- 复习中 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--review"
                  :class="{ 'subject-stats__action-card--urgent': stats.overview.dueReviewCount > 0 }"
                  @click="openReviews(stats.overview.dueReviewCount > 0 ? 'due' : 'reviewing')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--review">
                      <IconRotateClockwise2 :size="16" :stroke-width="1.8" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <div class="subject-stats__action-title-row">
                        <span class="subject-stats__action-title">{{ t({ 'zh-CN': '复习中', en: 'Reviewing', ja: '復習中' }) }}</span>
                        <span v-if="stats.overview.dueReviewCount > 0" class="subject-stats__action-tag subject-stats__action-tag--urgent">
                          {{ t({ 'zh-CN': '今日到期 {count}', en: 'Due today {count}', ja: '今日期限 {count}' }, { count: stats.overview.dueReviewCount }) }}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.reviewingCount }}</span>
                    <IconArrowRight :size="14" :stroke-width="1.9" class="subject-stats__action-chevron" aria-hidden="true" />
                  </div>
                </button>

                <!-- 待学习 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--learn"
                  @click="openReviews('learning')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--learn">
                      <IconBook2 :size="16" :stroke-width="1.75" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <span class="subject-stats__action-title">{{ t({ 'zh-CN': '待学习', en: 'To learn', ja: '未学習' }) }}</span>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.pendingLearningCount }}</span>
                    <IconArrowRight :size="14" :stroke-width="1.9" class="subject-stats__action-chevron" aria-hidden="true" />
                  </div>
                </button>

                <!-- 已掌握 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--mastered"
                  @click="openReviews('mastered')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--mastered">
                      <IconRosetteDiscountCheck :size="16" :stroke-width="1.75" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <span class="subject-stats__action-title">{{ t({ 'zh-CN': '已掌握', en: 'Mastered', ja: '習得済み' }) }}</span>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.masteredCount }}</span>
                    <IconArrowRight :size="14" :stroke-width="1.9" class="subject-stats__action-chevron" aria-hidden="true" />
                  </div>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 第二级：学习走势折线图（单白卡内部顶栏 + 平滑折线面积图） -->
        <section class="subject-stats__section" aria-labelledby="subject-stats-trend">
          <div class="subject-stats__trend-card">
            <div class="subject-stats__trend-head">
              <div class="subject-stats__trend-title-row">
                <h3 id="subject-stats-trend" class="subject-stats__card-title">{{ t({ 'zh-CN': '学习走势', en: 'Study trend', ja: '学習の推移' }) }}</h3>
                <span class="subject-stats__trend-summary">
                  {{ t({ 'zh-CN': '今日活跃 {today} · 近 {days} 天复习 {reviews} · 完成学习 {learned}', en: 'Active today {today} · {days}d reviews {reviews} · Learned {learned}', ja: '今日の学習 {today} · 直近 {days} 日の復習 {reviews} · 新規学習 {learned}' }, { today: todayActivityCount, days: displayedDaysCount, reviews: totals.events, learned: totals.learningCompletions }) }}
                </span>
              </div>
              <div class="subject-stats__range-toggle" role="group" :aria-label="t({ 'zh-CN': '统计时间范围', en: 'Time range', ja: '集計期間' })">
                <button
                  type="button"
                  class="subject-stats__range-btn"
                  :class="{ 'is-active': days === 7 }"
                  :aria-pressed="days === 7"
                  @click="days = 7"
                >
                  {{ t({ 'zh-CN': '7 天', en: '7 days', ja: '7 日間' }) }}
                </button>
                <button
                  type="button"
                  class="subject-stats__range-btn"
                  :class="{ 'is-active': days === 30 }"
                  :aria-pressed="days === 30"
                  @click="days = 30"
                >
                  {{ t({ 'zh-CN': '30 天', en: '30 days', ja: '30 日間' }) }}
                </button>
              </div>
            </div>

            <div class="subject-stats__chart-shell" role="img" :aria-label="t({ 'zh-CN': '近 {days} 天每日学习折线趋势', en: 'Daily study trend chart for the last {days} days', ja: '直近 {days} 日間の日別学習推移グラフ' }, { days: displayedDaysCount })">
              <div class="subject-stats__chart-body">
                <div class="subject-stats__y-axis" aria-hidden="true">
                  <span>{{ chartGeometry.maxVal }}</span>
                  <span>0</span>
                </div>

                <div class="subject-stats__plot-wrap">
                  <svg
                    class="subject-stats__line-svg"
                    viewBox="0 0 600 120"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <defs>
                      <linearGradient :id="chartGradientId" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stop-color="var(--olive-accent)" stop-opacity="0.18" />
                        <stop offset="100%" stop-color="var(--olive-accent)" stop-opacity="0" />
                      </linearGradient>
                    </defs>

                    <line
                      v-for="gridY in [12, 61, 110]"
                      :key="gridY"
                      x1="0"
                      :y1="gridY"
                      x2="600"
                      :y2="gridY"
                      class="subject-stats__grid-line"
                      vector-effect="non-scaling-stroke"
                    />

                    <path
                      v-if="chartGeometry.areaPath"
                      :d="chartGeometry.areaPath"
                      :fill="`url(#${chartGradientId})`"
                    />

                    <path
                      v-if="chartGeometry.linePath"
                      :d="chartGeometry.linePath"
                      fill="none"
                      stroke="var(--olive-accent)"
                      stroke-width="2"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      vector-effect="non-scaling-stroke"
                    />

                    <line
                      v-if="hoveredChartPoint"
                      :x1="hoveredChartPoint.x"
                      y1="10"
                      :x2="hoveredChartPoint.x"
                      y2="110"
                      class="subject-stats__hover-line"
                      vector-effect="non-scaling-stroke"
                    />
                  </svg>

                  <!-- 正圆节点浮层 -->
                  <template
                    v-for="(point, index) in chartGeometry.points"
                    :key="`dot-${point.day.date}`"
                  >
                    <span
                      v-if="shouldShowChartPoint(point, index)"
                      class="subject-stats__chart-dot"
                      :class="{
                        'is-today': isDateToday(point.day.date),
                        'is-active': hoveredDayIndex === index,
                      }"
                      :style="{ left: `${point.xPct}%`, top: `${point.yPct}%` }"
                      aria-hidden="true"
                    ></span>
                  </template>

                  <!-- 透明交互热区 -->
                  <div class="subject-stats__hit-layer">
                    <div
                      v-for="(point, index) in chartGeometry.points"
                      :key="`hit-${point.day.date}`"
                      class="subject-stats__hit-col"
                      tabindex="0"
                      :aria-label="formatDayTooltip(point.day)"
                      @mouseenter="handleChartPointEnter($event, index, point.day)"
                      @mouseleave="handleChartPointLeave"
                      @focus="handleChartPointEnter($event, index, point.day)"
                      @blur="handleChartPointLeave"
                    ></div>
                  </div>
                </div>
              </div>

              <div class="subject-stats__x-axis" aria-hidden="true">
                <template v-for="(point, index) in chartGeometry.points" :key="`axis-${point.day.date}`">
                  <span
                    v-if="shouldShowDateLabel(index, chartGeometry.points.length)"
                    class="subject-stats__x-label"
                    :class="{
                      'is-first': index === 0,
                      'is-last': index === chartGeometry.points.length - 1,
                      'is-today': isDateToday(point.day.date),
                    }"
                    :style="{ left: `${point.xPct}%` }"
                  >
                    {{ isDateToday(point.day.date) ? t({ 'zh-CN': '今天', en: 'Today', ja: '今日' }) : shortDate(point.day.date) }}
                  </span>
                </template>
              </div>
            </div>
          </div>
        </section>

        <!-- 第三级：左下角资料卡片 + 右下角关联任务与数量总结 -->
        <section class="subject-stats__section" :aria-label="t({ 'zh-CN': '资料与任务概况', en: 'Materials and tasks overview', ja: '資料とタスクの概要' })">
          <div class="subject-stats__support-grid">
            <!-- 左下：学习资料卡片 -->
            <div class="subject-stats__support-card">
              <div class="subject-stats__support-card-head">
                <div class="subject-stats__support-title-group">
                  <span class="subject-stats__support-title">{{ t({ 'zh-CN': '学习资料', en: 'Study materials', ja: '学習資料' }) }}</span>
                  <span class="subject-stats__support-count">{{ t({ 'zh-CN': '{count} 份', en: '{count}', ja: '{count} 件' }, { count: displayedMaterialCount }) }}</span>
                </div>
                <button
                  v-if="props.embedded"
                  type="button"
                  class="subject-stats__inline-action"
                  @click="emit('request-import')"
                >
                  <IconPlus :size="13" :stroke-width="2.1" />
                  <span>{{ t({ 'zh-CN': '导入', en: 'Import', ja: '取り込む' }) }}</span>
                </button>
              </div>

              <div v-if="subjectFiles.length > 0" class="subject-stats__file-grid">
                <button
                  v-for="file in subjectFiles"
                  :key="file.id"
                  type="button"
                  class="subject-stats__file-card"
                  @click="openSubjectFile(file.id)"
                  @mouseenter="showZenTooltip($event, `file-${file.id}`, file.name)"
                  @mouseleave="hideZenTooltip"
                  @focus="showZenTooltip($event, `file-${file.id}`, file.name)"
                  @blur="hideZenTooltip"
                >
                  <div class="subject-stats__file-card-top">
                    <span class="subject-stats__file-ext">{{ resolveFileFormatLabel(file) }}</span>
                    <span
                      v-if="file.ingestionStatus === 'FAILED'"
                      class="subject-stats__file-status is-failed"
                    >
                      {{ t({ 'zh-CN': '失败', en: 'Failed', ja: '失敗' }) }}
                    </span>
                    <span
                      v-else-if="file.ingestionStatus && file.ingestionStatus !== 'READY'"
                      class="subject-stats__file-status is-processing"
                    >
                      {{ t({ 'zh-CN': '解析中', en: 'Parsing', ja: '解析中' }) }}
                    </span>
                  </div>
                  <span class="subject-stats__file-name">{{ file.name }}</span>
                  <span v-if="formatFileMeta(file)" class="subject-stats__file-meta">{{ formatFileMeta(file) }}</span>
                </button>
              </div>

              <div v-else-if="sourcesHydrationError" class="subject-stats__card-error" role="alert">
                <span>{{ sourcesHydrationError }}</span>
                <button type="button" class="subject-stats__card-retry" @click="reload">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</button>
              </div>

              <div v-else-if="isHydratingCollections && displayedMaterialCount > 0" class="subject-stats__card-empty">
                {{ t({ 'zh-CN': '正在载入学习资料…', en: 'Loading study materials…', ja: '学習資料を読み込み中…' }) }}
              </div>

              <button
                v-else-if="props.embedded"
                type="button"
                class="subject-stats__upload-dropcard"
                @click="emit('request-import')"
              >
                <IconPlus :size="15" :stroke-width="2" />
                <span>{{ t({ 'zh-CN': '导入学习资料', en: 'Import study material', ja: '学習資料を取り込む' }) }}</span>
              </button>

              <div v-else class="subject-stats__card-empty">{{ t({ 'zh-CN': '暂无学习资料', en: 'No study materials yet', ja: '学習資料がありません' }) }}</div>
            </div>

            <!-- 右下：关联任务与数量总结 -->
            <div class="subject-stats__support-card">
              <div class="subject-stats__support-card-head">
                <span class="subject-stats__support-title">{{ t({ 'zh-CN': '关联任务', en: 'Linked tasks', ja: '関連タスク' }) }}</span>
                <div class="subject-stats__task-head-right">
                  <span v-if="totalTasks > 0" class="subject-stats__support-badge">
                    {{ t({ 'zh-CN': '{done} / {total} 已完成', en: '{done} / {total} done', ja: '{done} / {total} 完了' }, { done: stats.overview.doneTaskCount, total: totalTasks }) }}
                  </span>
                  <span v-else class="subject-stats__support-badge">{{ t({ 'zh-CN': '0 项', en: '0 tasks', ja: '0 件' }) }}</span>
                  <svg class="subject-stats__ring-svg" viewBox="0 0 18 18" aria-hidden="true">
                    <circle cx="9" cy="9" r="6" class="subject-stats__ring-track" />
                    <circle
                      cx="9"
                      cy="9"
                      r="6"
                      class="subject-stats__ring-fill"
                      :stroke-dasharray="TASK_RING_CIRCUMFERENCE"
                      :stroke-dashoffset="taskRingDashOffset"
                    />
                  </svg>
                </div>
              </div>

              <div v-if="totalTasks > 0" class="subject-stats__task-summary-bar">
                <span>{{ t({ 'zh-CN': '进行中 {count}', en: 'In progress {count}', ja: '進行中 {count}' }, { count: stats.overview.inProgressTaskCount }) }}</span>
                <span class="subject-stats__summary-dot">·</span>
                <span>{{ t({ 'zh-CN': '待办 {count}', en: 'To do {count}', ja: '未完了 {count}' }, { count: stats.overview.todoTaskCount }) }}</span>
                <span class="subject-stats__summary-dot">·</span>
                <span>{{ t({ 'zh-CN': '已完成 {count}', en: 'Done {count}', ja: '完了 {count}' }, { count: stats.overview.doneTaskCount }) }}</span>
              </div>

              <div v-if="taskActionError" class="subject-stats__task-error" role="alert">
                {{ taskActionError }}
              </div>

              <div v-if="subjectTasks.length > 0" class="subject-stats__task-list">
                <div
                  v-for="task in subjectTasks"
                  :key="task.id"
                  class="subject-stats__task-row"
                  :class="{ 'is-done': isCompletedTask(task) }"
                >
                  <button
                    type="button"
                    class="subject-stats__task-check"
                    :class="{
                      'is-checked': isCompletedTask(task),
                      'is-locked': isScheduledCompletionLocked(task, taskStore.currentNow),
                    }"
                    :disabled="togglingTaskIds.has(task.id) || isScheduledCompletionLocked(task, taskStore.currentNow)"
                    :aria-label="isCompletedTask(task) ? t({ 'zh-CN': '取消完成 {title}', en: 'Mark {title} incomplete', ja: '「{title}」を未完了に戻す' }, { title: task.title }) : t({ 'zh-CN': '完成 {title}', en: 'Complete {title}', ja: '「{title}」を完了にする' }, { title: task.title })"
                    @click="toggleSubjectTask(task)"
                  >
                    <IconCheck v-if="isCompletedTask(task)" :size="11" :stroke-width="2.6" />
                  </button>
                  <span class="subject-stats__task-title">{{ task.title }}</span>
                  <span
                    v-if="taskMetaLabel(task)"
                    class="subject-stats__task-meta"
                    :class="{
                      'is-learning': task.status === 'learning',
                      'is-overdue': !isCompletedTask(task) && isOverdueTask(task, taskStore.currentNow),
                    }"
                  >
                    {{ taskMetaLabel(task) }}
                  </span>
                </div>
              </div>

              <div v-else-if="tasksHydrationError" class="subject-stats__card-error" role="alert">
                <span>{{ tasksHydrationError }}</span>
                <button type="button" class="subject-stats__card-retry" @click="reload">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</button>
              </div>

              <div v-else-if="isHydratingCollections && totalTasks > 0" class="subject-stats__card-empty">
                {{ t({ 'zh-CN': '正在载入关联任务…', en: 'Loading linked tasks…', ja: '関連タスクを読み込み中…' }) }}
              </div>

              <div v-else class="subject-stats__task-empty">
                <span>{{ t({ 'zh-CN': '暂无关联任务', en: 'No linked tasks yet', ja: '関連タスクがありません' }) }}</span>
                <button
                  v-if="props.embedded"
                  type="button"
                  class="subject-stats__timeline-link"
                  @click="openTimeline"
                >
                  <span>{{ t({ 'zh-CN': '前往排期', en: 'Open schedule', ja: '予定を開く' }) }}</span>
                  <IconChevronRight :size="13" :stroke-width="2" />
                </button>
              </div>
            </div>
          </div>
        </section>
        </div>
      </template>
    </div>

    <div
      v-if="zenTooltip"
      role="tooltip"
      class="zen-light-tooltip"
      :class="`is-${zenTooltip.placement}`"
      :style="zenTooltipStyle"
    >
      {{ zenTooltip.text }}
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import {
  IconBook,
  IconBook2,
  IconRotateClockwise2,
  IconRosetteDiscountCheck,
  IconArrowRight,
  IconPlus,
  IconCheck,
  IconChevronRight,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import { useStatsStore, type SubjectStatsModel } from '@/store/useStatsStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useSyncStore } from '@/store/useSyncStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useTaskStore, type Task } from '@/store/useTaskStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import {
  comparePendingTasks,
  isCompletedTask,
  isOverdueTask,
  isScheduledCompletionLocked,
} from '@/services/taskViewRules'
import { computeMasteryDistribution, dedupeActiveSubjectSources } from '@/utils/statsMetrics'

const props = withDefaults(defineProps<{
  subjectId: string
  embedded?: boolean
}>(), {
  embedded: false,
})

const emit = defineEmits<{
  'request-import': []
  'open-source': [sourceId: string]
}>()

interface CollectionHydrationState {
  accountKey: string
  loginGeneration: symbol
  sourcesReady: boolean
  tasksReady: boolean
  sourcesError: string | null
  tasksError: string | null
}

let isComponentMounted = true
let hydrateSequence = 0
const isHydratingCollections = ref(false)
const collectionState = ref<CollectionHydrationState | null>(null)
const taskActionError = ref<string | null>(null)

const router = useRouter()
const statsStore = useStatsStore()
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const syncStore = useSyncStore()
const sourceStore = useSourceStore()
const taskStore = useTaskStore()

const { subjectStats, subjectStatsError, isSubjectStatsLoading } = storeToRefs(statsStore)
const { isSyncing, reviewSyncError } = storeToRefs(syncStore)

const days = ref<7 | 30>(7)
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const chartGradientId = `subject-stats-area-${Math.random().toString(36).slice(2, 9)}`
const TASK_RING_CIRCUMFERENCE = 2 * Math.PI * 6

const currentSubject = computed(() => subjectStore.subjects.find((s) => s.id === props.subjectId))
const currentSubjectName = computed(() => currentSubject.value?.name || t({ 'zh-CN': '当前学科', en: 'Current subject', ja: '現在の科目' }))

const lastValidStats = ref<SubjectStatsModel | null>(null)
let lastValidStatsScope: { subjectId: string; accountKey: string; loginGeneration: symbol } | null = null

const freshStats = computed(() => subjectStats.value?.subjectId === props.subjectId
  && subjectStats.value.timeZone === timeZone
  && subjectStats.value.daily.length === days.value
  ? subjectStats.value
  : null)

const cachedCurrentStats = computed(() => {
  return statsStore.getCachedSubjectStats?.(props.subjectId, days.value, timeZone) ?? null
})

watch(
  freshStats,
  (next) => {
    if (!next) return
    lastValidStats.value = next
    lastValidStatsScope = {
      subjectId: next.subjectId,
      accountKey: accountKey(),
      loginGeneration: authStore.loginGeneration,
    }
  },
  { immediate: true, flush: 'sync' },
)

const stats = computed(() => {
  if (freshStats.value) return freshStats.value
  if (cachedCurrentStats.value) return cachedCurrentStats.value
  if (
    lastValidStats.value
    && lastValidStats.value.timeZone === timeZone
    && lastValidStatsScope !== null
    && lastValidStatsScope.subjectId === props.subjectId
    && lastValidStatsScope.accountKey === accountKey()
    && lastValidStatsScope.loginGeneration === authStore.loginGeneration
    && isSubjectStatsLoading.value
    && !subjectStatsError.value
  ) {
    return lastValidStats.value
  }
  return null
})

const displayedDaysCount = computed(() => stats.value?.daily.length ?? days.value)

const sourceTotal = computed(() => {
  if (!stats.value) return 0
  const { fileSourceCount, textSourceCount, urlSourceCount } = stats.value.overview
  return fileSourceCount + textSourceCount + urlSourceCount
})

const isCurrentCollectionScope = computed(() => (
  collectionState.value !== null
  && collectionState.value.accountKey === accountKey()
  && collectionState.value.loginGeneration === authStore.loginGeneration
))
const hasCurrentSourcesScope = computed(() => Boolean(isCurrentCollectionScope.value && collectionState.value?.sourcesReady))
const hasCurrentTasksScope = computed(() => Boolean(isCurrentCollectionScope.value && collectionState.value?.tasksReady))
const sourcesHydrationError = computed(() => (isCurrentCollectionScope.value ? collectionState.value?.sourcesError ?? null : null))
const tasksHydrationError = computed(() => (isCurrentCollectionScope.value ? collectionState.value?.tasksError ?? null : null))

const subjectFiles = computed(() => {
  if (!hasCurrentSourcesScope.value) return []
  return dedupeActiveSubjectSources(sourceStore.sources, props.subjectId)
})

const displayedMaterialCount = computed(() => {
  return hasCurrentSourcesScope.value ? subjectFiles.value.length : sourceTotal.value
})

const subjectTasks = computed(() => {
  if (!hasCurrentTasksScope.value) return []
  return taskStore.allTasks
    .filter((task) => task.subjectId === props.subjectId && !task.deletedAt && task.status !== 'cancelled')
    .sort((left, right) => {
      const leftDone = isCompletedTask(left)
      const rightDone = isCompletedTask(right)
      if (leftDone !== rightDone) return leftDone ? 1 : -1
      if (!leftDone) {
        const leftLearning = left.status === 'learning'
        const rightLearning = right.status === 'learning'
        if (leftLearning !== rightLearning) return leftLearning ? -1 : 1
        return comparePendingTasks(left, right)
      }
      const leftTime = Date.parse(left.updatedAt || left.createdAt || '') || 0
      const rightTime = Date.parse(right.updatedAt || right.createdAt || '') || 0
      return rightTime - leftTime
    })
})

const masteryProportions = computed(() => {
  if (!stats.value) return { pendingPct: 0, reviewingPct: 0, masteredPct: 0, total: 0 }
  const { pendingLearningCount, reviewingCount, masteredCount } = stats.value.overview
  return computeMasteryDistribution(pendingLearningCount, reviewingCount, masteredCount)
})

const masteredPercent = computed(() => masteryProportions.value.masteredPct)

const prefersReducedMotion = (): boolean => {
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const displayedMasteredPercent = ref(masteredPercent.value)
let masteryRafId: number | null = null

watch(
  masteredPercent,
  (next, prev) => {
    if (masteryRafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(masteryRafId)
      masteryRafId = null
    }
    if (
      prev === undefined
      || next === prev
      || typeof window === 'undefined'
      || typeof requestAnimationFrame !== 'function'
      || prefersReducedMotion()
    ) {
      displayedMasteredPercent.value = next
      return
    }
    const startValue = displayedMasteredPercent.value
    const delta = next - startValue
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now()
    const duration = 220
    const tick = (now: number) => {
      const elapsed = Math.min(1, Math.max(0, (now - startTime) / duration))
      const eased = 1 - Math.pow(1 - elapsed, 3)
      displayedMasteredPercent.value = Math.round(startValue + delta * eased)
      if (elapsed < 1) {
        masteryRafId = requestAnimationFrame(tick)
        return
      }
      displayedMasteredPercent.value = next
      masteryRafId = null
    }
    masteryRafId = requestAnimationFrame(tick)
  },
)

const masteryBarTooltipText = computed(() =>
  t(
    {
      'zh-CN': '待学习 {pending}% · 复习中 {reviewing}% · 已掌握 {mastered}%',
      en: 'To learn {pending}% · Reviewing {reviewing}% · Mastered {mastered}%',
      ja: '未学習 {pending}% · 復習中 {reviewing}% · 習得済み {mastered}%',
    },
    {
      pending: masteryProportions.value.pendingPct,
      reviewing: masteryProportions.value.reviewingPct,
      mastered: masteryProportions.value.masteredPct,
    },
  ),
)

const totals = computed(() => (stats.value?.daily ?? []).reduce((result, day) => ({
  events: result.events + day.nonSkipReviewEventCount,
  activity: result.activity + day.nonSkipReviewEventCount + day.learningCompletionCount,
  blocks: result.blocks + day.distinctReviewedKnowledgeBlockCount,
  first: result.first + day.firstLearningKnowledgeBlockCount,
  subsequent: result.subsequent + day.subsequentReviewKnowledgeBlockCount,
  created: result.created + day.createdKnowledgeBlockCount,
  completedTasks: result.completedTasks + day.completedTaskCount,
  learningCompletions: result.learningCompletions + day.learningCompletionCount,
  studiedBlocks: result.studiedBlocks + day.distinctStudiedKnowledgeBlockCount,
}), { events: 0, activity: 0, blocks: 0, first: 0, subsequent: 0, created: 0, completedTasks: 0, learningCompletions: 0, studiedBlocks: 0 }))

const todayActivityCount = computed(() => {
  if (!stats.value || stats.value.daily.length === 0) return 0
  return dayActivityCount(stats.value.daily[stats.value.daily.length - 1])
})

const totalTasks = computed(() => {
  if (!stats.value) return 0
  const { todoTaskCount, inProgressTaskCount, doneTaskCount } = stats.value.overview
  return todoTaskCount + inProgressTaskCount + doneTaskCount
})

const taskCompletionRate = computed(() => {
  if (!totalTasks.value) return 0
  return Math.round((stats.value!.overview.doneTaskCount / totalTasks.value) * 100)
})

const taskRingDashOffset = computed(() => {
  return TASK_RING_CIRCUMFERENCE * (1 - taskCompletionRate.value / 100)
})

type DailyStatItem = NonNullable<typeof stats.value>['daily'][number]

interface ChartPoint {
  x: number
  y: number
  xPct: number
  yPct: number
  value: number
  day: DailyStatItem
}

function dayActivityCount(day: DailyStatItem): number {
  return day.nonSkipReviewEventCount + day.learningCompletionCount
}

const CHART_WIDTH = 600
const CHART_HEIGHT = 120
const CHART_PAD_X = 8
const CHART_PAD_TOP = 12
const CHART_PAD_BOTTOM = 10

function clampChartY(value: number): number {
  return Math.min(CHART_HEIGHT - CHART_PAD_BOTTOM, Math.max(CHART_PAD_TOP, value))
}

const chartGeometry = computed(() => {
  const daily = stats.value?.daily ?? []
  if (daily.length === 0) {
    return { points: [] as ChartPoint[], linePath: '', areaPath: '', maxVal: 0 }
  }

  const values = daily.map(dayActivityCount)
  const maxVal = Math.max(0, ...values)
  const scaleMax = Math.max(1, maxVal)
  const baselineY = CHART_HEIGHT - CHART_PAD_BOTTOM
  const plotHeight = baselineY - CHART_PAD_TOP
  const count = daily.length

  const points: ChartPoint[] = daily.map((day, index) => {
    const x = count === 1
      ? CHART_WIDTH / 2
      : CHART_PAD_X + (index / (count - 1)) * (CHART_WIDTH - 2 * CHART_PAD_X)
    const value = values[index]
    const y = value === 0 ? baselineY : clampChartY(baselineY - (value / scaleMax) * plotHeight)
    return {
      x,
      y,
      xPct: (x / CHART_WIDTH) * 100,
      yPct: (y / CHART_HEIGHT) * 100,
      value,
      day,
    }
  })

  if (points.length === 1) {
    const only = points[0]
    return {
      points,
      linePath: `M ${only.x.toFixed(1)} ${only.y.toFixed(1)}`,
      areaPath: '',
      maxVal,
    }
  }

  // Monotone cubic spline prevents curves from dipping below 0 or overshooting peaks
  const secants = points.slice(0, -1).map((point, index) => {
    const next = points[index + 1]
    return (next.y - point.y) / (next.x - point.x)
  })
  const tangents = points.map((_, index) => {
    if (index === 0) return secants[0]
    if (index === points.length - 1) return secants[secants.length - 1]
    const prevSlope = secants[index - 1]
    const nextSlope = secants[index]
    return prevSlope * nextSlope <= 0 ? 0 : (prevSlope + nextSlope) / 2
  })

  for (let index = 0; index < secants.length; index += 1) {
    const d = secants[index]
    if (Math.abs(d) < 1e-6) {
      tangents[index] = 0
      tangents[index + 1] = 0
      continue
    }
    const alpha = tangents[index] / d
    const beta = tangents[index + 1] / d
    const sumSq = alpha * alpha + beta * beta
    if (sumSq > 9) {
      const factor = 3 / Math.sqrt(sumSq)
      tangents[index] = factor * alpha * d
      tangents[index + 1] = factor * beta * d
    }
  }

  const lineParts = [`M ${points[0].x.toFixed(1)} ${points[0].y.toFixed(1)}`]
  for (let index = 0; index < points.length - 1; index += 1) {
    const curr = points[index]
    const next = points[index + 1]
    const dx = (next.x - curr.x) / 3
    const cp1x = curr.x + dx
    const cp1y = clampChartY(curr.y + dx * tangents[index])
    const cp2x = next.x - dx
    const cp2y = clampChartY(next.y - dx * tangents[index + 1])
    lineParts.push(
      `C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${next.x.toFixed(1)} ${next.y.toFixed(1)}`,
    )
  }

  const linePath = lineParts.join(' ')
  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${baselineY} L ${points[0].x.toFixed(1)} ${baselineY} Z`
  return { points, linePath, areaPath, maxVal }
})

const hoveredDayIndex = ref<number | null>(null)
const hoveredChartPoint = computed(() => {
  if (hoveredDayIndex.value === null) return null
  return chartGeometry.value.points[hoveredDayIndex.value] ?? null
})

function shouldShowChartPoint(point: ChartPoint, index: number): boolean {
  if (displayedDaysCount.value <= 7) return true
  return point.value > 0 || isDateToday(point.day.date) || hoveredDayIndex.value === index
}

function handleChartPointEnter(event: Event, index: number, day: DailyStatItem): void {
  hoveredDayIndex.value = index
  showZenTooltip(event, `day-${day.date}`, formatDayTooltip(day))
}

function handleChartPointLeave(): void {
  hoveredDayIndex.value = null
  hideZenTooltip()
}

function shortDate(value: string): string {
  return value.slice(5)
}

function shouldShowDateLabel(index: number, total: number): boolean {
  if (total <= 7) return true
  if (index === 0 || index === total - 1) return true
  return index % 6 === 0 && total - 1 - index >= 3
}

function formatDayTooltip(day: DailyStatItem): string {
  return t(
    {
      'zh-CN': '{date} · 复习 {reviews} 次 · 完成学习 {learned} 次',
      en: '{date} · Reviews {reviews} · Learned {learned}',
      ja: '{date} · 復習 {reviews} 回 · 学習完了 {learned} 回',
    },
    {
      date: day.date,
      reviews: day.nonSkipReviewEventCount,
      learned: day.learningCompletionCount,
    },
  )
}

function isDateToday(dateStr: string): boolean {
  if (!stats.value || stats.value.daily.length === 0) return false
  return dateStr === stats.value.daily[stats.value.daily.length - 1]?.date
}

function resolveFileFormatLabel(file: { type?: 'FILE' | 'TEXT' | 'URL'; fileType: string; name: string }): string {
  if (file.type === 'TEXT' || file.fileType === 'text/plain') return 'TEXT'
  if (file.type === 'URL' || file.fileType === 'text/html') return 'URL'
  const extMatch = file.name.trim().match(/\.([a-zA-Z0-9]{1,8})$/)
  if (extMatch?.[1]) return extMatch[1].toUpperCase().slice(0, 5)
  if (file.fileType === 'application/pdf') return 'PDF'
  return 'FILE'
}

function formatFileMeta(file: { fileSize?: number; updatedAt?: string; createdAt?: string }): string {
  const size = file.fileSize
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) {
    if (size < 1024) return `${size} B`
    if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`
    return `${(size / (1024 * 1024)).toFixed(1)} MB`
  }
  const timestamp = file.updatedAt || file.createdAt
  if (!timestamp) return ''
  const parsed = new Date(timestamp)
  if (Number.isNaN(parsed.getTime())) return ''
  return `${parsed.getMonth() + 1}/${parsed.getDate()}`
}

function taskMetaLabel(task: Task): string {
  if (isCompletedTask(task)) return ''
  if (task.status === 'learning') return t({ 'zh-CN': '进行中', en: 'In progress', ja: '進行中' })
  if (task.dueAt) {
    const due = new Date(task.dueAt)
    if (!Number.isNaN(due.getTime())) {
      return t({ 'zh-CN': '{date} 截止', en: 'Due {date}', ja: '期限 {date}' }, { date: `${due.getMonth() + 1}/${due.getDate()}` })
    }
  }
  if (task.startTime) return task.startTime
  return ''
}

const togglingTaskIds = ref(new Set<string>())

async function toggleSubjectTask(task: Task): Promise<void> {
  if (!task.id || togglingTaskIds.value.has(task.id) || isScheduledCompletionLocked(task, taskStore.currentNow)) return
  const loginGeneration = authStore.loginGeneration
  const targetSubjectId = props.subjectId
  taskActionError.value = null
  togglingTaskIds.value.add(task.id)
  const nextStatus = isCompletedTask(task)
    ? (task.scheduledAt ? 'scheduled' : 'pending')
    : 'completed'
  try {
    await taskStore.updateTaskStatus(task.id, nextStatus)
    if (!isComponentMounted || loginGeneration !== authStore.loginGeneration) return
    statsStore.invalidateSubjectStats(targetSubjectId)
  } catch (error) {
    if (isComponentMounted && loginGeneration === authStore.loginGeneration && props.subjectId === targetSubjectId) {
      taskActionError.value = error instanceof Error && error.message
        ? error.message
        : t({ 'zh-CN': '任务状态更新失败，请重试', en: 'Failed to update task status. Please try again.', ja: 'タスクの状態を更新できませんでした。もう一度お試しください。' })
    }
  } finally {
    togglingTaskIds.value.delete(task.id)
  }
}

function openSubjectFile(sourceId: string): void {
  if (props.embedded) {
    void router.push({
      path: `/subject/${encodeURIComponent(props.subjectId)}`,
      query: { sourceId },
    })
    return
  }
  emit('open-source', sourceId)
}

function openTimeline(): void {
  void router.push('/timeline')
}

interface ZenTooltipState {
  key: string
  text: string
  left: number
  top: number
  placement: 'top' | 'bottom'
}

const zenTooltip = ref<ZenTooltipState | null>(null)

function hideZenTooltip(): void {
  zenTooltip.value = null
}

function showZenTooltip(
  event: Event,
  key: string,
  text: string,
  preferredPlacement: 'top' | 'bottom' = 'top',
): void {
  const el = event.currentTarget as HTMLElement | null
  if (!el || typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') return
  const rect = el.getBoundingClientRect()
  const maxWidth = 260
  const halfWidth = maxWidth / 2
  const viewportWidth = window.innerWidth || 1280
  const clampedCenter = Math.min(
    Math.max(rect.left + rect.width / 2, halfWidth + 12),
    Math.max(halfWidth + 12, viewportWidth - halfWidth - 12),
  )
  const placement: 'top' | 'bottom' = preferredPlacement === 'top' && rect.top < 72 ? 'bottom' : preferredPlacement
  zenTooltip.value = {
    key,
    text,
    left: clampedCenter,
    top: placement === 'bottom' ? rect.bottom + 8 : rect.top - 8,
    placement,
  }
}

const zenTooltipStyle = computed(() => {
  if (!zenTooltip.value) return undefined
  return {
    left: `${zenTooltip.value.left}px`,
    top: `${zenTooltip.value.top}px`,
  }
})

async function hydrateLocalCollections(): Promise<void> {
  const userId = authStore.user?.id
  const deviceId = authStore.serverDeviceId
  const targetKey = accountKey()
  const targetGeneration = authStore.loginGeneration
  if (!authStore.isAuthenticated || !userId || !deviceId) {
    collectionState.value = null
    return
  }

  const seq = ++hydrateSequence
  isHydratingCollections.value = true
  try {
    const [sourcesResult, tasksResult] = await Promise.allSettled([
      sourceStore.refreshLocalProjection({ userId, serverDeviceId: deviceId }),
      (async () => {
        await taskStore.loadLocalTasks()
        if (typeof taskStore.recoverOverdueTasks === 'function') {
          await taskStore.recoverOverdueTasks()
        }
      })(),
    ])
    if (!isComponentMounted || seq !== hydrateSequence || accountKey() !== targetKey || authStore.loginGeneration !== targetGeneration) {
      return
    }
    const sourcesError = sourcesResult.status === 'rejected'
      ? (sourcesResult.reason instanceof Error && sourcesResult.reason.message
        ? sourcesResult.reason.message
        : t({ 'zh-CN': '学习资料加载失败', en: 'Failed to load study materials', ja: '学習資料を読み込めませんでした' }))
      : null
    const tasksError = tasksResult.status === 'rejected'
      ? (tasksResult.reason instanceof Error && tasksResult.reason.message
        ? tasksResult.reason.message
        : t({ 'zh-CN': '关联任务加载失败', en: 'Failed to load linked tasks', ja: '関連タスクを読み込めませんでした' }))
      : (taskStore.lastError || null)
    if (sourcesError || tasksError) {
      console.warn('[SubjectStatsPane] Local collection hydration error:', { sourcesError, tasksError })
    }
    collectionState.value = {
      accountKey: targetKey,
      loginGeneration: targetGeneration,
      sourcesReady: sourcesError === null,
      tasksReady: tasksError === null,
      sourcesError,
      tasksError,
    }
  } finally {
    if (seq === hydrateSequence) {
      isHydratingCollections.value = false
    }
  }
}

async function performReload(hydrateCollections = true): Promise<void> {
  const tasks: Promise<unknown>[] = [
    statsStore.loadSubjectStats(props.subjectId, { days: days.value, timeZone }),
  ]
  if (hydrateCollections) {
    tasks.unshift(hydrateLocalCollections())
  }
  await Promise.all(tasks)
}

async function reload(): Promise<void> {
  statsStore.invalidateSubjectStats(props.subjectId)
  await performReload(true)
}

defineExpose({ reload })

function accountKey(): string {
  return JSON.stringify([authStore.user?.id ?? null, authStore.serverDeviceId ?? null, authStore.sessionId ?? null])
}

function openReviews(state: 'learning' | 'due' | 'reviewing' | 'mastered'): void {
  const target = {
    path: `/subject/${encodeURIComponent(props.subjectId)}`,
    query: { view: 'review', reviewState: state },
  }
  if (props.embedded) {
    void router.push(target)
    return
  }
  void router.replace(target)
}

watch([
  () => props.subjectId,
  accountKey,
  () => authStore.loginGeneration,
], ([nextSubjectId, nextKey, nextGen], [prevSubjectId, prevKey, prevGen]) => {
  hideZenTooltip()
  hoveredDayIndex.value = null
  taskActionError.value = null
  if (nextSubjectId !== prevSubjectId || nextKey !== prevKey || nextGen !== prevGen) {
    lastValidStats.value = null
    lastValidStatsScope = null
  }
  if (nextKey !== prevKey || nextGen !== prevGen) {
    collectionState.value = null
  }
}, { flush: 'sync' })

watch([
  () => props.subjectId,
  days,
  () => authStore.user?.id,
  () => authStore.serverDeviceId,
  () => authStore.sessionId,
  () => authStore.loginGeneration,
], () => {
  void performReload(!hasCurrentSourcesScope.value || !hasCurrentTasksScope.value).catch(() => undefined)
}, { immediate: true })

watch([isSyncing, accountKey], ([syncing, identity], [previousSyncing, previousIdentity]) => {
  if (previousSyncing && !syncing && identity === previousIdentity) void reload().catch(() => undefined)
})

let stopProjectionSubscription: (() => void) | null = null
let dueRefreshTimer: number | null = null

const refreshStatsOnDueTick = () => {
  if (!isComponentMounted || !authStore.isAuthenticated) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  void reload().catch(() => undefined)
}

onMounted(() => {
  isComponentMounted = true
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('focus', refreshStatsOnDueTick)
    window.addEventListener('scroll', hideZenTooltip, true)
  }
  if (typeof window.setInterval === 'function') {
    dueRefreshTimer = window.setInterval(refreshStatsOnDueTick, 60_000)
  }
  stopProjectionSubscription = subscribeProjectionChange((change) => {
    if (!isComponentMounted || !authStore.isAuthenticated) return
    if (change.subjectId && change.subjectId !== props.subjectId) return
    if (
      change.resourceTypes.has('SOURCE')
      || change.resourceTypes.has('KNOWLEDGE_BLOCK')
      || change.resourceTypes.has('TASK')
      || change.resourceTypes.has('REVIEW_STATE')
      || change.resourceTypes.has('SUBJECT')
    ) {
      void reload().catch(() => undefined)
    }
  })
})
onUnmounted(() => {
  isComponentMounted = false
  if (dueRefreshTimer !== null && typeof window !== 'undefined' && typeof window.clearInterval === 'function') {
    window.clearInterval(dueRefreshTimer)
    dueRefreshTimer = null
  }
  if (masteryRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(masteryRafId)
    masteryRafId = null
  }
  hideZenTooltip()
  stopProjectionSubscription?.()
  stopProjectionSubscription = null
  if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
    window.removeEventListener('focus', refreshStatsOnDueTick)
    window.removeEventListener('scroll', hideZenTooltip, true)
  }
})
</script>

<style scoped>
.subject-stats {
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 28px 36px 48px;
  color: var(--ink-primary);
  background: var(--canvas-bg);
  box-sizing: border-box;

  --canvas-bg: #F7F6F3;
  --color-primary-accent: #6B7B5C;
  --color-primary-accent-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --review-bar-new-bg: #E5E3DB;
  --mastery-new-fill: #CFCBC0;
  --card-border-subtle: #ECEAE4;
  --control-border-muted: #98958B;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --due-accent: #A97B48;
  --due-tint: rgba(196, 154, 108, 0.14);
}

html.dark .subject-stats {
  --canvas-bg: #181816;
  --color-primary-accent: #8B9A6E;
  --color-primary-accent-hover: #9CAB80;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --review-bar-new-bg: rgba(255, 255, 255, 0.14);
  --mastery-new-fill: rgba(255, 255, 255, 0.24);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --control-border-muted: rgba(255, 255, 255, 0.34);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --due-accent: #D7AE7E;
  --due-tint: rgba(215, 174, 126, 0.16);
}

.subject-stats.is-embedded {
  height: auto;
  overflow: visible;
  padding: 0;
  background: transparent;
}

.subject-stats__container {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.subject-stats.is-embedded .subject-stats__container {
  max-width: none;
  gap: 28px;
}

/* Custom Light Tooltip */
.zen-light-tooltip {
  position: fixed;
  max-width: 260px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--surface-card);
  color: var(--ink-primary);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: normal;
  word-break: break-word;
  text-align: left;
  pointer-events: none;
  z-index: 70;
}

html.dark .zen-light-tooltip {
  background: #2C2B28;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
}

.zen-light-tooltip.is-top {
  transform: translate(-50%, -100%);
}

.zen-light-tooltip.is-bottom {
  transform: translate(-50%, 0);
}

/* 顶部标题栏 (Standalone) */
.subject-stats__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding-bottom: 2px;
}

.subject-stats__title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.subject-stats__title-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.subject-stats__title-row h2 {
  margin: 0;
  font-size: calc(24px + var(--ui-font-size-adjustment));
  font-weight: 600;
  letter-spacing: 0.015em;
  line-height: 1.25;
  color: var(--ink-primary);
}

.subject-stats__range-badge {
  font-size: 12px;
  font-weight: 500;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  padding: 2px 9px;
  border-radius: 6px;
}

/* 状态与通知 */
.subject-stats__notice {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  font-size: 13px;
  color: var(--ink-secondary);
}

.subject-stats__notice--error {
  border-color: rgba(209, 67, 67, 0.35);
  color: #B93838;
  background: var(--surface-card);
}

html.dark .subject-stats__notice--error {
  border-color: rgba(248, 113, 113, 0.32);
  color: #FCA5A5;
}

.subject-stats__notice--error button {
  margin-left: auto;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.subject-stats__spinner {
  width: 15px;
  height: 15px;
  border: 2px solid var(--card-border-subtle);
  border-top-color: var(--olive-accent);
  border-radius: 50%;
  animation: stats-spin 0.8s linear infinite;
}

@keyframes stats-spin {
  to { transform: rotate(360deg); }
}

.subject-stats__stage {
  display: flex;
  flex-direction: column;
  gap: 28px;
}

.subject-stats__section {
  display: flex;
  flex-direction: column;
}

/* 第一级：掌握度 Hero Card */
.subject-stats__hero-card {
  display: grid;
  grid-template-columns: 1.05fr 0.95fr;
  gap: 32px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 24px 28px;
  box-shadow: var(--card-shadow-minimal);
}

@media (max-width: 960px) {
  .subject-stats__hero-card {
    grid-template-columns: 1fr;
    gap: 18px;
    padding: 18px;
  }
}

.subject-stats__hero-mastery {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 18px;
  padding-right: 28px;
  border-right: 1px solid var(--hairline-divider);
}

@media (max-width: 960px) {
  .subject-stats__hero-mastery {
    padding-right: 0;
    border-right: none;
    border-bottom: 1px solid var(--hairline-divider);
    padding-bottom: 16px;
  }
}

.subject-stats__subject-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.subject-stats__subject-icon-box {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  flex-shrink: 0;
}

.subject-stats__subject-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
}

.subject-stats__subject-name {
  font-size: 15.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-stats__subject-meta {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
}

.subject-stats__card-eyebrow,
.subject-stats__card-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
  line-height: 1.3;
}

.subject-stats__mastery-display {
  display: flex;
  align-items: baseline;
  gap: 14px;
}

.subject-stats__mastery-val {
  font-size: 40px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
}

.subject-stats__mastery-val small {
  font-size: 17px;
  font-weight: 500;
  color: var(--ink-muted);
  margin-left: 2px;
}

.subject-stats__mastery-text-group {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.subject-stats__mastery-fraction {
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__mastery-fraction strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-text-emphasis);
}

.subject-stats__mastery-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.subject-stats__bar-track {
  display: flex;
  height: 6px;
  width: 100%;
  border-radius: 999px;
  overflow: hidden;
  background: var(--hairline-divider);
  outline: none;
}

.subject-stats__bar-seg {
  height: 100%;
  transition: width 0.36s cubic-bezier(0.22, 1, 0.36, 1);
}

.subject-stats__bar-seg--new { background: var(--mastery-new-fill); }
.subject-stats__bar-seg--due { background: #C49A6C; }
.subject-stats__bar-seg--mastered { background: var(--olive-accent); }

.subject-stats__bar-legend {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
  font-size: 11.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.subject-stats__legend-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
}

.subject-stats__legend-dot--new { background: var(--mastery-new-fill); }
.subject-stats__legend-dot--due { background: #C49A6C; }
.subject-stats__legend-dot--mastered { background: var(--olive-accent); }

/* 右侧行动列表 */
.subject-stats__hero-actions {
  display: flex;
  flex-direction: column;
  justify-content: center;
  min-width: 0;
}

.subject-stats__action-list {
  display: flex;
  flex-direction: column;
}

.subject-stats__action-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  padding: 12px 10px;
  border: none;
  border-bottom: 1px solid var(--hairline-divider);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  transition: background-color 0.15s ease;
}

.subject-stats__action-card:last-child {
  border-bottom: none;
}

.subject-stats__action-card:hover {
  background: rgba(0, 0, 0, 0.025);
}

html.dark .subject-stats__action-card:hover {
  background: rgba(255, 255, 255, 0.035);
}

.subject-stats__action-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.subject-stats__action-icon {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: var(--surface-subtle);
  color: var(--ink-secondary);
}

.subject-stats__action-icon--review {
  background: var(--due-tint);
  color: var(--due-accent);
}

.subject-stats__action-icon--mastered {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.subject-stats__action-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.subject-stats__action-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.subject-stats__action-title {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__action-tag {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__action-tag--urgent {
  background: var(--due-tint);
  color: var(--due-accent);
  font-weight: 600;
}

.subject-stats__action-right {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.subject-stats__action-count {
  font-size: 19px;
  font-weight: 600;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__action-chevron {
  color: var(--ink-muted);
  transition: color 0.15s ease, transform 0.15s ease;
}

.subject-stats__action-card:hover .subject-stats__action-chevron {
  color: var(--accent-text-emphasis);
  transform: translateX(2px);
}

.subject-stats__action-card--urgent:hover .subject-stats__action-chevron {
  color: var(--due-accent);
}

/* 第二级：学习走势折线图 */
.subject-stats__trend-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 24px 28px 22px;
  box-shadow: var(--card-shadow-minimal);
}

.subject-stats__trend-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.subject-stats__trend-title-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
  flex-wrap: wrap;
  min-width: 0;
}

.subject-stats__trend-summary {
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__range-toggle {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.subject-stats__range-btn {
  background: none;
  border: none;
  border-bottom: 1.5px solid transparent;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  padding: 2px 2px;
  cursor: pointer;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease;
  line-height: 1.3;
}

.subject-stats__range-btn:hover {
  color: var(--ink-primary);
}

.subject-stats__range-btn.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

.subject-stats__chart-shell {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.subject-stats__chart-body {
  display: flex;
  align-items: stretch;
  gap: 8px;
  height: 160px;
}

.subject-stats__y-axis {
  width: 24px;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  padding: 6px 0 5px;
  text-align: right;
  font-size: 10.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__plot-wrap {
  position: relative;
  flex: 1;
  min-width: 0;
  height: 100%;
}

.subject-stats__line-svg {
  display: block;
  width: 100%;
  height: 100%;
}

.subject-stats__grid-line {
  stroke: var(--hairline-divider);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.subject-stats__hover-line {
  stroke: rgba(107, 123, 92, 0.3);
  stroke-width: 1;
  stroke-dasharray: 2 2;
}

html.dark .subject-stats__hover-line {
  stroke: rgba(139, 154, 110, 0.35);
}

.subject-stats__chart-dot {
  position: absolute;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--surface-card);
  border: 2px solid var(--olive-accent);
  transform: translate(-50%, -50%);
  pointer-events: none;
  transition: top 0.32s cubic-bezier(0.22, 1, 0.36, 1), left 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.15s ease, background-color 0.15s ease;
}

.subject-stats__chart-dot.is-today {
  background: var(--olive-accent);
  border-color: var(--surface-card);
  box-shadow: 0 0 0 1.5px var(--olive-accent);
}

.subject-stats__chart-dot.is-active {
  background: var(--olive-accent);
  transform: translate(-50%, -50%) scale(1.35);
}

.subject-stats__hit-layer {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: stretch;
}

.subject-stats__hit-col {
  flex: 1;
  min-width: 0;
  outline: none;
  cursor: pointer;
}

.subject-stats__x-axis {
  position: relative;
  height: 18px;
  margin-left: 32px;
}

.subject-stats__x-label {
  position: absolute;
  top: 2px;
  transform: translateX(-50%);
  font-size: 11px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  line-height: 1.2;
}

.subject-stats__x-label.is-first {
  transform: translateX(0);
}

.subject-stats__x-label.is-last {
  transform: translateX(-100%);
}

.subject-stats__x-label.is-today {
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

/* 第三级：左下角资料卡片 + 右下角关联任务与总结 */
.subject-stats__support-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 26px;
  align-items: stretch;
}

@media (max-width: 960px) {
  .subject-stats__support-grid {
    grid-template-columns: 1fr;
  }
}

.subject-stats__support-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 22px 24px;
  box-shadow: var(--card-shadow-minimal);
  min-width: 0;
}

.subject-stats__support-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.subject-stats__support-title-group {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.subject-stats__support-title {
  font-size: 14px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__support-count,
.subject-stats__support-badge {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.subject-stats__inline-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: none;
  background: transparent;
  padding: 3px 6px;
  border-radius: 6px;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.subject-stats__inline-action:hover {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

/* 学习资料网格卡片 */
.subject-stats__file-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
  max-height: 240px;
  align-content: start;
  overflow-y: auto;
  padding-right: 2px;
}

@media (max-width: 680px) {
  .subject-stats__file-grid {
    grid-template-columns: 1fr;
  }
}

.subject-stats__file-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  padding: 13px 15px;
  border-radius: 10px;
  background: var(--surface-subtle);
  border: 1px solid transparent;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  min-width: 0;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.subject-stats__file-card:hover {
  background: var(--surface-card);
  border-color: rgba(107, 123, 92, 0.38);
}

html.dark .subject-stats__file-card:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(139, 154, 110, 0.42);
}

.subject-stats__file-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  width: 100%;
}

.subject-stats__file-ext {
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--ink-muted);
}

.subject-stats__file-status {
  font-size: 10.5px;
  font-weight: 500;
}

.subject-stats__file-status.is-processing {
  color: var(--accent-text-emphasis);
}

.subject-stats__file-status.is-failed {
  color: #D14343;
}

html.dark .subject-stats__file-status.is-failed {
  color: #F87171;
}

.subject-stats__file-name {
  width: 100%;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-stats__file-meta {
  font-size: 11px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__upload-dropcard {
  flex: 1;
  min-height: 120px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border-radius: 10px;
  border: 1px dashed var(--control-border-muted);
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.subject-stats__upload-dropcard:hover {
  border-color: var(--olive-accent);
  color: var(--accent-text-emphasis);
}

.subject-stats__card-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--due-tint);
  color: var(--due-accent);
  font-size: 12px;
}

.subject-stats__card-retry {
  border: 1px solid var(--due-accent);
  border-radius: 6px;
  background: transparent;
  padding: 3px 9px;
  color: var(--due-accent);
  font-size: 11.5px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  flex-shrink: 0;
}

.subject-stats__task-error {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--due-tint);
  color: var(--due-accent);
  font-size: 12px;
}

.subject-stats__card-empty {
  padding: 28px 0;
  text-align: center;
  font-size: 12.5px;
  color: var(--ink-muted);
}

/* 关联任务列表与总结 */
.subject-stats__task-head-right {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.subject-stats__ring-svg {
  width: 16px;
  height: 16px;
  transform: rotate(-90deg);
  flex-shrink: 0;
}

.subject-stats__ring-track {
  fill: none;
  stroke: var(--review-bar-new-bg);
  stroke-width: 2.2;
}

.subject-stats__ring-fill {
  fill: none;
  stroke: var(--olive-accent);
  stroke-width: 2.2;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.36s cubic-bezier(0.22, 1, 0.36, 1);
}

.subject-stats__task-summary-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  padding: 8px 12px;
  border-radius: 8px;
  background: var(--surface-subtle);
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-secondary);
  font-variant-numeric: tabular-nums;
}

.subject-stats__summary-dot {
  opacity: 0.45;
}

.subject-stats__task-list {
  display: flex;
  flex-direction: column;
  max-height: 220px;
  overflow-y: auto;
  padding-right: 2px;
}

.subject-stats__task-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 4px;
  border-bottom: 1px solid var(--hairline-divider);
  min-width: 0;
}

.subject-stats__task-row:last-child {
  border-bottom: none;
}

.subject-stats__task-check {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  border: 1.5px solid var(--control-border-muted);
  background: var(--surface-card);
  color: #FFFFFF;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  flex-shrink: 0;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.subject-stats__task-check:hover:not(:disabled) {
  border-color: var(--olive-accent);
}

.subject-stats__task-check.is-checked {
  background: var(--olive-solid-bg);
  border-color: var(--olive-solid-bg);
}

.subject-stats__task-check.is-locked {
  opacity: 0.65;
  cursor: default;
}

.subject-stats__task-title {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 400;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-stats__task-row.is-done .subject-stats__task-title {
  color: var(--ink-muted);
  text-decoration: line-through;
}

.subject-stats__task-meta {
  flex-shrink: 0;
  font-size: 11.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.subject-stats__task-meta.is-learning {
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

.subject-stats__task-meta.is-overdue {
  color: var(--due-accent);
  font-weight: 500;
}

.subject-stats__task-empty {
  flex: 1;
  min-height: 120px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.subject-stats__timeline-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: none;
  background: transparent;
  padding: 2px 6px;
  color: var(--accent-text-emphasis);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
}

.subject-stats__timeline-link:hover {
  text-decoration: underline;
}

@media (prefers-reduced-motion: reduce) {
  .subject-stats__bar-seg,
  .subject-stats__ring-fill,
  .subject-stats__chart-dot {
    transition: none;
  }
}
</style>
