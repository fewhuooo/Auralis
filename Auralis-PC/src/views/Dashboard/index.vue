<template>
  <div
    class="dashboard-container"
    :class="{ 'is-drag-over': pageDragDepth > 0 }"
    @dragenter="handlePageDragEnter"
    @dragover="handlePageDragOver"
    @dragleave="handlePageDragLeave"
    @drop="handlePageDrop"
  >
    <!-- Whole-Page File Drop Overlay -->
    <div v-if="pageDragDepth > 0" class="dashboard-drop-overlay" aria-live="polite">
      <div class="drop-overlay-card">
        <div class="drop-overlay-icon">
          <IconUpload :size="28" :stroke-width="1.8" />
        </div>
        <div class="drop-overlay-title">{{ t({ 'zh-CN': '松开即可导入学习资料', en: 'Drop files to import', ja: 'ドロップして学習資料を取り込む' }) }}</div>
        <div class="drop-overlay-sub">{{ t({ 'zh-CN': '支持 PDF / Word / PPT，多份文件将逐个确认归属学科', en: 'Supports PDF, Word, and PPT. Multiple files confirm subjects one by one.', ja: 'PDF / Word / PPT に対応。複数ファイルは1件ずつ科目を確認します。' }) }}</div>
      </div>
    </div>

    <!-- LEFT COLUMN (~55%): Today's Study Launchpad (Frameless Editorial Canvas) -->
    <main class="launchpad-column" @scroll.passive="hideZenTooltip">
      <!-- 1. Frameless Greeting & Light Auxiliary Metrics -->
      <header class="launchpad-hero">
        <div class="hero-top-row">
          <div class="hero-greeting-block">
            <h1 class="welcome-title">{{ greetingText }}</h1>
            <span class="hero-date-text">{{ todayDateChip }}</span>
          </div>
        </div>

        <div class="hero-metrics-strip">
          <div class="hero-metric-item">
            <span class="hero-metric-label">{{ t({ 'zh-CN': '今日排期', en: 'Scheduled', ja: '今日の予定' }) }}</span>
            <span class="hero-metric-value">{{ todayScheduledSummary.completed }}/{{ todayScheduledSummary.total }}</span>
          </div>
          <span class="hero-metric-sep" aria-hidden="true">/</span>
          <div class="hero-metric-item">
            <template v-if="totalDueReviewCount > 0">
              <span class="hero-metric-label">{{ t({ 'zh-CN': '待复习', en: 'Due reviews', ja: '要復習' }) }}</span>
              <span class="hero-metric-value">{{ totalDueReviewCount }}</span>
            </template>
            <span v-else class="hero-metric-label">{{ t({ 'zh-CN': '复习已清零', en: 'Reviews cleared', ja: '復習クリア' }) }}</span>
          </div>
          <template v-if="urgentDeadlineCount > 0">
            <span class="hero-metric-sep" aria-hidden="true">/</span>
            <div class="hero-metric-item">
              <span class="hero-metric-label">{{ t({ 'zh-CN': '临近截止', en: 'Upcoming DDL', ja: '期限間近' }) }}</span>
              <span class="hero-metric-value is-urgent">{{ urgentDeadlineCount }}</span>
            </div>
          </template>
          <span class="hero-metric-sep" aria-hidden="true">/</span>
          <div class="hero-metric-item">
            <span class="hero-metric-label">{{ t({ 'zh-CN': '今日专注', en: 'Focused today', ja: '今日の集中' }) }}</span>
            <span class="hero-metric-value">{{ todayFocusLabel }}</span>
          </div>
        </div>
      </header>

      <!-- 2. Quick Actions (Frameless Left) + Continue Studying (Stacked Wide Cards Right) -->
      <section class="launchpad-mid-row">
        <div class="quick-actions-col">
          <div class="quick-action-list" :aria-label="t({ 'zh-CN': '快捷操作', en: 'Quick actions', ja: 'クイック操作' })">
            <button
              type="button"
              class="quick-action-item is-primary"
              :aria-describedby="zenTooltip?.key === 'hero-import' ? 'dashboard-zen-tooltip' : undefined"
              @click="openQuickImportDialog"
              @mouseenter="showZenTooltip($event, 'hero-import', t({ 'zh-CN': '点击导入，或将 PDF / Word / PPT 直接拖入首页任意位置', en: 'Click or drop PDF, Word, or PPT files anywhere on this page', ja: 'クリック、または PDF / Word / PPT を画面にドラッグして取り込み' }), 'bottom')"
              @mouseleave="hideZenTooltip"
              @focus="showZenTooltip($event, 'hero-import', t({ 'zh-CN': '点击导入，或将 PDF / Word / PPT 直接拖入首页任意位置', en: 'Click or drop PDF, Word, or PPT files anywhere on this page', ja: 'クリック、または PDF / Word / PPT を画面にドラッグして取り込み' }), 'bottom')"
              @blur="hideZenTooltip"
            >
              <IconUpload :size="15" :stroke-width="1.9" />
              <span>{{ t({ 'zh-CN': '导入资料', en: 'Import file', ja: '資料を取り込む' }) }}</span>
            </button>
            <button type="button" class="quick-action-item" @click="openCreateTaskDialog">
              <IconPlus :size="15" :stroke-width="2" />
              <span>{{ t({ 'zh-CN': '速记待办', en: 'Quick to-do', ja: 'タスクを追加' }) }}</span>
            </button>
            <button
              type="button"
              class="quick-action-item"
              :class="{ 'is-focus-running': isPomodoroRunning }"
              @click="router.push('/pomodoro')"
            >
              <span v-if="isPomodoroRunning" class="live-focus-dot" aria-hidden="true"></span>
              <IconPlayerPlay v-else :size="14" :stroke-width="1.9" />
              <span>{{ isPomodoroRunning
                ? t({ 'zh-CN': '专注中', en: 'Focusing', ja: '集中中' })
                : t({ 'zh-CN': '立即专注', en: 'Focus now', ja: '今すぐ集中' }) }}</span>
            </button>
            <button type="button" class="quick-action-item" @click="router.push('/asset')">
              <IconDatabase :size="15" :stroke-width="1.9" />
              <span>{{ t({ 'zh-CN': '资料库', en: 'Library', ja: '資料ライブラリ' }) }}</span>
            </button>
          </div>
        </div>

        <div class="continue-learning-col">
          <div class="section-header-bar">
            <div class="section-title-wrap">
              <h2 class="section-heading">{{ t({ 'zh-CN': '继续学习', en: 'Continue studying', ja: '学習を続ける' }) }}</h2>
            </div>
          </div>

          <div v-if="isInitialLoading && subjectStore.subjects.length === 0" class="continue-loading-line" role="status">
            {{ t({ 'zh-CN': '正在加载学习动态…', en: 'Loading recent study activity…', ja: '学習履歴を読み込み中…' }) }}
          </div>
          <div v-else-if="subjectStore.subjects.length === 0" class="onboarding-guide">
            <p class="onboarding-lead">{{ t({ 'zh-CN': '三步开启你的今日学习空间：', en: 'Get started in three simple steps:', ja: '3ステップで学習スペースを始めましょう：' }) }}</p>
            <div class="onboarding-steps">
              <button type="button" class="onboarding-step" @click="router.push('/subjects')">
                <span class="step-index">01</span>
                <div class="step-copy">
                  <strong>{{ t({ 'zh-CN': '创建第一门学科', en: 'Create your first subject', ja: '最初の科目を作成' }) }}</strong>
                  <span>{{ t({ 'zh-CN': '按课程或备考目标整理资料与知识块', en: 'Organize materials and notes by course', ja: 'コース別に資料と知識を整理' }) }}</span>
                </div>
              </button>
              <button type="button" class="onboarding-step" @click="router.push('/subjects')">
                <span class="step-index">02</span>
                <div class="step-copy">
                  <strong>{{ t({ 'zh-CN': '导入学习资料', en: 'Import study materials', ja: '学習資料を取り込む' }) }}</strong>
                  <span>{{ t({ 'zh-CN': '拖入 PDF、PPT 或 Word 开启 AI 伴读', en: 'Drop PDF, PPT, or Word files to study with AI', ja: 'PDF・PPT・Word で AI 伴読を開始' }) }}</span>
                </div>
              </button>
              <button type="button" class="onboarding-step" @click="openCreateTaskDialog">
                <span class="step-index">03</span>
                <div class="step-copy">
                  <strong>{{ t({ 'zh-CN': '记录第一项任务', en: 'Add your first study task', ja: '最初のタスクを記録' }) }}</strong>
                  <span>{{ t({ 'zh-CN': '加入右侧待办，随时拖入时间线或开启专注', en: 'Keep your next focus block visible right here', ja: '右のリストから予定や集中タイマーへ連携' }) }}</span>
                </div>
              </button>
            </div>
          </div>
          <div v-else-if="continueItems.length > 0" class="continue-list">
            <button
              v-for="item in continueItems"
              :key="item.key"
              type="button"
              class="continue-item-card"
              :aria-describedby="zenTooltip?.key === `continue:${item.key}` ? 'dashboard-zen-tooltip' : undefined"
              @click="openContinueItem(item)"
              @mouseenter="splitContinueItemTitle(item.title, item.kind).baseTitle.length > 24 && showZenTooltip($event, `continue:${item.key}`, splitContinueItemTitle(item.title, item.kind).baseTitle)"
              @mouseleave="hideZenTooltip"
              @focus="splitContinueItemTitle(item.title, item.kind).baseTitle.length > 24 && showZenTooltip($event, `continue:${item.key}`, splitContinueItemTitle(item.title, item.kind).baseTitle)"
              @blur="hideZenTooltip"
            >
              <div class="continue-item-top">
                <span class="continue-ext-label">{{ splitContinueItemTitle(item.title, item.kind).badgeText }}</span>
                <span v-if="item.timestampMs > 0" class="continue-item-time">{{ formatRelativeMs(item.timestampMs) }}</span>
              </div>
              <div class="continue-item-title">{{ splitContinueItemTitle(item.title, item.kind).baseTitle }}</div>
              <div class="continue-item-meta">
                <template v-if="item.kind === 'file'">
                  {{ item.subjectName }}
                </template>
                <template v-else>
                  {{ t({ 'zh-CN': '{files} 份资料 · {blocks} 知识块', en: '{files} files · {blocks} blocks', ja: '資料 {files}件 · 知識 {blocks}件' }, { files: item.fileCount ?? 0, blocks: item.blockCount ?? 0 }) }}
                </template>
              </div>
            </button>
          </div>
          <div v-else class="continue-empty-line">
            <span>{{ t({ 'zh-CN': '打开任意学科资料后，这里会自动展示你的最近学习现场', en: 'Open any subject or file to resume quickly from here', ja: '科目や資料を開くと、ここに再開カードが表示されます' }) }}</span>
          </div>
        </div>
      </section>

      <!-- 3. Today's Due Reviews (Single Pure-White Rounded Panel List) -->
      <section class="review-launchpad-section">
        <div class="review-panel-header">
          <div class="section-title-wrap">
            <h2 class="section-heading">{{ t({ 'zh-CN': '今日待复习', en: 'Due for review today', ja: '今日の復習' }) }}</h2>
            <span v-if="totalDueOnlyCount > 0" class="section-count-text">
              {{ t({ 'zh-CN': '{count} 到期', en: '{count} due', ja: '期限 {count}' }, { count: totalDueOnlyCount }) }}
            </span>
            <span v-else-if="totalDueReviewCount > 0" class="section-count-text">
              {{ t({ 'zh-CN': '{count} 待学', en: '{count} new', ja: '未学習 {count}' }, { count: totalDueReviewCount }) }}
            </span>
          </div>
          <button type="button" class="section-link-btn" @click="router.push('/subjects')">
            <span>{{ t({ 'zh-CN': '学科大厅', en: 'Subjects', ja: '科目一覧' }) }}</span>
            <IconChevronRight :size="13" :stroke-width="2" />
          </button>
        </div>

        <div v-if="isLoadingDueReviews && reviewSubjects.length === 0" class="review-panel-empty" role="status">
          {{ t({ 'zh-CN': '正在汇总各学科到期复习…', en: 'Checking due reviews across subjects…', ja: '科目ごとの復習予定を確認中…' }) }}
        </div>
        <div v-else-if="reviewSubjects.length > 0" class="review-panel-list" @scroll.passive="hideZenTooltip">
          <template v-if="dueReviewSubjects.length > 0">
            <button
              v-for="item in dueReviewSubjects"
              :key="item.subjectId"
              type="button"
              class="review-subject-row"
              :aria-describedby="zenTooltip?.key === `review:${item.subjectId}` ? 'dashboard-zen-tooltip' : undefined"
              @click="openSubjectReview(item)"
              @mouseenter="item.subjectName.length > 14 && showZenTooltip($event, `review:${item.subjectId}`, item.subjectName)"
              @mouseleave="hideZenTooltip"
              @focus="item.subjectName.length > 14 && showZenTooltip($event, `review:${item.subjectId}`, item.subjectName)"
              @blur="hideZenTooltip"
            >
              <span class="review-subject-name">{{ item.subjectName }}</span>
              <span v-if="item.pendingLearningCount > 0" class="review-row-pending">
                {{ t({ 'zh-CN': '待学 {learn}', en: '{learn} new', ja: '未学習 {learn}' }, { learn: item.pendingLearningCount }) }}
              </span>
              <div class="review-ratio-track" aria-hidden="true">
                <span class="review-ratio-fill" :style="{ width: `${getReviewDueBarPercent(item)}%` }"></span>
              </div>
              <span class="review-row-due-count">{{ item.dueCount }}</span>
            </button>
          </template>
          <div v-else class="review-due-cleared-inline">
            <IconCircleCheck :size="15" :stroke-width="1.8" class="review-cleared-icon" />
            <span>{{ t({ 'zh-CN': '今日到期复习已清零', en: 'All due reviews cleared today', ja: '今日の期限切れ復習は完了しています' }) }}</span>
          </div>

          <div
            v-if="zeroDueReviewSubjects.length > 0"
            class="review-zero-due-group"
            :class="{ 'is-collapsed': !showZeroDueSubjects }"
          >
            <button
              type="button"
              class="review-zero-toggle-btn"
              :aria-expanded="showZeroDueSubjects"
              @click="showZeroDueSubjects = !showZeroDueSubjects"
            >
              <span class="review-zero-toggle-label">
                {{ t({ 'zh-CN': '暂无到期 · {count} 门待学', en: 'No due reviews · {count} to learn', ja: '期限なし · {count}科目未学習' }, { count: zeroDueReviewSubjects.length }) }}
              </span>
              <span class="review-zero-toggle-action">
                <span>{{ showZeroDueSubjects
                  ? t({ 'zh-CN': '收起', en: 'Collapse', ja: '閉じる' })
                  : t({ 'zh-CN': '展开', en: 'Expand', ja: '開く' }) }}</span>
                <IconChevronDown :size="13" :stroke-width="2" class="review-zero-toggle-chevron" :class="{ 'is-expanded': showZeroDueSubjects }" />
              </span>
            </button>
            <div v-if="showZeroDueSubjects" class="review-zero-due-list">
              <button
                v-for="item in zeroDueReviewSubjects"
                :key="item.subjectId"
                type="button"
                class="review-subject-row is-zero-due"
                :aria-describedby="zenTooltip?.key === `review:${item.subjectId}` ? 'dashboard-zen-tooltip' : undefined"
                @click="openSubjectReview(item)"
                @mouseenter="item.subjectName.length > 14 && showZenTooltip($event, `review:${item.subjectId}`, item.subjectName)"
                @mouseleave="hideZenTooltip"
                @focus="item.subjectName.length > 14 && showZenTooltip($event, `review:${item.subjectId}`, item.subjectName)"
                @blur="hideZenTooltip"
              >
                <span class="review-subject-name">{{ item.subjectName }}</span>
                <span v-if="item.pendingLearningCount > 0" class="review-row-pending">
                  {{ t({ 'zh-CN': '待学 {learn}', en: '{learn} new', ja: '未学習 {learn}' }, { learn: item.pendingLearningCount }) }}
                </span>
                <div class="review-ratio-track" aria-hidden="true">
                  <span class="review-ratio-fill" :style="{ width: `${getReviewDueBarPercent(item)}%` }"></span>
                </div>
                <span class="review-row-due-count is-zero">0</span>
              </button>
            </div>
          </div>
        </div>
        <div v-else class="review-panel-empty">
          <span class="review-cleared-content">
            <IconCircleCheck :size="15" :stroke-width="1.8" class="review-cleared-icon" />
            <span>{{ t({ 'zh-CN': '今日复习已清零，保持节奏', en: 'All reviews cleared for today', ja: '今日の復習はすべて完了しています' }) }}</span>
          </span>
        </div>
      </section>
    </main>

    <!-- RIGHT COLUMN (~45%): Read-Only Month/Day Schedule Showcase + To-Do Panel -->
    <div class="dashboard-right">
      <!-- Schedule Showcase (Month Default -> Click Day -> Day Detail, Read-Only) -->
      <section
        class="compact-timeline"
        :class="{
          'is-month-view': dashboardViewMode === 'month',
          'is-empty-day': dashboardViewMode === 'day' && dayScheduledTasks.length === 0,
        }"
      >
        <div class="timeline-header">
          <div class="timeline-header-left">
            <template v-if="dashboardViewMode === 'month'">
              <h3 class="timeline-title">{{ scheduleMonthHeading }}</h3>
              <div class="db-cal-nav">
                <button
                  type="button"
                  class="db-cal-nav-btn"
                  :aria-label="t({ 'zh-CN': '上一月', en: 'Previous month', ja: '前月' })"
                  @click="shiftScheduleMonth(-1)"
                >
                  <IconChevronLeft :size="13" />
                </button>
                <button type="button" class="db-today-btn" @click="resetToToday">
                  {{ t({ 'zh-CN': '今天', en: 'Today', ja: '今日' }) }}
                </button>
                <button
                  type="button"
                  class="db-cal-nav-btn"
                  :aria-label="t({ 'zh-CN': '下一月', en: 'Next month', ja: '翌月' })"
                  @click="shiftScheduleMonth(1)"
                >
                  <IconChevronRight :size="13" />
                </button>
              </div>
            </template>

            <template v-else>
              <button type="button" class="db-back-month-btn" @click="returnToDashboardMonthView">
                <IconChevronLeft :size="13" />
                <span>{{ t({ 'zh-CN': '月视图', en: 'Month', ja: '月' }) }}</span>
              </button>
              <h3 class="timeline-title">{{ selectedDayHeading }}</h3>
              <span v-if="isSelectedDayToday" class="db-day-today-tag">
                {{ t({ 'zh-CN': '今天', en: 'Today', ja: '今日' }) }}
              </span>
              <div class="db-cal-nav">
                <button
                  type="button"
                  class="db-cal-nav-btn"
                  :aria-label="t({ 'zh-CN': '前一天', en: 'Previous day', ja: '前日' })"
                  @click="shiftSelectedDay(-1)"
                >
                  <IconChevronLeft :size="13" />
                </button>
                <button
                  type="button"
                  class="db-cal-nav-btn"
                  :aria-label="t({ 'zh-CN': '后一天', en: 'Next day', ja: '翌日' })"
                  @click="shiftSelectedDay(1)"
                >
                  <IconChevronRight :size="13" />
                </button>
              </div>
            </template>
          </div>

          <div class="dashboard-time-actions">
            <div class="db-view-toggle">
              <button
                type="button"
                class="db-view-toggle-btn"
                :class="{ 'is-active': dashboardViewMode === 'month' }"
                @click="setDashboardViewMode('month')"
              >
                {{ t({ 'zh-CN': '月', en: 'Month', ja: '月' }) }}
              </button>
              <button
                type="button"
                class="db-view-toggle-btn"
                :class="{ 'is-active': dashboardViewMode === 'day' }"
                @click="setDashboardViewMode('day')"
              >
                {{ t({ 'zh-CN': '日', en: 'Day', ja: '日' }) }}
              </button>
            </div>
          </div>
        </div>

        <div class="timeline-mode-viewport">
          <Transition :name="`timeline-mode-slide-${viewModeSlideDirection}`" mode="out-in">
            <div v-if="dashboardViewMode === 'month'" key="month" class="timeline-month-mode-container">
              <TimelineMonthView
                :anchor-date="scheduleMonthAnchor"
                :selected-date-key="selectedDateKey"
                :current-now="taskStore.currentNow"
                :tasks="allTasks"
                :readonly="true"
                :compact="true"
                @select-day="openDashboardDayView"
              />
            </div>

            <div v-else key="day" class="timeline-day-mode-container">
              <div class="db-day-selector">
                <button
                  v-for="day in selectedWeekDays"
                  :key="day.dateKey"
                  type="button"
                  class="db-day-btn"
                  :class="{ 'is-active': selectedDateKey === day.dateKey, 'is-today': day.isToday }"
                  @click="openDashboardDayView(day.dateKey)"
                >
                  <span class="db-day-week">{{ formatTimelineDate(day.dateKey, { weekday: 'short' }) }}</span>
                  <span class="db-day-date-circle">
                    <span class="db-day-date">{{ day.dayNum }}</span>
                  </span>
                </button>
              </div>

              <div v-if="dayScheduledTasks.length === 0" class="empty-scheduled-inline">
                <span class="empty-scheduled-text">{{ t({ 'zh-CN': '当日暂无排期', en: 'No schedule for this day', ja: 'この日の予定はありません' }) }}</span>
                <span class="empty-scheduled-sep" aria-hidden="true">·</span>
                <button type="button" class="empty-scheduled-action" @click="openTimelineForSelectedDate">
                  {{ t({ 'zh-CN': '前往排期', en: 'Open schedule', ja: '予定を開く' }) }} ›
                </button>
              </div>

              <!-- Read-Only Day Tasks List -->
              <div v-else class="scheduled-task-viewport">
                <Transition :name="`timeline-slide-${timelineSlideDirection}`" mode="out-in">
                  <div :key="selectedDateKey" class="scheduled-task-list">
                    <div
                      v-for="task in dayScheduledTasks"
                      :key="task.id"
                      class="scheduled-task-card is-readonly"
                      :class="{
                        'is-completed': isCompletedScheduledTask(task),
                        'is-past': isScheduledTaskPast(task, taskStore.currentNow) && !isCompletedScheduledTask(task),
                      }"
                    >
                      <div class="scheduled-task-content">
                        <div class="scheduled-task-title">{{ formatTodoDisplayTitle(task.title, task.subject) }}</div>
                        <div class="scheduled-task-meta">
                          <span class="scheduled-task-time">
                            {{ formatTaskTimeRange(task) }}
                          </span>
                          <span v-if="overlappingDayTaskIds.has(task.id)" class="scheduled-overlap-tag">
                            {{ t({ 'zh-CN': '重叠', en: 'Overlap', ja: '重複' }) }}
                          </span>
                          <span v-if="isCompletedScheduledTask(task)" class="scheduled-done-tag">
                            {{ t({ 'zh-CN': '已完成', en: 'Done', ja: '完了' }) }}
                          </span>
                          <span v-if="task.location" class="scheduled-task-location">
                            <IconMapPin :size="11" />
                            <span>{{ task.location }}</span>
                          </span>
                          <span v-if="task.subject" class="scheduled-task-subject">{{ task.subject }}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </Transition>
              </div>
            </div>
          </Transition>
        </div>
      </section>

      <!-- Actionable Todo List (Single White Panel + Flat Hairline Rows) -->
      <section class="todo-section">
        <div class="todo-header">
          <div class="todo-title-group">
            <h3 class="todo-title">{{ t({ 'zh-CN': '待办清单', en: 'To-do list', ja: 'やることリスト' }) }}</h3>
            <span v-if="filteredPendingTasks.length > 0" class="todo-count-text">{{ filteredPendingTasks.length }}</span>
          </div>
          <button
            type="button"
            class="todo-jump-btn"
            @click="router.push('/timeline')"
            :aria-label="t({ 'zh-CN': '前往任务排期', en: 'Go to task scheduling', ja: 'タスクの予定を開く' })"
          >
            <span>{{ t({ 'zh-CN': '前往排期', en: 'Open schedule', ja: '予定を開く' }) }}</span>
            <IconChevronRight :size="12" :stroke-width="2" class="todo-jump-icon" />
          </button>
        </div>

        <div class="todo-list">
          <div
            v-for="task in filteredPendingTasks"
            :key="task.id"
            class="todo-item"
            :class="{ 'is-completed': isCompletedTask(task) }"
          >
            <input
              type="checkbox"
              :checked="isCompletedTask(task)"
              :disabled="savingTaskCompletions.has(task.id)"
              :aria-label="t({ 'zh-CN': '标记完成', en: 'Mark complete', ja: '完了にする' })"
              class="task-checkbox"
              @change="toggleTaskCompletion(task, $event)"
              @click.stop
            />
            <div class="todo-main" @click="openEditTaskDialog(task, $event.currentTarget as HTMLElement)">
              <span class="todo-name">{{ formatTodoDisplayTitle(task.title, task.subject) }}</span>
              <div v-if="task.location || task.dueAt || task.subject" class="todo-meta">
                <span v-if="task.location" class="todo-location">
                  <IconMapPin :size="11" />
                  <span>{{ task.location }}</span>
                </span>
                <span v-if="task.dueAt" class="todo-due-badge" :class="{ 'is-overdue': isTaskOverdue(task) }">
                  {{ formatTaskDue(task.dueAt) }}
                </span>
                <span v-if="task.subject" class="todo-subject">{{ task.subject }}</span>
              </div>
            </div>
            <div class="todo-item-actions">
              <button
                type="button"
                class="task-icon-btn is-focus"
                :aria-label="t({ 'zh-CN': '立即专注该任务', en: 'Focus on this task', ja: 'このタスクで集中' })"
                @click.stop="startFocusForTask(task)"
              >
                <IconPlayerPlay :size="12" :stroke-width="2.1" />
              </button>
              <button
                type="button"
                class="task-icon-btn"
                :aria-label="t({ 'zh-CN': '编辑任务', en: 'Edit task', ja: 'タスクを編集' })"
                @click.stop="openEditTaskDialog(task, $event.currentTarget as HTMLElement)"
              >
                <IconPencil :size="12" :stroke-width="2" />
              </button>
              <button
                type="button"
                class="task-icon-btn is-danger"
                :disabled="deletingTaskIds.has(task.id)"
                :aria-label="t({ 'zh-CN': '删除任务', en: 'Delete task', ja: 'タスクを削除' })"
                @click.stop="handleDeleteTask(task)"
              >
                <IconTrash :size="12" :stroke-width="2" />
              </button>
            </div>
          </div>
          <div v-if="filteredPendingTasks.length === 0" class="empty-pending">
            <span class="empty-pending-content">
              <IconCircleCheck :size="15" :stroke-width="1.8" class="empty-pending-icon" />
              {{ t({ 'zh-CN': '待办清单已清空', en: 'All tasks are complete', ja: 'すべてのタスクが完了しました' }) }}
            </span>
          </div>
        </div>
      </section>
    </div>

    <!-- Block Detail Modal (Preserved for SearchPalette ?openBlock & open-block-detail event) -->
    <KnowledgeBlockViewDialog
      v-model="blockDialogVisible"
      :block="selectedBlock"
    />

    <!-- Task Creation / Edit Popover (Left Launchpad Quick Task + Bottom Todo List) -->
    <TimelineEventPopover
      v-model="taskPopoverVisible"
      :mode="taskPopoverMode"
      :task="activePopoverTask"
      :anchor="taskPopoverAnchor"
      :default-scheduled="taskPopoverDefaultScheduled"
      :prefill-date-key="taskPopoverPrefillDateKey"
      :subjects="subjectOptions"
      :all-tasks="allTasks"
      :current-now="taskStore.currentNow"
      :saving="isSavingTaskPopover"
      @save="handleSavePopover"
      @toggle-complete="toggleTaskCompletion"
      @start-pomodoro="startFocusForTask"
      @delete="handlePopoverDeleteTask"
    />

    <!-- File Import Modal (Supports Sequential Drop Confirmation) -->
    <FileRegisterDialog
      v-model="showFileImportModal"
      :title="fileImportModalTitle"
      :initial-file="activeImportFile"
      :is-uploading="isImportingFile"
      :upload-progress="importProgress"
      :upload-stage="importStage"
      @submit="handleImportFileSubmit"
      @cancel="handleImportFileCancel"
    />
    <!-- Shared Light Tooltip (Viewport-Clamped, Outside Button Accessible Names) -->
    <div
      v-if="zenTooltip"
      id="dashboard-zen-tooltip"
      role="tooltip"
      class="zen-light-tooltip"
      :class="`is-${zenTooltip.placement}`"
      :style="zenTooltipStyle"
    >
      {{ zenTooltip.text }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { locale, t } from '@/i18n'
import { ref, computed, nextTick, onMounted, onUnmounted, onActivated, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { storeToRefs } from 'pinia'
import { ElNotification, ElMessageBox } from 'element-plus'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message-box.css'
import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
  IconCircleCheck,
  IconDatabase,
  IconMapPin,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconTrash,
  IconUpload,
} from '@tabler/icons-vue'

import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useTaskStore, type Task, type TaskPresentationStatus, DAY_CODES, getTodayDayCode } from '@/store/useTaskStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useReviewStore } from '@/store/useReviewStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useAssetStore } from '@/store/useAssetStore'
import type { KnowledgeBlockModel } from '@/services/domainMappers'
import type { SubjectDueSummaryCounts } from '@/services/localReviewService'
import {
  isCompletedScheduledTask,
  isCompletedTask,
  isScheduledCompletionLocked,
  isScheduledTaskPast,
  comparePendingTasks,
  parseDueTimestamp,
} from '@/services/taskViewRules'
import {
  dateKeyFromLocalDate,
  findOverlappingActiveTasks,
  formatMinutesAsClock,
  getWeekDays,
  parseDateKeyToLocalDate,
  timelineDateKey,
} from '@/services/taskSchedulePlanner'
import {
  RECENT_LEARNING_EVENT,
  readRecentLearningEntries,
  recordRecentFileVisit,
  resolveContinueLearningItems,
  type ContinueLearningCard,
  type RecentLearningEntry,
} from '@/services/recentLearningTracker'
import { validateUploadFile } from '@/utils/filePreview'
import TimelineMonthView from '@/components/timeline/TimelineMonthView.vue'
import TimelineEventPopover, {
  type PopoverAnchor,
  type PopoverSavePayload,
} from '@/components/timeline/TimelineEventPopover.vue'
import KnowledgeBlockViewDialog from '@/components/knowledge/KnowledgeBlockViewDialog.vue'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'

interface SubjectReviewSummaryItem {
  subjectId: string
  subjectName: string
  subjectIcon: string
  dueCount: number
  pendingLearningCount: number
  totalCount: number
}

const router = useRouter()
const route = useRoute()
const knowledgeStore = useKnowledgeStore()
const { recentBlocks } = storeToRefs(knowledgeStore)
const subjectStore = useSubjectStore()
const taskStore = useTaskStore()
const { pendingTasks, allTasks } = storeToRefs(taskStore)
const authStore = useAuthStore()
const sourceStore = useSourceStore()
const reviewStore = useReviewStore()
const pomodoroStore = usePomodoroStore()
const assetStore = useAssetStore()

const isInitialLoading = ref(false)

const dashboardViewMode = ref<'month' | 'day'>('month')
const scheduleMonthAnchor = ref<Date>(new Date(taskStore.currentNow.getTime()))
const selectedDateKey = ref<string>(dateKeyFromLocalDate(taskStore.currentNow))
const viewModeSlideDirection = ref<'forward' | 'backward'>('forward')
const timelineSlideDirection = ref<'forward' | 'backward'>('forward')

const isSelectedDayToday = computed(
  () => selectedDateKey.value === dateKeyFromLocalDate(taskStore.currentNow),
)

const selectedWeekDays = computed(() =>
  getWeekDays(
    parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow,
    taskStore.currentNow,
  ),
)

const scheduleMonthHeading = computed(() => {
  if (locale.value === 'en') {
    return new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(scheduleMonthAnchor.value)
  }
  return `${scheduleMonthAnchor.value.getFullYear()}年${scheduleMonthAnchor.value.getMonth() + 1}月`
})

const selectedDayHeading = computed(() => {
  const date = parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  }).format(date)
})

function formatTimelineDate(dateKey: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale.value, options).format(new Date(`${dateKey}T12:00:00`))
}

const resetToToday = () => {
  const now = taskStore.currentNow
  scheduleMonthAnchor.value = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0)
  selectedDateKey.value = dateKeyFromLocalDate(now)
  taskStore.setSelectedDay(getTodayDayCode())
}

const setDashboardViewMode = (mode: 'month' | 'day', shouldResetToToday = false) => {
  if (dashboardViewMode.value !== mode) {
    viewModeSlideDirection.value = mode === 'day' ? 'forward' : 'backward'
    dashboardViewMode.value = mode
  }
  if (shouldResetToToday) {
    resetToToday()
  }
}

const shiftScheduleMonth = (delta: number) => {
  const base = scheduleMonthAnchor.value
  scheduleMonthAnchor.value = new Date(base.getFullYear(), base.getMonth() + delta, 1, 12, 0, 0, 0)
}

const shiftSelectedDay = (delta: number) => {
  const base = parseDateKeyToLocalDate(selectedDateKey.value) ?? taskStore.currentNow
  const shifted = new Date(base.getFullYear(), base.getMonth(), base.getDate() + delta, 12, 0, 0, 0)
  timelineSlideDirection.value = delta >= 0 ? 'forward' : 'backward'
  selectedDateKey.value = dateKeyFromLocalDate(shifted)
  scheduleMonthAnchor.value = shifted
  taskStore.setSelectedDay(DAY_CODES[shifted.getDay()])
}

const openDashboardDayView = (dateKey: string) => {
  const parsed = parseDateKeyToLocalDate(dateKey)
  if (!parsed) return
  if (dateKey !== selectedDateKey.value) {
    timelineSlideDirection.value = dateKey >= selectedDateKey.value ? 'forward' : 'backward'
  }
  selectedDateKey.value = dateKey
  scheduleMonthAnchor.value = parsed
  taskStore.setSelectedDay(DAY_CODES[parsed.getDay()])
  setDashboardViewMode('day', false)
}

const returnToDashboardMonthView = () => {
  setDashboardViewMode('month', false)
}

const openTimelineForSelectedDate = () => {
  void router.push({
    path: '/timeline',
    query: dashboardViewMode.value === 'day'
      ? { date: selectedDateKey.value, view: 'day' }
      : { date: dateKeyFromLocalDate(scheduleMonthAnchor.value), view: 'month' },
  })
}

watch(
  () => route.path,
  (newPath) => {
    if (newPath === '/') {
      resetToToday()
      dashboardViewMode.value = 'month'
    }
  },
)

const getScheduledTasksForDateKey = (dateKey: string) => {
  return allTasks.value
    .filter((task) =>
      !task.deletedAt
      && task.status !== 'cancelled'
      && Boolean(task.scheduledAt)
      && timelineDateKey(task.scheduledAt) === dateKey,
    )
    .sort((left, right) => {
      const leftMs = left.scheduledAt ? Date.parse(left.scheduledAt) : 0
      const rightMs = right.scheduledAt ? Date.parse(right.scheduledAt) : 0
      return leftMs - rightMs || left.id.localeCompare(right.id)
    })
}

const getTaskTimeStr = (startTime?: string) => {
  if (!startTime) return ''
  return startTime.split(' ').pop() || startTime
}

const formatTaskTimeRange = (task: Task): string => {
  if (task.scheduledAt) {
    const start = new Date(task.scheduledAt)
    if (!Number.isNaN(start.getTime())) {
      const duration = Math.max(15, task.durationMinutes || 30)
      const startMins = start.getHours() * 60 + start.getMinutes()
      const endMins = Math.min(24 * 60, startMins + duration)
      return `${formatMinutesAsClock(startMins)}–${formatMinutesAsClock(endMins)}`
    }
  }
  return getTaskTimeStr(task.startTime)
}

const resolveGreetingName = (displayName?: string | null, rawUsername?: string | null): string => {
  const display = displayName?.trim() ?? ''
  if (display && !display.includes('@')) return display
  const uname = rawUsername?.trim() ?? ''
  if (uname && !uname.includes('@')) return uname
  return ''
}

const FILE_EXTENSION_SUFFIX_PATTERN = /\.(pdf|docx?|pptx?|md|txt|csv|xlsx?|png|jpe?g|webp)$/i

const splitContinueItemTitle = (
  title: string,
  kind: 'file' | 'subject',
): { baseTitle: string; badgeText: string } => {
  if (kind === 'subject') {
    return {
      baseTitle: title,
      badgeText: t({ 'zh-CN': '学科', en: 'SUBJECT', ja: '科目' }),
    }
  }
  const trimmed = title.trim()
  const match = FILE_EXTENSION_SUFFIX_PATTERN.exec(trimmed)
  if (match) {
    const baseTitle = trimmed.slice(0, match.index).trim()
    if (baseTitle) {
      return {
        baseTitle,
        badgeText: match[1].toUpperCase(),
      }
    }
  }
  return {
    baseTitle: title,
    badgeText: 'FILE',
  }
}

const formatTodoDisplayTitle = (title: string, subject?: string): string => {
  const trimmedTitle = title.trim()
  const trimmedSubject = subject?.trim() ?? ''
  if (!trimmedTitle || !trimmedSubject) return title
  const escaped = trimmedSubject.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const prefixPattern = new RegExp(`^(?:${escaped}\\s*[:：]|\\[\\s*${escaped}\\s*\\]|【\\s*${escaped}\\s*】)\\s*`)
  const stripped = trimmedTitle.replace(prefixPattern, '').trim()
  return stripped || title
}

const greetingName = computed(() => resolveGreetingName(authStore.user?.displayName, authStore.username))

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return t({ 'zh-CN': '夜深了', en: 'Hello', ja: 'こんばんは' })
  if (h < 12) return t({ 'zh-CN': '早上好', en: 'Good morning', ja: 'おはようございます' })
  if (h < 14) return t({ 'zh-CN': '中午好', en: 'Hello', ja: 'こんにちは' })
  if (h < 18) return t({ 'zh-CN': '下午好', en: 'Good afternoon', ja: 'こんにちは' })
  return t({ 'zh-CN': '晚上好', en: 'Good evening', ja: 'こんばんは' })
})

const greetingText = computed(() => (
  greetingName.value
    ? t({ 'zh-CN': '{greeting}，{name}', en: '{greeting}, {name}', ja: '{name}さん、{greeting}' }, { greeting: greeting.value, name: greetingName.value })
    : greeting.value
))

interface ZenTooltipState {
  key: string
  text: string
  left: number
  top: number
  placement: 'top' | 'bottom'
}

const zenTooltip = ref<ZenTooltipState | null>(null)

const hideZenTooltip = () => {
  zenTooltip.value = null
}

const showZenTooltip = (
  event: Event,
  key: string,
  text: string,
  preferredPlacement: 'top' | 'bottom' = 'top',
) => {
  const el = event.currentTarget as HTMLElement | null
  if (!el || typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') return
  const rect = el.getBoundingClientRect()
  const maxWidth = 250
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

const todayDateChip = computed(() => {
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    weekday: 'short',
  }).format(taskStore.currentNow)
})

// ===== Today's One-Line Brief Metrics =====
const todayScheduledSummary = computed(() => {
  const todayKey = dateKeyFromLocalDate(taskStore.currentNow)
  const todayTasks = allTasks.value.filter((task) => {
    if (!task.scheduledAt || task.status === 'cancelled') return false
    return timelineDateKey(task.scheduledAt) === todayKey
  })
  return {
    total: todayTasks.length,
    completed: todayTasks.filter((task) => isCompletedScheduledTask(task)).length,
  }
})

const urgentDeadlineCount = computed(() => {
  const nowMs = taskStore.currentNow.getTime()
  const horizonMs = nowMs + 48 * 3600_000
  return allTasks.value.filter((task) => {
    if (!task.dueAt || isCompletedTask(task) || task.status === 'cancelled') return false
    const dueMs = parseDueTimestamp(task.dueAt)
    return Number.isFinite(dueMs) && dueMs <= horizonMs
  }).length
})

const isPomodoroRunning = computed(() => Boolean(pomodoroStore.isRunning))

const todayFocusLabel = computed(() => {
  const persisted = Number(pomodoroStore.focusSecondsToday) || 0
  const activeElapsed = typeof pomodoroStore.getCurrentElapsedFocusSeconds === 'function'
    ? pomodoroStore.getCurrentElapsedFocusSeconds()
    : 0
  const totalMinutes = Math.floor((persisted + activeElapsed) / 60)
  if (totalMinutes <= 0) return '0m'
  if (totalMinutes < 60) return `${totalMinutes}m`
  return `${(totalMinutes / 60).toFixed(1)}h`
})

// ===== Today's Due Reviews (Generation-Fenced Local Projection) =====
const isLoadingDueReviews = ref(false)
const dueSummaryBySubjectId = ref<Record<string, SubjectDueSummaryCounts>>({})
let reviewSummaryGeneration = 0

const reviewSubjects = computed<SubjectReviewSummaryItem[]>(() => {
  const summaries: SubjectReviewSummaryItem[] = []
  for (const subject of subjectStore.subjects) {
    if (subject.deletedAt) continue
    const counts = dueSummaryBySubjectId.value[subject.id]
    if (!counts) continue
    const dueCount = counts.dueCount
    const pendingLearningCount = counts.pendingLearningCount
    const totalCount = dueCount + pendingLearningCount
    if (totalCount <= 0) continue
    summaries.push({
      subjectId: subject.id,
      subjectName: subject.name,
      subjectIcon: subject.icon,
      dueCount,
      pendingLearningCount,
      totalCount,
    })
  }
  summaries.sort((left, right) => {
    if (right.dueCount !== left.dueCount) return right.dueCount - left.dueCount
    if (right.pendingLearningCount !== left.pendingLearningCount) return right.pendingLearningCount - left.pendingLearningCount
    return left.subjectName.localeCompare(right.subjectName)
  })
  return summaries
})

const loadDueReviewsSummary = async (): Promise<void> => {
  const requestGen = ++reviewSummaryGeneration
  const loginGeneration = authStore.loginGeneration
  if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) {
    dueSummaryBySubjectId.value = {}
    isLoadingDueReviews.value = false
    return
  }
  if (typeof reviewStore.loadAllSubjectsDueSummary !== 'function') {
    dueSummaryBySubjectId.value = {}
    isLoadingDueReviews.value = false
    return
  }

  isLoadingDueReviews.value = true
  try {
    const summary = await reviewStore.loadAllSubjectsDueSummary()
    if (loginGeneration !== authStore.loginGeneration || requestGen !== reviewSummaryGeneration) return
    dueSummaryBySubjectId.value = summary
  } catch (error) {
    if (loginGeneration === authStore.loginGeneration && requestGen === reviewSummaryGeneration) {
      console.warn('[Dashboard] Failed to load due reviews summary', error)
    }
  } finally {
    if (loginGeneration === authStore.loginGeneration && requestGen === reviewSummaryGeneration) {
      isLoadingDueReviews.value = false
    }
  }
}

const totalDueReviewCount = computed(() => {
  return reviewSubjects.value.reduce((sum, item) => sum + item.totalCount, 0)
})

const showZeroDueSubjects = ref(false)
const dueReviewSubjects = computed(() => reviewSubjects.value.filter((item) => item.dueCount > 0))
const zeroDueReviewSubjects = computed(() => reviewSubjects.value.filter((item) => item.dueCount === 0))
const totalDueOnlyCount = computed(() => dueReviewSubjects.value.reduce((sum, item) => sum + item.dueCount, 0))

const getReviewDueBarPercent = (
  item: Pick<SubjectReviewSummaryItem, 'dueCount' | 'pendingLearningCount'>,
): number => {
  const total = item.dueCount + item.pendingLearningCount
  if (total <= 0 || item.dueCount <= 0) return 0
  if (item.pendingLearningCount <= 0) return 100
  return Math.min(94, Math.max(6, Math.round((item.dueCount / total) * 100)))
}

const openSubjectReview = (item: SubjectReviewSummaryItem) => {
  const reviewState = item.dueCount > 0 ? 'reviewing' : 'pending-learning'
  void router.push({
    path: `/subject/${encodeURIComponent(item.subjectId)}`,
    query: { view: 'review', reviewState },
  })
}

const handleLocalReviewUpdated = (event: Event) => {
  const detail = (event as CustomEvent<Record<string, unknown> | undefined>).detail
  if (detail && (detail.userId !== authStore.user?.id || detail.deviceId !== authStore.serverDeviceId || detail.sessionId !== authStore.sessionId)) {
    return
  }
  void loadDueReviewsSummary()
}

// ===== Continue Studying (Account-Scoped Recent Activity + Local Fallback) =====
const recentEntries = ref<RecentLearningEntry[]>([])

const refreshRecentEntries = () => {
  const scope = authStore.user?.id && authStore.serverDeviceId
    ? { userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
    : null
  recentEntries.value = readRecentLearningEntries(scope)
}

const handleRecentLearningUpdated = (event: Event) => {
  const detail = (event as CustomEvent<{ userId?: string; serverDeviceId?: string } | undefined>).detail
  if (detail && (detail.userId !== authStore.user?.id || detail.serverDeviceId !== authStore.serverDeviceId)) {
    return
  }
  refreshRecentEntries()
}

const continueItems = computed(() => {
  return resolveContinueLearningItems({
    entries: recentEntries.value,
    subjects: subjectStore.subjects,
    sources: sourceStore.sources ?? [],
    limit: 2,
  })
})

const openContinueItem = (item: ContinueLearningCard) => {
  const path = `/subject/${encodeURIComponent(item.subjectId)}`
  if (item.kind === 'file' && item.sourceId) {
    void router.push({ path, query: { sourceId: item.sourceId } })
    return
  }
  void router.push(path)
}

const formatRelativeMs = (timestampMs: number): string => {
  if (!timestampMs) return ''
  const diffMins = Math.max(0, Math.floor((Date.now() - timestampMs) / 60_000))
  if (diffMins < 1) return t({ 'zh-CN': '刚刚', en: 'Just now', ja: 'たった今' })
  if (diffMins < 60) return t({ 'zh-CN': '{count} 分钟前', en: '{count}m ago', ja: '{count}分前' }, { count: diffMins })
  const hours = Math.floor(diffMins / 60)
  if (hours < 24) return t({ 'zh-CN': '{count} 小时前', en: '{count}h ago', ja: '{count}時間前' }, { count: hours })
  return t({ 'zh-CN': '{count} 天前', en: '{count}d ago', ja: '{count}日前' }, { count: Math.floor(hours / 24) })
}

// ===== Quick File Import & Whole-Page Drag-and-Drop =====
const pageDragDepth = ref(0)
const showFileImportModal = ref(false)
const importFileQueue = ref<File[]>([])
const activeImportFile = ref<File | null>(null)
const importTotalCount = ref(0)
const importCurrentIndex = ref(0)
const isImportingFile = ref(false)
const importProgress = ref(0)
const importStage = ref('')

const fileImportModalTitle = computed(() => {
  if (importTotalCount.value > 1) {
    return t(
      { 'zh-CN': '导入学习资料 ({current}/{total})', en: 'Import study file ({current}/{total})', ja: '資料を取り込む ({current}/{total})' },
      { current: importCurrentIndex.value, total: importTotalCount.value },
    )
  }
  return t({ 'zh-CN': '导入学习资料', en: 'Import study file', ja: '資料を取り込む' })
})

const hasDraggedFiles = (event: DragEvent): boolean => {
  const types = event.dataTransfer?.types
  return Boolean(types && Array.from(types).includes('Files'))
}

const handlePageDragEnter = (event: DragEvent) => {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  pageDragDepth.value += 1
}

const handlePageDragOver = (event: DragEvent) => {
  if (!hasDraggedFiles(event)) return
  event.preventDefault()
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
}

const handlePageDragLeave = (event: DragEvent) => {
  if (!hasDraggedFiles(event) && pageDragDepth.value <= 0) return
  pageDragDepth.value = Math.max(0, pageDragDepth.value - 1)
}

const ensureSubjectBeforeImport = (): boolean => {
  if (subjectStore.subjects.length > 0) return true
  ElNotification({
    title: t({ 'zh-CN': '请先创建学科', en: 'Create a subject first', ja: '先に科目を作成してください' }),
    message: t({ 'zh-CN': '导入资料需要归属到对应学科空间，请先在学科大厅创建学科。', en: 'Files must be linked to a subject. Create one in Subjects first.', ja: '資料を取り込むには科目の選択が必要です。先に科目を作成してください。' }),
    type: 'warning',
    position: 'top-right',
  })
  return false
}

const startSequentialFileImport = (files: File[]) => {
  if (!files.length || !ensureSubjectBeforeImport()) return
  importFileQueue.value = [...files]
  importTotalCount.value = files.length
  importCurrentIndex.value = 1
  activeImportFile.value = files[0]
  importProgress.value = 0
  importStage.value = ''
  showFileImportModal.value = true
}

const openQuickImportDialog = () => {
  if (!ensureSubjectBeforeImport()) return
  importFileQueue.value = []
  importTotalCount.value = 1
  importCurrentIndex.value = 1
  activeImportFile.value = null
  importProgress.value = 0
  importStage.value = ''
  showFileImportModal.value = true
}

const handlePageDrop = (event: DragEvent) => {
  const hadFiles = hasDraggedFiles(event)
  pageDragDepth.value = 0
  if (!hadFiles) return
  event.preventDefault()
  if (isImportingFile.value || showFileImportModal.value) return

  const droppedFiles = Array.from(event.dataTransfer?.files ?? [])
  if (droppedFiles.length === 0 || !ensureSubjectBeforeImport()) return

  const validFiles: File[] = []
  const rejectedMessages: string[] = []
  for (const file of droppedFiles) {
    try {
      validateUploadFile(file)
      validFiles.push(file)
    } catch (error: unknown) {
      const reason = error instanceof Error ? error.message : t({ 'zh-CN': '文件格式或大小不支持', en: 'Unsupported file type or size', ja: 'ファイル形式またはサイズに対応していません' })
      rejectedMessages.push(`${file.name}: ${reason}`)
    }
  }

  if (rejectedMessages.length > 0) {
    ElNotification({
      title: t({ 'zh-CN': '部分文件无法导入', en: 'Some files could not be imported', ja: '一部のファイルを取り込めませんでした' }),
      message: rejectedMessages.slice(0, 2).join('；'),
      type: 'warning',
      position: 'top-right',
    })
  }
  if (validFiles.length > 0) {
    startSequentialFileImport(validFiles)
  }
}

const resetImportQueueState = () => {
  importFileQueue.value = []
  activeImportFile.value = null
  importTotalCount.value = 0
  importCurrentIndex.value = 0
  importProgress.value = 0
  importStage.value = ''
}

const handleImportFileCancel = () => {
  if (isImportingFile.value) return
  resetImportQueueState()
}

let importAttemptGeneration = 0

const handleImportFileSubmit = async (payload: { file: File; name: string; subjectId: string }) => {
  if (isImportingFile.value) return
  const loginGeneration = authStore.loginGeneration
  const attemptGen = ++importAttemptGeneration
  try {
    validateUploadFile(payload.file)
  } catch (error: unknown) {
    ElNotification({
      title: t({ 'zh-CN': '文件校验失败', en: 'File validation failed', ja: 'ファイル検証に失敗しました' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '请检查文件格式与大小', en: 'Check file format and size', ja: 'ファイル形式とサイズを確認してください' }),
      type: 'error',
      position: 'top-right',
    })
    return
  }

  isImportingFile.value = true
  importProgress.value = 5
  importStage.value = t({ 'zh-CN': '正在保存本地文件…', en: 'Saving local file…', ja: 'ローカルファイルを保存中…' })
  try {
    const asset = await assetStore.upload(payload.file, (percent, stage) => {
      if (loginGeneration !== authStore.loginGeneration) return
      importProgress.value = percent < 100 ? Math.round(percent * 0.7) : 70
      importStage.value = stage
    })
    if (loginGeneration !== authStore.loginGeneration) {
      showFileImportModal.value = false
      resetImportQueueState()
      return
    }

    importProgress.value = 80
    importStage.value = t({ 'zh-CN': '正在关联学科资料…', en: 'Linking file to subject…', ja: '科目に関連付け中…' })
    const sourceId = await sourceStore.createFileSource(
      payload.subjectId,
      payload.name,
      asset.id,
      '[]',
      asset.sizeBytes,
    )
    if (loginGeneration !== authStore.loginGeneration) {
      showFileImportModal.value = false
      resetImportQueueState()
      return
    }

    const scope = authStore.user?.id && authStore.serverDeviceId
      ? { userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
      : null
    recordRecentFileVisit(scope, payload.subjectId, sourceId)
    refreshRecentEntries()

    importProgress.value = 95
    importStage.value = t({ 'zh-CN': '正在刷新资料列表…', en: 'Refreshing library…', ja: '資料一覧を更新中…' })
    await sourceStore.loadSources().catch(() => undefined)
    if (loginGeneration !== authStore.loginGeneration) {
      showFileImportModal.value = false
      resetImportQueueState()
      return
    }

    importProgress.value = 100
    importStage.value = t({ 'zh-CN': '导入完成', en: 'Import complete', ja: '取り込み完了' })
    ElNotification({
      title: t({ 'zh-CN': '已导入资料', en: 'File imported', ja: '資料を取り込みました' }),
      message: t({ 'zh-CN': '「{name}」已归档至所选学科。', en: '“{name}” has been added to the subject.', ja: '「{name}」を科目に追加しました。' }, { name: payload.name }),
      type: 'success',
      position: 'top-right',
    })

    const remainingQueue = importFileQueue.value.slice(1)
    showFileImportModal.value = false
    if (remainingQueue.length > 0) {
      await nextTick()
      if (loginGeneration !== authStore.loginGeneration) {
        showFileImportModal.value = false
        resetImportQueueState()
        return
      }
      importFileQueue.value = remainingQueue
      importCurrentIndex.value += 1
      activeImportFile.value = remainingQueue[0]
      importProgress.value = 0
      importStage.value = ''
      showFileImportModal.value = true
    } else {
      resetImportQueueState()
    }
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) {
      showFileImportModal.value = false
      resetImportQueueState()
      return
    }
    console.error('导入资料失败', error)
    importProgress.value = 0
    importStage.value = ''
    ElNotification({
      title: t({ 'zh-CN': '导入资料失败', en: 'Could not import file', ja: '資料を取り込めませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '导入失败，请重试', en: 'Import failed. Try again.', ja: '取り込みに失敗しました。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (attemptGen === importAttemptGeneration) {
      isImportingFile.value = false
    }
  }
}

// ===== Task Helpers, Create, Edit, Delete & Pomodoro Launch =====
const isTaskOverdue = (task: Task): boolean => {
  if (!task.dueAt) return false
  const due = parseDueTimestamp(task.dueAt)
  return Number.isFinite(due) && due < taskStore.currentNow.getTime()
}

const formatTaskDue = (dueAt?: string): string => {
  if (!dueAt) return ''
  const d = new Date(dueAt)
  if (Number.isNaN(d.getTime())) return ''
  return t({ 'zh-CN': '{date} 截止', en: 'Due {date}', ja: '期限 {date}' }, { date: new Intl.DateTimeFormat(locale.value, { month: 'numeric', day: 'numeric' }).format(d) })
}

const taskPopoverVisible = ref(false)
const taskPopoverMode = ref<'create' | 'edit'>('create')
const taskPopoverAnchor = ref<PopoverAnchor | null>(null)
const taskPopoverDefaultScheduled = ref(false)
const taskPopoverPrefillDateKey = ref<string | undefined>(undefined)
const editingTask = ref<Task | null>(null)
const isSavingTaskPopover = ref(false)

const subjectOptions = computed(() =>
  subjectStore.subjects
    .filter((subj) => !subj.deletedAt)
    .map((subj) => ({ id: subj.id, name: subj.name })),
)

const activePopoverTask = computed(() => {
  const id = editingTask.value?.id
  if (!id) return editingTask.value
  return allTasks.value.find((candidate) => candidate.id === id) ?? editingTask.value
})

const resolvePopoverAnchor = (event?: Event): PopoverAnchor | null => {
  const el = event?.currentTarget
  if (!el || typeof (el as HTMLElement).getBoundingClientRect !== 'function') return null
  const rect = (el as HTMLElement).getBoundingClientRect()
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    placement: 'left',
  }
}

const openCreateTaskDialog = (event?: Event) => {
  editingTask.value = null
  taskPopoverMode.value = 'create'
  taskPopoverDefaultScheduled.value = false
  taskPopoverPrefillDateKey.value = undefined
  taskPopoverAnchor.value = resolvePopoverAnchor(event)
  taskPopoverVisible.value = true
}

const openEditTaskDialog = (task: Task, anchorTarget?: HTMLElement | null) => {
  editingTask.value = task
  taskPopoverMode.value = 'edit'
  taskPopoverDefaultScheduled.value = Boolean(task.scheduledAt)
  taskPopoverPrefillDateKey.value = undefined
  if (anchorTarget && typeof anchorTarget.getBoundingClientRect === 'function') {
    const rect = anchorTarget.getBoundingClientRect()
    taskPopoverAnchor.value = {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      placement: 'left',
    }
  } else {
    taskPopoverAnchor.value = null
  }
  taskPopoverVisible.value = true
}

const handleAddTask = async (taskData: {
  title: string
  description?: string
  subjectId?: string | null
  location?: string | null
  scheduledAt?: string | null
  durationMinutes?: number
  dueAt?: string
}) => {
  await taskStore.addTask({
    title: taskData.title,
    description: taskData.description || '',
    subjectId: taskData.subjectId ?? undefined,
    location: taskData.location ?? undefined,
    scheduledAt: taskData.scheduledAt ?? undefined,
    durationMinutes: taskData.durationMinutes || 60,
    dueAt: taskData.dueAt,
  })
}

const handleSavePopover = async (payload: PopoverSavePayload) => {
  if (isSavingTaskPopover.value || !taskPopoverVisible.value) return
  const loginGeneration = authStore.loginGeneration
  isSavingTaskPopover.value = true
  try {
    if (payload.mode === 'create') {
      await handleAddTask({
        title: payload.title,
        description: payload.description,
        subjectId: payload.subjectId,
        location: payload.location,
        scheduledAt: payload.scheduledAt,
        durationMinutes: payload.durationMinutes,
        dueAt: payload.dueAt ?? undefined,
      })
      if (loginGeneration !== authStore.loginGeneration) return
      taskPopoverVisible.value = false
      ElNotification({
        title: t({ 'zh-CN': '🎯 任务已创建', en: '🎯 Task created', ja: '🎯 タスクを作成しました' }),
        message: payload.title,
        type: 'success',
        position: 'top-right',
        duration: 2200,
      })
      return
    }

    const targetId = payload.taskId ?? editingTask.value?.id
    if (!targetId) return
    await taskStore.updateTaskDetails(targetId, {
      title: payload.title,
      description: payload.description,
      subjectId: payload.subjectId,
      location: payload.location,
      dueAt: payload.dueAt,
      ...(payload.scheduleChanged
        ? {
            scheduledAt: payload.scheduledAt,
            durationMinutes: payload.durationMinutes,
          }
        : {}),
    })
    if (loginGeneration !== authStore.loginGeneration) return
    taskPopoverVisible.value = false
    editingTask.value = null
    ElNotification({
      title: t({ 'zh-CN': '任务已更新', en: 'Task updated', ja: 'タスクを更新しました' }),
      message: payload.title,
      type: 'success',
      position: 'top-right',
      duration: 2200,
    })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    console.error('保存任务失败', error)
    ElNotification({
      title: t({ 'zh-CN': '保存失败', en: 'Save failed', ja: '保存に失敗しました' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '任务保存失败，请重试', en: 'Could not save the task. Try again.', ja: 'タスクを保存できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    isSavingTaskPopover.value = false
  }
}

const filteredPendingTasks = computed(() => {
  return [...pendingTasks.value].sort(comparePendingTasks)
})

const dayScheduledTasks = computed(() => getScheduledTasksForDateKey(selectedDateKey.value))

const overlappingDayTaskIds = computed(() => {
  const active = dayScheduledTasks.value.filter((task) => task.status !== 'cancelled' && task.scheduledAt)
  const ids = new Set<string>()
  for (const task of active) {
    const overlaps = findOverlappingActiveTasks(
      active,
      task.scheduledAt!,
      Math.max(15, task.durationMinutes || 30),
      task.id,
    )
    if (overlaps.length > 0) ids.add(task.id)
  }
  return ids
})

const deletingTaskIds = ref(new Set<string>())

const handlePopoverDeleteTask = async (task: Task) => {
  if (!task.id || deletingTaskIds.value.has(task.id)) return
  const loginGeneration = authStore.loginGeneration
  deletingTaskIds.value.add(task.id)
  try {
    await taskStore.deleteTask(task.id)
    if (loginGeneration !== authStore.loginGeneration) return
    if (editingTask.value?.id === task.id) {
      taskPopoverVisible.value = false
      editingTask.value = null
    }
    ElNotification({
      title: t({ 'zh-CN': '任务已删除', en: 'Task deleted', ja: 'タスクを削除しました' }),
      type: 'success',
      position: 'top-right',
      duration: 2000,
    })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    ElNotification({
      title: t({ 'zh-CN': '删除任务失败', en: 'Could not delete task', ja: 'タスクを削除できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '任务删除失败，请重试', en: 'Could not delete task. Try again.', ja: 'タスクを削除できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    deletingTaskIds.value.delete(task.id)
  }
}

const handleDeleteTask = async (task: Task) => {
  if (!task.id || deletingTaskIds.value.has(task.id)) return
  const loginGeneration = authStore.loginGeneration
  deletingTaskIds.value.add(task.id)
  try {
    await ElMessageBox.confirm(
      t({ 'zh-CN': '确认删除待办任务“{name}”吗？此操作无法撤销。', en: 'Delete task “{name}”? This cannot be undone.', ja: 'タスク「{name}」を削除しますか？この操作は取り消せません。' }, { name: task.title }),
      t({ 'zh-CN': '删除任务', en: 'Delete task', ja: 'タスクを削除' }),
      {
        confirmButtonText: t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }),
        cancelButtonText: t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }),
        type: 'warning',
      },
    )
    if (loginGeneration !== authStore.loginGeneration) return
    await taskStore.deleteTask(task.id)
    if (loginGeneration !== authStore.loginGeneration) return
    ElNotification({
      title: t({ 'zh-CN': '任务已删除', en: 'Task deleted', ja: 'タスクを削除しました' }),
      type: 'success',
      position: 'top-right',
      duration: 2000,
    })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration || error === 'cancel' || error === 'close') return
    console.error('删除任务失败', error)
    ElNotification({
      title: t({ 'zh-CN': '删除任务失败', en: 'Could not delete task', ja: 'タスクを削除できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '任务删除失败，请重试', en: 'Could not delete task. Try again.', ja: 'タスクを削除できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    deletingTaskIds.value.delete(task.id)
  }
}

const startFocusForTask = (task: Task) => {
  if (!task.id) return
  taskPopoverVisible.value = false
  void router.push({ path: '/pomodoro', query: { taskId: task.id } })
}

// ===== Block Detail (SearchPalette Integration) =====
const blockDialogVisible = ref(false)
const selectedBlock = ref<KnowledgeBlockModel | null>(null)

const openBlockDetail = (block: KnowledgeBlockModel) => {
  selectedBlock.value = block
  blockDialogVisible.value = true
}

const handleOpenBlockDetailEvent = (event: Event) => {
  const detail: unknown = (event as CustomEvent<unknown>).detail
  if (!detail || typeof detail !== 'object') return
  const candidate = detail as KnowledgeBlockModel
  if (typeof candidate.id !== 'string') return
  openBlockDetail(candidate)
}

let routeBlockIntentGeneration = 0
watch(
  () => route.query.openBlock,
  async (value) => {
    const blockId = typeof value === 'string' ? value.trim() : ''
    if (!blockId) return
    const generation = ++routeBlockIntentGeneration
    const loginGeneration = authStore.loginGeneration
    try {
      await knowledgeStore.loadLocalBlocks()
    } catch (error) {
      console.warn('[Dashboard] Could not load the requested knowledge block', error)
      return
    }
    if (loginGeneration !== authStore.loginGeneration || generation !== routeBlockIntentGeneration || route.query.openBlock !== blockId) return
    const block = recentBlocks.value.find((candidate) => candidate.id === blockId)
    if (block) openBlockDetail(block)
    const query = { ...route.query }
    delete query.openBlock
    await router.replace({ path: route.path, query, hash: route.hash })
  },
  { immediate: true },
)

onUnmounted(() => {
  hideZenTooltip()
  window.removeEventListener('open-block-detail', handleOpenBlockDetailEvent)
  window.removeEventListener('auralis-review-local-updated', handleLocalReviewUpdated)
  window.removeEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
})

const savingTaskCompletions = ref(new Set<string>())

const isTaskChecked = (target: Task): boolean => (
  target.scheduledAt ? isCompletedScheduledTask(target) : isCompletedTask(target)
)

const toggleTaskCompletion = async (task: Task, event?: Event) => {
  const checkbox = event?.currentTarget as HTMLInputElement | null | undefined
  const loginGeneration = authStore.loginGeneration
  const currentTask = allTasks.value.find((candidate) => candidate.id === task.id) ?? task
  if (!task.id || savingTaskCompletions.value.has(task.id) || isScheduledCompletionLocked(currentTask, taskStore.currentNow)) {
    if (checkbox) checkbox.checked = isTaskChecked(currentTask)
    return
  }
  const newStatus: TaskPresentationStatus = isCompletedTask(currentTask)
    ? (currentTask.scheduledAt ? 'scheduled' : 'pending')
    : 'completed'
  savingTaskCompletions.value.add(task.id)
  try {
    await taskStore.updateTaskStatus(task.id, newStatus)
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    console.error('更新任务状态失败', error)
    ElNotification({
      title: t({ 'zh-CN': '更新任务状态失败', en: 'Could not update task status', ja: 'タスクの状態を更新できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '更新状态失败，请重试', en: 'Could not update status. Try again.', ja: '状態を更新できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right'
    })
  } finally {
    if (checkbox && loginGeneration === authStore.loginGeneration) {
      const latestTask = allTasks.value.find((candidate) => candidate.id === task.id) ?? currentTask
      checkbox.checked = isTaskChecked(latestTask)
    }
    savingTaskCompletions.value.delete(task.id)
  }
}

let isHydratingDashboard = false
let dashboardHydrationGeneration = 0

const hydrateDashboardData = async () => {
  const loginGeneration = authStore.loginGeneration
  const hydrationGeneration = ++dashboardHydrationGeneration
  isHydratingDashboard = true
  isInitialLoading.value = true
  try {
    await Promise.allSettled([
      knowledgeStore.fetchBlocks(),
      taskStore.fetchTasks(),
      subjectStore.loadSubjects(),
      sourceStore.loadSources?.() ?? Promise.resolve([]),
      pomodoroStore.initialize?.() ?? Promise.resolve(),
      loadDueReviewsSummary(),
    ])
    if (loginGeneration !== authStore.loginGeneration) return
    refreshRecentEntries()
  } finally {
    if (loginGeneration === authStore.loginGeneration) {
      isInitialLoading.value = false
    }
    // Wait for Vue watchers queued during hydration (e.g. initial recentBlocks
    // population) to flush before releasing the duplicate-load guard.
    await nextTick()
    if (hydrationGeneration === dashboardHydrationGeneration) {
      isHydratingDashboard = false
    }
  }
}

watch(
  () => authStore.loginGeneration,
  () => {
    dashboardHydrationGeneration += 1
    isHydratingDashboard = false
    reviewSummaryGeneration += 1
    importAttemptGeneration += 1
    dueSummaryBySubjectId.value = {}
    showZeroDueSubjects.value = false
    isLoadingDueReviews.value = false
    pageDragDepth.value = 0
    taskPopoverVisible.value = false
    editingTask.value = null
    blockDialogVisible.value = false
    selectedBlock.value = null
    showFileImportModal.value = false
    isImportingFile.value = false
    resetImportQueueState()
    savingTaskCompletions.value.clear()
    deletingTaskIds.value.clear()
    hideZenTooltip()
    refreshRecentEntries()
  },
  { flush: 'sync' },
)

watch(
  () => subjectStore.subjects,
  () => {
    refreshRecentEntries()
  },
)

watch(
  [() => authStore.loginGeneration, () => recentBlocks.value],
  () => {
    refreshRecentEntries()
    if (!isHydratingDashboard) {
      void loadDueReviewsSummary()
    }
  },
)

onMounted(async () => {
  window.addEventListener('open-block-detail', handleOpenBlockDetailEvent)
  window.addEventListener('auralis-review-local-updated', handleLocalReviewUpdated)
  window.addEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
  resetToToday()
  refreshRecentEntries()
  await hydrateDashboardData()
})

onActivated(() => {
  resetToToday()
  refreshRecentEntries()
  if (!isHydratingDashboard) {
    void loadDueReviewsSummary()
  }
})
</script>

<style scoped>
/* ===== Root Layout (Japanese Editorial Two-Column Minimalism) ===== */
.dashboard-container {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.24fr) minmax(350px, 1fr);
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: #F7F6F3;
  padding-block: calc(clamp(20px, 2vh, 26px) - var(--card-padding-reduction));
  padding-inline: calc(clamp(24px, 2.5vw, 42px) - var(--card-padding-reduction));
  gap: calc(clamp(22px, 2vw, 34px) - var(--layout-gap-reduction));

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
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
}

html.dark .dashboard-container {
  background: #181816;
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
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
}

/* Custom Subtle Light Tooltip (Viewport-Clamped, Replaces Native Black Title Popups) */
.zen-light-tooltip {
  position: fixed;
  max-width: 250px;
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
  z-index: 60;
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

/* ===== Page Drag Overlay ===== */
.dashboard-drop-overlay {
  position: absolute;
  inset: calc(14px - var(--card-padding-reduction));
  z-index: 40;
  border-radius: 16px;
  border: 1.5px dashed var(--olive-accent);
  background: rgba(247, 246, 243, 0.92);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

html.dark .dashboard-drop-overlay {
  background: rgba(24, 24, 22, 0.92);
}

.drop-overlay-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  text-align: center;
  padding: 28px 36px;
}

.drop-overlay-icon {
  width: 52px;
  height: 52px;
  border-radius: 14px;
  background: var(--color-primary-light);
  color: var(--olive-accent);
  display: flex;
  align-items: center;
  justify-content: center;
}

.drop-overlay-title {
  font-size: var(--font-size-body-lg, 18px);
  font-weight: 600;
  color: var(--ink-primary);
}

.drop-overlay-sub {
  font-size: var(--font-size-body-sm, 13px);
  color: var(--ink-muted);
}

/* ===== Left Column: Frameless Editorial Launchpad ===== */
.launchpad-column {
  display: flex;
  flex-direction: column;
  gap: 32px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding: 18px 2px 0 2px;
}

/* 1. Frameless Hero */
.launchpad-hero {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 0 2px;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.hero-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.hero-greeting-block {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 16px;
  min-width: 0;
}

.welcome-title {
  font-size: calc(26px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.02em;
  line-height: 1.2;
  margin: 0;
}

.hero-date-text {
  font-size: calc(13px + var(--ui-font-size-adjustment));
  font-weight: 400;
  color: var(--ink-muted);
  letter-spacing: 0.02em;
  white-space: nowrap;
}

/* Single-Line 13px Auxiliary Metrics Strip */
.hero-metrics-strip {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 14px;
  font-size: calc(13px + var(--ui-font-size-adjustment));
  letter-spacing: 0.015em;
  line-height: 1.45;
  color: var(--ink-muted);
}

.hero-metric-item {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
}

.hero-metric-label {
  font-weight: 400;
  color: var(--ink-muted);
}

.hero-metric-value {
  font-weight: 500;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
}

.hero-metric-value.is-urgent {
  color: #B45309;
}

html.dark .hero-metric-value.is-urgent {
  color: #FBBF24;
}

.hero-metric-sep {
  color: var(--ink-muted);
  opacity: 0.45;
  user-select: none;
}

/* 2. Mid Row: Frameless Quick Actions (Left) + Continue Studying (Right) */
.launchpad-mid-row {
  display: grid;
  grid-template-columns: 152px minmax(0, 1fr);
  gap: 20px;
  align-items: stretch;
  flex-shrink: 0;
}

.quick-actions-col,
.continue-learning-col {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}

.quick-action-list {
  flex: 1;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 8px;
}

.quick-action-item {
  display: flex;
  align-items: center;
  gap: 9px;
  width: 100%;
  height: 46px;
  padding: 0 12px;
  border: none;
  border-radius: 9px;
  background: transparent;
  color: var(--ink-primary);
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 500;
  cursor: pointer;
  text-align: left;
  white-space: nowrap;
  font-family: inherit;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.quick-action-item:hover {
  background: rgba(0, 0, 0, 0.04);
}

html.dark .quick-action-item:hover {
  background: rgba(255, 255, 255, 0.05);
}

.quick-action-item.is-primary {
  background: rgba(107, 123, 92, 0.12);
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.quick-action-item.is-primary:hover {
  background: rgba(107, 123, 92, 0.19);
}

html.dark .quick-action-item.is-primary {
  background: rgba(139, 154, 110, 0.16);
}

html.dark .quick-action-item.is-primary:hover {
  background: rgba(139, 154, 110, 0.24);
}

.quick-action-item.is-focus-running {
  background: rgba(107, 123, 92, 0.09);
  color: var(--accent-text-emphasis);
}

.live-focus-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--olive-accent);
  box-shadow: 0 0 0 3px rgba(107, 123, 92, 0.2);
}

.section-header-bar {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 2px;
}

.section-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.section-heading {
  font-size: calc(14px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  margin: 0;
  letter-spacing: 0.01em;
}

.section-count-text {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.section-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: none;
  border: none;
  padding: 2px 4px;
  font-size: var(--font-size-caption, 12px);
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  border-radius: 5px;
  transition: color 0.15s ease;
}

.section-link-btn:hover {
  color: var(--ink-primary);
}

/* Continue Studying Vertical Wide Cards */
.continue-loading-line,
.continue-empty-line {
  font-size: var(--font-size-caption, 12px);
  color: var(--ink-muted);
  padding: 4px 2px;
}

.continue-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.continue-item-card {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 13px 16px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.continue-item-card:hover {
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
  transform: translateY(-1px);
}

.continue-item-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.continue-ext-label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.05em;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.continue-item-time {
  font-size: 11.5px;
  color: var(--ink-muted);
  white-space: nowrap;
}

.continue-item-title {
  font-size: var(--font-size-body-sm, 13.5px);
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-item-meta {
  font-size: var(--font-size-caption, 12px);
  color: var(--ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Onboarding Steps */
.onboarding-guide {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.onboarding-lead {
  margin: 0;
  font-size: var(--font-size-body-sm, 13px);
  color: var(--ink-secondary);
  font-weight: 500;
}

.onboarding-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.onboarding-step {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.onboarding-step:hover {
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
  transform: translateY(-1px);
}

.step-index {
  font-size: 12px;
  font-weight: 600;
  color: var(--olive-accent);
  font-variant-numeric: tabular-nums;
}

.step-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.step-copy strong {
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 600;
  color: var(--ink-primary);
  line-height: 1.35;
}

.step-copy span {
  font-size: var(--font-size-caption, 12px);
  color: var(--ink-muted);
  line-height: 1.4;
}

/* Today's Due Reviews Panel (Single Pure-White Card + 48px Flat Rows) */
.review-launchpad-section {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: 15px 18px;
}

.review-panel-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--hairline-divider);
  flex-shrink: 0;
}

.review-panel-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.review-subject-row {
  display: flex;
  align-items: center;
  gap: 14px;
  width: 100%;
  height: 48px;
  min-height: 48px;
  padding: 0 6px;
  background: transparent;
  border: none;
  border-bottom: 1px solid var(--hairline-divider);
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  flex-shrink: 0;
  transition: background-color 0.15s ease;
}

.review-subject-row:last-of-type {
  border-bottom: none;
}

.review-subject-row:hover {
  background: rgba(0, 0, 0, 0.02);
}

html.dark .review-subject-row:hover {
  background: rgba(255, 255, 255, 0.03);
}

.review-subject-row.is-zero-due .review-subject-name {
  color: var(--ink-secondary);
  font-weight: 500;
}

.review-subject-name {
  flex: 1;
  min-width: 0;
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.review-row-pending {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  text-align: right;
}

.review-ratio-track {
  width: 72px;
  height: 4px;
  border-radius: 999px;
  background: var(--review-bar-new-bg);
  overflow: hidden;
  flex-shrink: 0;
}

.review-ratio-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: var(--olive-accent);
  transition: width 0.2s ease;
}

.review-row-due-count {
  min-width: 36px;
  text-align: right;
  flex-shrink: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.review-row-due-count.is-zero {
  color: var(--ink-muted);
  font-weight: 500;
}

.review-zero-due-group {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  border-top: 1px solid var(--hairline-divider);
}

.review-zero-due-group.is-collapsed {
  margin-top: auto;
}

.review-zero-toggle-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  height: 38px;
  padding: 0 6px;
  background: transparent;
  border: none;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.review-zero-toggle-btn:hover {
  color: var(--ink-secondary);
  background: rgba(0, 0, 0, 0.02);
}

html.dark .review-zero-toggle-btn:hover {
  background: rgba(255, 255, 255, 0.03);
}

.review-zero-toggle-action {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.review-zero-toggle-chevron {
  transition: transform 0.16s ease;
}

.review-zero-toggle-chevron.is-expanded {
  transform: rotate(180deg);
}

.review-zero-due-list {
  display: flex;
  flex-direction: column;
  border-top: 1px solid var(--hairline-divider);
}

.review-panel-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  color: var(--ink-muted);
  padding: 28px 0;
}

.review-due-cleared-inline {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-muted);
}

.review-cleared-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-weight: 500;
}

.review-cleared-icon {
  color: var(--olive-accent);
  flex-shrink: 0;
}

/* ===== Right Column: Independent Pure White Panels ===== */
.dashboard-right {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
}

/* Compact Timeline Panel */
.compact-timeline {
  flex: 0 1 auto;
  max-height: 58%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: 15px 18px;
}

.compact-timeline.is-month-view {
  flex: 1.3 1 0;
  min-height: 196px;
  max-height: none;
}

.compact-timeline.is-empty-day {
  flex: 0 0 auto;
  max-height: none;
  padding: 13px 18px 11px;
}

.timeline-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.timeline-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.db-cal-nav {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.db-cal-nav-btn {
  width: 22px;
  height: 22px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: transparent;
  color: var(--ink-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease;
}

.db-cal-nav-btn:hover {
  color: var(--ink-primary);
  border-color: rgba(139, 154, 110, 0.45);
  background: rgba(139, 154, 110, 0.08);
}

.db-today-btn,
.db-back-month-btn {
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: transparent;
  color: var(--ink-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  transition: color 0.14s ease, border-color 0.14s ease, background-color 0.14s ease;
}

.db-today-btn:hover,
.db-back-month-btn:hover {
  color: var(--ink-primary);
  border-color: rgba(139, 154, 110, 0.45);
  background: rgba(139, 154, 110, 0.08);
}

.db-day-today-tag {
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(139, 154, 110, 0.16);
  color: var(--accent-text-emphasis);
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

.timeline-title {
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  margin: 0;
}

.dashboard-time-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.db-view-toggle {
  display: inline-flex;
  align-items: center;
  gap: 10px;
}

.db-view-toggle-btn {
  background: none;
  border: none;
  border-bottom: 1.5px solid transparent;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  padding: 3px 1px;
  cursor: pointer;
  outline: none;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease;
  line-height: 1.3;
}

.db-view-toggle-btn:hover {
  color: var(--ink-primary);
}

.db-view-toggle-btn.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

.db-day-selector {
  display: flex;
  justify-content: space-between;
  margin-bottom: 8px;
  padding: 0 2px;
  flex-shrink: 0;
}

.compact-timeline.is-empty-day .db-day-selector {
  margin-bottom: 8px;
}

.db-day-btn {
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  color: var(--ink-secondary);
  transition: color 0.16s ease;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.db-day-btn:active {
  transform: scale(0.94);
}

.db-day-week {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  transition: color 0.15s ease;
}

.db-day-btn.is-today .db-day-week,
.db-day-btn.is-active .db-day-week {
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.db-day-date-circle {
  width: 30px;
  height: 30px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1.5px solid transparent;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.db-day-date {
  font-size: 13px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.db-day-btn.is-today .db-day-date-circle {
  border-color: var(--olive-accent);
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.db-day-btn:hover .db-day-date-circle {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.db-day-btn.is-active .db-day-date-circle {
  border-color: transparent;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
}

.db-day-btn.is-active .db-day-date {
  font-weight: 600;
}

.empty-scheduled-inline {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 2px 1px;
  border-top: 1px solid var(--hairline-divider);
  font-size: 12px;
  color: var(--ink-muted);
}

.empty-scheduled-sep {
  opacity: 0.6;
}

.empty-scheduled-action {
  background: none;
  border: none;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-secondary);
  cursor: pointer;
  font-family: inherit;
}

.empty-scheduled-action:hover {
  color: var(--olive-accent);
}

.timeline-mode-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}

.timeline-month-mode-container,
.timeline-day-mode-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  width: 100%;
}

.timeline-mode-slide-forward-enter-active,
.timeline-mode-slide-backward-enter-active,
.timeline-slide-forward-enter-active,
.timeline-slide-backward-enter-active {
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.timeline-mode-slide-forward-leave-active,
.timeline-mode-slide-backward-leave-active,
.timeline-slide-forward-leave-active,
.timeline-slide-backward-leave-active {
  transition: opacity 0.11s ease, transform 0.11s ease;
}

.timeline-mode-slide-forward-enter-from,
.timeline-slide-forward-enter-from {
  opacity: 0;
  transform: translateX(14px);
}

.timeline-mode-slide-forward-leave-to,
.timeline-slide-forward-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}

.timeline-mode-slide-backward-enter-from,
.timeline-slide-backward-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}

.timeline-mode-slide-backward-leave-to,
.timeline-slide-backward-leave-to {
  opacity: 0;
  transform: translateX(12px);
}

/* Scheduled Task List (Flat Hairline Rows) */
.scheduled-task-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}

.scheduled-task-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 2px 0;
}

.scheduled-task-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-radius: var(--radius-sm);
  background: rgba(139, 154, 110, 0.16);
  border: 1px solid rgba(139, 154, 110, 0.34);
  border-left: 3px solid var(--color-zen-sage);
  transition: background-color 0.15s ease, box-shadow 0.15s ease;
}

.scheduled-task-card:hover {
  background: rgba(139, 154, 110, 0.24);
  box-shadow: var(--shadow-sm);
}

html.dark .scheduled-task-card {
  background: rgba(139, 154, 110, 0.2);
}

html.dark .scheduled-task-card:hover {
  background: rgba(139, 154, 110, 0.28);
}

.scheduled-task-card.is-completed {
  background: rgba(139, 154, 110, 0.08);
  border-color: var(--border-subtle);
  border-left-color: rgba(139, 154, 110, 0.5);
  opacity: 0.72;
}

.scheduled-task-card.is-past {
  opacity: 0.78;
}

.scheduled-task-card.is-completed .scheduled-task-title,
.scheduled-task-card.is-past .scheduled-task-title {
  text-decoration: line-through;
}

.scheduled-task-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.scheduled-done-tag {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--color-sage-dark);
  background: rgba(139, 154, 110, 0.16);
  padding: 0 5px;
  border-radius: 4px;
}

html.dark .scheduled-done-tag {
  color: var(--color-zen-sage);
}

.scheduled-task-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  line-height: 1.3;
  letter-spacing: -0.01em;
}

.scheduled-task-meta {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.scheduled-task-time {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--color-sage-dark);
  font-variant-numeric: tabular-nums;
}

html.dark .scheduled-task-time {
  color: var(--color-zen-sage);
}

.scheduled-overlap-tag {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--color-sage-dark);
  background: rgba(139, 154, 110, 0.16);
  padding: 0 5px;
  border-radius: 4px;
}

html.dark .scheduled-overlap-tag {
  color: var(--color-zen-sage);
}

.scheduled-task-location {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  color: var(--text-muted);
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scheduled-task-subject {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
  background: rgba(255, 255, 255, 0.55);
  padding: 0 5px;
  border-radius: 4px;
}

html.dark .scheduled-task-subject {
  background: rgba(255, 255, 255, 0.08);
}

.task-icon-btn {
  background: none;
  border: none;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.15s ease, background-color 0.15s ease;
  padding: 5px;
  border-radius: 6px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.task-icon-btn:hover {
  color: var(--ink-primary);
  background: var(--surface-subtle);
}

.task-icon-btn.is-focus:hover {
  color: var(--olive-accent);
  background: var(--color-primary-light);
}

.task-icon-btn.is-danger:hover {
  color: #DC2626;
  background: rgba(220, 38, 38, 0.08);
}

html.dark .task-icon-btn.is-danger:hover {
  color: #F87171;
  background: rgba(239, 68, 68, 0.18);
}

.task-icon-btn:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}

/* Actionable Todo List Panel (Single White Card + Flat Rows) */
.todo-section {
  flex: 1 1 0;
  min-height: 150px;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: 15px 18px;
}

.todo-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--hairline-divider);
  flex-shrink: 0;
}

.todo-title-group {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  flex-shrink: 0;
}

.todo-title {
  font-size: calc(14px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  margin: 0;
}

.todo-count-text {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.todo-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  background: none;
  border: none;
  border-radius: 5px;
  cursor: pointer;
  transition: color 0.15s ease;
  font-family: inherit;
  line-height: 1.4;
  white-space: nowrap;
  flex-shrink: 0;
}

.todo-jump-btn:hover {
  color: var(--ink-primary);
}

.todo-location {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  color: var(--ink-muted);
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex-shrink: 0;
}

.todo-list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-width: thin;
  scrollbar-color: rgba(139, 154, 110, 0.32) transparent;
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 2px;
}

.todo-list::-webkit-scrollbar {
  width: 5px;
}

.todo-list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(139, 154, 110, 0.28);
}

.todo-list::-webkit-scrollbar-track {
  background: transparent;
}

.todo-item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 8px;
  border-bottom: 1px solid var(--hairline-divider);
  border-radius: 7px;
  transition: background-color 0.15s ease;
}

.todo-item:last-child {
  border-bottom: none;
}

.todo-item:hover {
  background: rgba(0, 0, 0, 0.02);
}

html.dark .todo-item:hover {
  background: rgba(255, 255, 255, 0.03);
}

.todo-item.is-completed {
  opacity: 0.52;
}

.todo-item.is-completed .todo-name {
  text-decoration: line-through;
  color: var(--ink-muted);
}

.task-checkbox {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
  accent-color: var(--olive-solid-bg);
}

.task-checkbox:disabled {
  cursor: not-allowed;
}

.todo-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  cursor: pointer;
}

.todo-name {
  font-size: calc(13px + var(--ui-font-size-adjustment));
  font-weight: 500;
  color: var(--ink-primary);
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.todo-meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 1;
  min-width: 0;
  transition: opacity 0.14s ease;
}

.todo-subject {
  background: rgba(139, 154, 110, 0.09);
  color: var(--ink-muted);
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 108px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.todo-due-badge {
  font-size: 11.5px;
  color: var(--ink-muted);
  white-space: nowrap;
  flex-shrink: 0;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.todo-due-badge.is-overdue {
  color: #DC2626;
  font-weight: 600;
}

html.dark .todo-due-badge.is-overdue {
  color: #F87171;
}

.todo-item:hover .todo-meta,
.todo-item:focus-within .todo-meta {
  opacity: 0;
  pointer-events: none;
}

.todo-item-actions {
  position: absolute;
  right: 6px;
  background: var(--surface-card);
  border-radius: 6px;
  padding: 2px 2px 2px 6px;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.14s ease;
}

.todo-item:hover .todo-item-actions,
.todo-item:focus-within .todo-item-actions {
  opacity: 1;
  pointer-events: auto;
}

.empty-pending {
  font-size: 12.5px;
  color: var(--ink-muted);
  text-align: center;
  padding: 28px 0;
}

.empty-pending-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-weight: 500;
}

.empty-pending-icon {
  color: var(--olive-accent);
  flex-shrink: 0;
}

/* ===== Responsive Adaptation ===== */
@media (max-width: 1080px) {
  .dashboard-container {
    grid-template-columns: minmax(0, 1.05fr) minmax(330px, 1fr);
    padding: calc(12px - var(--card-padding-reduction));
    gap: calc(12px - var(--layout-gap-reduction));
  }

  .launchpad-mid-row {
    grid-template-columns: 138px minmax(0, 1fr);
    gap: 14px;
  }
}

@media (max-width: 820px) {
  .dashboard-container {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }

  .launchpad-column {
    overflow-y: visible;
    padding-top: 8px;
  }

  .dashboard-right {
    min-height: 520px;
  }

  .compact-timeline.is-month-view {
    flex: 0 0 auto;
    height: 380px;
  }

  .launchpad-mid-row,
  .onboarding-steps {
    grid-template-columns: 1fr;
  }

  .review-launchpad-section {
    flex: 0 0 auto;
    overflow: visible;
  }

  .quick-action-list {
    flex-direction: row;
    flex-wrap: wrap;
    justify-content: flex-start;
  }

  .quick-action-item {
    width: auto;
    height: 38px;
  }
}

@media (max-height: 620px) {
  .launchpad-column {
    overflow-y: auto;
  }

  .review-launchpad-section {
    flex: 1 0 220px;
  }
}

@media (hover: none) {
  .todo-item:hover .todo-meta,
  .todo-item:focus-within .todo-meta {
    opacity: 1;
    pointer-events: auto;
  }

  .todo-item-actions {
    position: static;
    background: transparent;
    padding: 0;
    opacity: 1;
    pointer-events: auto;
  }
}
</style>
