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

    <!-- LEFT COLUMN (~55%): Today's Study Launchpad -->
    <main class="launchpad-column">
      <!-- 1. Greeting & Today's One-Line Brief -->
      <section class="launchpad-hero">
        <div class="hero-top-row">
          <h1 class="welcome-title">
            {{ t({ 'zh-CN': '{greeting}，{name}', en: '{greeting}, {name}', ja: '{name}さん、{greeting}' }, { greeting, name: username }) }}
          </h1>
          <span class="hero-date-chip">{{ todayDateChip }}</span>
        </div>
        <div class="daily-brief-bar">
          <span class="brief-item">
            <span class="brief-dot is-sage"></span>
            <span>{{ t({ 'zh-CN': '今日排期 {done}/{total}', en: 'Scheduled {done}/{total}', ja: '今日の予定 {done}/{total}' }, { done: todayScheduledSummary.completed, total: todayScheduledSummary.total }) }}</span>
          </span>
          <span class="brief-sep" aria-hidden="true">·</span>
          <span class="brief-item">
            <span class="brief-dot" :class="{ 'is-amber': totalDueReviewCount > 0 }"></span>
            <span>{{ totalDueReviewCount > 0
              ? t({ 'zh-CN': '待复习 {count} 张', en: 'Due reviews: {count}', ja: '要復習 {count}件' }, { count: totalDueReviewCount })
              : t({ 'zh-CN': '复习已清零', en: 'Reviews cleared', ja: '復習クリア' }) }}</span>
          </span>
          <template v-if="urgentDeadlineCount > 0">
            <span class="brief-sep" aria-hidden="true">·</span>
            <span class="brief-item is-urgent">
              <span>{{ t({ 'zh-CN': '临近截止 {count} 项', en: 'Upcoming DDL: {count}', ja: '期限間近 {count}件' }, { count: urgentDeadlineCount }) }}</span>
            </span>
          </template>
          <span class="brief-sep" aria-hidden="true">·</span>
          <span class="brief-item">
            <span>{{ t({ 'zh-CN': '今日专注 {duration}', en: 'Focused {duration}', ja: '今日の集中 {duration}' }, { duration: todayFocusLabel }) }}</span>
          </span>
        </div>
        <div class="hero-actions-row" :aria-label="t({ 'zh-CN': '快速捕获', en: 'Quick capture', ja: 'クイック入力' })">
          <div class="hero-action-group">
            <button type="button" class="hero-action-btn is-primary" @click="openQuickImportDialog">
              <IconUpload :size="15" :stroke-width="2" />
              <span>{{ t({ 'zh-CN': '导入资料', en: 'Import file', ja: '資料を取り込む' }) }}</span>
            </button>
            <button type="button" class="hero-action-btn" @click="openCreateTaskDialog">
              <IconPlus :size="15" :stroke-width="2.1" />
              <span>{{ t({ 'zh-CN': '速记待办', en: 'Quick to-do', ja: 'タスクを追加' }) }}</span>
            </button>
            <button
              type="button"
              class="hero-action-btn"
              :class="{ 'is-focus-running': isPomodoroRunning }"
              @click="router.push('/pomodoro')"
            >
              <span v-if="isPomodoroRunning" class="live-focus-dot" aria-hidden="true"></span>
              <IconPlayerPlay v-else :size="14" :stroke-width="2" />
              <span>{{ isPomodoroRunning
                ? t({ 'zh-CN': '专注中 · 返回', en: 'Focusing · Open', ja: '集中中 · 開く' })
                : t({ 'zh-CN': '立即专注', en: 'Focus now', ja: '今すぐ集中' }) }}</span>
            </button>
          </div>
          <span class="hero-drag-hint">
            {{ t({ 'zh-CN': '支持直接拖入 PDF / Word / PPT', en: 'Drag PDF, Word, or PPT anywhere to import', ja: 'PDF / Word / PPT をドラッグして取り込み' }) }}
          </span>
        </div>
      </section>

      <!-- 2. Continue Studying (Recent Files / Subjects or Calm Onboarding) -->
      <section class="launchpad-card continue-learning-card">
        <div class="card-section-header">
          <div class="card-section-title-wrap">
            <h2 class="card-section-title">{{ t({ 'zh-CN': '继续学习', en: 'Continue studying', ja: '学習を続ける' }) }}</h2>
          </div>
          <div class="section-links-group">
            <button type="button" class="section-link-btn" @click="router.push('/asset')">
              <span>{{ t({ 'zh-CN': '资料库', en: 'Library', ja: '資料ライブラリ' }) }}</span>
            </button>
            <button type="button" class="section-link-btn" @click="router.push('/subjects')">
              <span>{{ t({ 'zh-CN': '全部学科', en: 'All subjects', ja: 'すべての科目' }) }}</span>
              <IconChevronRight :size="13" :stroke-width="2.1" />
            </button>
          </div>
        </div>

        <div v-if="isInitialLoading && subjectStore.subjects.length === 0" class="continue-loading-line" role="status">
          {{ t({ 'zh-CN': '正在加载学习动态…', en: 'Loading recent study activity…', ja: '学習履歴を読み込み中…' }) }}
        </div>
        <div v-else-if="subjectStore.subjects.length === 0" class="onboarding-guide">
          <p class="onboarding-lead">{{ t({ 'zh-CN': '三步开启你的今日学习空间：', en: 'Get started in three simple steps:', ja: '3ステップで学習スペースを始めましょう：' }) }}</p>
          <div class="onboarding-steps">
            <button type="button" class="onboarding-step" @click="router.push('/subjects')">
              <div class="onboarding-step-top">
                <span class="step-index">1</span>
                <IconArrowRight :size="14" :stroke-width="2" class="step-arrow" />
              </div>
              <div class="step-copy">
                <strong>{{ t({ 'zh-CN': '创建第一门学科', en: 'Create your first subject', ja: '最初の科目を作成' }) }}</strong>
                <span>{{ t({ 'zh-CN': '按课程或备考目标整理资料与知识块', en: 'Organize materials and notes by course', ja: 'コース別に資料と知識を整理' }) }}</span>
              </div>
            </button>
            <button type="button" class="onboarding-step" @click="router.push('/subjects')">
              <div class="onboarding-step-top">
                <span class="step-index">2</span>
                <IconArrowRight :size="14" :stroke-width="2" class="step-arrow" />
              </div>
              <div class="step-copy">
                <strong>{{ t({ 'zh-CN': '导入学习资料', en: 'Import study materials', ja: '学習資料を取り込む' }) }}</strong>
                <span>{{ t({ 'zh-CN': '拖入 PDF、PPT 或 Word 开启 AI 伴读', en: 'Drop PDF, PPT, or Word files to study with AI', ja: 'PDF・PPT・Word で AI 伴読を開始' }) }}</span>
              </div>
            </button>
            <button type="button" class="onboarding-step" @click="openCreateTaskDialog">
              <div class="onboarding-step-top">
                <span class="step-index">3</span>
                <IconPlus :size="14" :stroke-width="2" class="step-arrow" />
              </div>
              <div class="step-copy">
                <strong>{{ t({ 'zh-CN': '记录第一项任务', en: 'Add your first study task', ja: '最初のタスクを記録' }) }}</strong>
                <span>{{ t({ 'zh-CN': '加入右侧待办，随时拖入时间线或开启专注', en: 'Keep your next focus block visible right here', ja: '右のリストから予定や集中タイマーへ連携' }) }}</span>
              </div>
            </button>
          </div>
        </div>
        <div v-else-if="continueItems.length > 0" class="continue-grid">
          <button
            v-for="item in continueItems"
            :key="item.key"
            type="button"
            class="continue-item-card"
            @click="openContinueItem(item)"
          >
            <div class="continue-item-top">
              <span class="continue-item-badge" :class="{ 'is-file': item.kind === 'file' }">
                <IconFileText v-if="item.kind === 'file'" :size="16" :stroke-width="1.8" />
                <component v-else :is="getSubjectIconComponent(item.subjectIcon)" :size="16" :stroke-width="1.8" />
              </span>
              <span v-if="item.timestampMs > 0" class="continue-item-time">{{ formatRelativeMs(item.timestampMs) }}</span>
              <IconArrowUpRight :size="14" :stroke-width="2" class="continue-item-arrow" />
            </div>
            <div class="continue-item-title" :title="item.title">{{ item.title }}</div>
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
      </section>

      <!-- 3. Today's Due Reviews -->
      <section class="launchpad-card review-launchpad-card">
        <div class="card-section-header">
          <div class="card-section-title-wrap">
            <h2 class="card-section-title">{{ t({ 'zh-CN': '今日待复习', en: 'Due for review today', ja: '今日の復習' }) }}</h2>
            <span v-if="totalDueReviewCount > 0" class="section-count-pill">
              {{ t({ 'zh-CN': '{count} 张', en: '{count} cards', ja: '{count}件' }, { count: totalDueReviewCount }) }}
            </span>
          </div>
          <button type="button" class="section-link-btn" @click="router.push('/subjects')">
            <span>{{ t({ 'zh-CN': '学科大厅', en: 'Subjects', ja: '科目一覧' }) }}</span>
            <IconChevronRight :size="13" :stroke-width="2.1" />
          </button>
        </div>

        <div v-if="isLoadingDueReviews && reviewSubjects.length === 0" class="review-status-line" role="status">
          {{ t({ 'zh-CN': '正在汇总各学科到期复习…', en: 'Checking due reviews across subjects…', ja: '科目ごとの復習予定を確認中…' }) }}
        </div>
        <div v-else-if="reviewSubjects.length > 0" class="review-subject-grid">
          <button
            v-for="item in reviewSubjects"
            :key="item.subjectId"
            type="button"
            class="review-subject-card"
            @click="openSubjectReview(item)"
          >
            <div class="review-card-top">
              <span class="review-subject-icon">
                <component :is="getSubjectIconComponent(item.subjectIcon)" :size="15" :stroke-width="1.8" />
              </span>
              <span class="review-subject-name" :title="item.subjectName">{{ item.subjectName }}</span>
              <span class="review-count-badge">{{ item.totalCount }}</span>
            </div>
            <div class="review-card-bottom">
              <span class="review-subject-breakdown">
                <template v-if="item.dueCount > 0 && item.pendingLearningCount > 0">
                  {{ t({ 'zh-CN': '到期 {due} · 待学 {learn}', en: '{due} due · {learn} new', ja: '期限 {due} · 未学習 {learn}' }, { due: item.dueCount, learn: item.pendingLearningCount }) }}
                </template>
                <template v-else-if="item.dueCount > 0">
                  {{ t({ 'zh-CN': '今日到期 {due} 张', en: '{due} cards due today', ja: '今日の期限 {due}件' }, { due: item.dueCount }) }}
                </template>
                <template v-else>
                  {{ t({ 'zh-CN': '待初学 {learn} 张', en: '{learn} ready to learn', ja: '未学習 {learn}件' }, { learn: item.pendingLearningCount }) }}
                </template>
              </span>
              <span class="review-go-cta">
                {{ t({ 'zh-CN': '去复习', en: 'Review', ja: '復習へ' }) }}
                <IconArrowRight :size="12" :stroke-width="2.1" />
              </span>
            </div>
          </button>
        </div>
        <div v-else class="review-cleared-banner">
          <IconCircleCheck :size="16" :stroke-width="2" class="review-cleared-icon" />
          <span class="review-cleared-text">{{ t({ 'zh-CN': '今日复习已清零，保持节奏', en: 'All reviews cleared for today', ja: '今日の復習はすべて完了しています' }) }}</span>
        </div>
      </section>
    </main>

    <!-- RIGHT COLUMN (~45%): Schedule + Actionable To-Do List -->
    <div class="dashboard-right">
      <!-- Compact Timeline -->
      <section class="compact-timeline">
        <div class="timeline-header">
          <h3 class="timeline-title">{{ t({ 'zh-CN': '本周日程 · {month}', en: 'Schedule · {month}', ja: '今週の予定 · {month}' }, { month: formatTimelineDate(selectedTimelineDay, { month: 'long' }) }) }}</h3>
          <div class="dashboard-time-actions">
            <div class="db-view-toggle">
              <button
                type="button"
                class="db-view-toggle-btn"
                :class="{ 'is-active': dashboardViewMode === 'day' }"
                @click="setDashboardViewMode('day')"
              >
                {{ t({ 'zh-CN': '日视图', en: 'Day', ja: '日' }) }}
              </button>
              <button
                type="button"
                class="db-view-toggle-btn"
                :class="{ 'is-active': dashboardViewMode === 'week' }"
                @click="setDashboardViewMode('week')"
              >
                {{ t({ 'zh-CN': '周视图', en: 'Week', ja: '週' }) }}
              </button>
            </div>
            <button
              type="button"
              class="todo-fab-add-btn"
              @click="openCreateTaskDialog"
              :title="t({ 'zh-CN': '新建任务', en: 'New task', ja: 'タスクを作成' })"
              :aria-label="t({ 'zh-CN': '新建任务', en: 'New task', ja: 'タスクを作成' })"
            >
              <IconPlus :size="15" :stroke-width="2.4" class="fab-plus-icon" />
            </button>
          </div>
        </div>

        <div class="timeline-mode-viewport">
          <Transition :name="`timeline-mode-slide-${viewModeSlideDirection}`" mode="out-in">
            <div v-if="dashboardViewMode === 'day'" key="day" class="timeline-day-mode-container">
              <div class="db-day-selector">
                <button
                  v-for="day in timelineDays"
                  :key="day.dateKey"
                  type="button"
                  class="db-day-btn"
                  :class="{ 'is-active': selectedDay === day.dayCode, 'is-today': day.isToday }"
                  @click="selectDay(day.dayCode)"
                >
                  <span class="db-day-week">{{ formatTimelineDate(day, { weekday: 'short' }) }}</span>
                  <span class="db-day-date-circle">
                    <span class="db-day-date">{{ day.dayLabel }}</span>
                  </span>
                </button>
              </div>

              <!-- Day Tasks List -->
              <div class="scheduled-task-viewport">
                <Transition :name="`timeline-slide-${timelineSlideDirection}`" mode="out-in">
                  <div :key="selectedDay" class="scheduled-task-list">
                    <div
                      v-for="task in dayScheduledTasks"
                      :key="task.id"
                      class="scheduled-task-card"
                      :class="{ 'is-completed': isCompletedScheduledTask(task) }"
                    >
                      <input
                        type="checkbox"
                        :checked="isCompletedScheduledTask(task)"
                        :disabled="savingTaskCompletions.has(task.id) || isScheduledCompletionLocked(task, taskStore.currentNow)"
                        :title="isScheduledCompletionLocked(task, taskStore.currentNow) ? t({ 'zh-CN': '任务时段已结束，完成状态不可取消', en: 'This task\'s scheduled time has ended and completion is locked', ja: '予定時間が終了しているため完了を取り消せません' }) : t({ 'zh-CN': '切换任务完成状态', en: 'Toggle task completion', ja: 'タスクの完了状態を切り替える' })"
                        @change="toggleTaskCompletion(task, $event)"
                        class="task-checkbox"
                        @click.stop
                      />
                      <div
                        class="scheduled-task-content"
                        :class="{ 'is-completion-locked': isScheduledCompletionLocked(task, taskStore.currentNow) }"
                        :title="isScheduledCompletionLocked(task, taskStore.currentNow) ? t({ 'zh-CN': '任务时段已结束，完成状态不可取消', en: 'This task\'s scheduled time has ended and completion is locked', ja: '予定時間が終了しているため完了を取り消せません' }) : t({ 'zh-CN': '点击编辑任务详情', en: 'Click to edit task details', ja: 'クリックしてタスクを編集' })"
                        @click="!isScheduledCompletionLocked(task, taskStore.currentNow) && openEditTaskDialog(task)"
                      >
                        <div class="scheduled-task-header">
                          <span class="scheduled-task-time">
                            {{ getTaskTimeStr(task.startTime) }} · {{ task.durationMinutes || 30 }}m
                          </span>
                          <span class="scheduled-task-subject" v-if="task.subject">{{ task.subject }}</span>
                        </div>
                        <div class="scheduled-task-title">{{ task.title }}</div>
                      </div>
                      <div v-if="!isCompletedScheduledTask(task)" class="scheduled-task-actions">
                        <button
                          type="button"
                          class="task-icon-btn is-focus"
                          :title="t({ 'zh-CN': '带入番茄专注', en: 'Focus on this task', ja: 'このタスクで集中を開始' })"
                          :aria-label="t({ 'zh-CN': '带入番茄专注', en: 'Focus on this task', ja: 'このタスクで集中を開始' })"
                          @click.stop="startFocusForTask(task)"
                        >
                          <IconPlayerPlay :size="12" :stroke-width="2.2" />
                        </button>
                        <button
                          type="button"
                          class="scheduled-task-remove-btn"
                          :disabled="unschedulingTaskIds.has(task.id)"
                          :title="t({ 'zh-CN': '移出日程', en: 'Remove from schedule', ja: '予定から外す' })"
                          :aria-label="t({ 'zh-CN': '移出日程', en: 'Remove from schedule', ja: '予定から外す' })"
                          @click.stop="handleRemoveSchedule(task)"
                        >
                          <IconX :size="12" :stroke-width="2.2" />
                        </button>
                      </div>
                    </div>
                    <div v-if="dayScheduledTasks.length === 0" class="empty-scheduled-state">
                      <span class="empty-scheduled-text">{{ t({ 'zh-CN': '当日暂无排期任务', en: 'No tasks scheduled for this day', ja: 'この日の予定はありません' }) }}</span>
                    </div>
                  </div>
                </Transition>
              </div>
            </div>

            <!-- Weekly Summary List -->
            <div v-else key="week" class="timeline-week-mode-container">
              <div class="db-weekly-list-gantt">
                <div
                  v-for="day in timelineDays"
                  :key="day.dateKey"
                  class="db-weekly-day-row"
                  :class="{ 'is-today': day.isToday }"
                  @click="selectDay(day.dayCode); setDashboardViewMode('day', false);"
                >
                  <div class="db-weekly-row-label">
                    <span class="db-weekly-row-name">{{ formatTimelineDate(day, { weekday: 'short', month: 'numeric', day: 'numeric' }) }}</span>
                    <span class="db-weekly-row-count">{{ t({ 'zh-CN': '{count} 项', en: 'Tasks: {count}', ja: '{count}件' }, { count: getScheduledTasksForDay(day.dayCode).length }) }}</span>
                  </div>
                  <div class="db-weekly-row-timeline">
                    <div
                      v-for="task in getScheduledTasksForDay(day.dayCode)"
                      :key="task.id"
                      class="db-weekly-task-block"
                      :class="{ 'is-completed': isCompletedScheduledTask(task) }"
                      :style="{ borderLeftColor: 'var(--color-primary-accent)' }"
                      :title="`${getTaskTimeStr(task.startTime)} ${task.title} (${task.durationMinutes}m)`"
                    >
                      <span class="db-weekly-block-time">{{ getTaskTimeStr(task.startTime) }}</span>
                      <span class="db-weekly-block-name">{{ task.title }}</span>
                    </div>
                    <div v-if="getScheduledTasksForDay(day.dayCode).length === 0" class="db-weekly-row-empty">
                      {{ t({ 'zh-CN': '空闲', en: 'Free', ja: '予定なし' }) }}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </Transition>
        </div>
      </section>

      <!-- Horizontal divider -->
      <div class="right-divider"></div>

      <!-- Actionable Todo List -->
      <section class="todo-section">
        <div class="todo-header">
          <div class="todo-title-group">
            <h3 class="todo-title">{{ t({ 'zh-CN': '待办清单', en: 'To-do list', ja: 'やることリスト' }) }}</h3>
            <span v-if="filteredPendingTasks.length > 0" class="todo-count-badge">{{ filteredPendingTasks.length }}</span>
          </div>
          <button
            type="button"
            class="todo-jump-btn"
            @click="router.push('/timeline')"
            :title="t({ 'zh-CN': '前往任务排期', en: 'Go to task scheduling', ja: 'タスクの予定を開く' })"
          >
            <span>{{ t({ 'zh-CN': '前往排期', en: 'Open schedule', ja: '予定を開く' }) }}</span>
            <IconChevronRight :size="12" :stroke-width="2.2" class="todo-jump-icon" />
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
              :title="t({ 'zh-CN': '标记完成', en: 'Mark complete', ja: '完了にする' })"
              class="task-checkbox"
              @change="toggleTaskCompletion(task, $event)"
              @click.stop
            />
            <div
              class="todo-main"
              :title="t({ 'zh-CN': '点击编辑任务', en: 'Click to edit task', ja: 'クリックして編集' })"
              @click="openEditTaskDialog(task)"
            >
              <span class="todo-name">{{ task.title }}</span>
              <span v-if="task.dueAt" class="todo-due-badge" :class="{ 'is-overdue': isTaskOverdue(task) }">
                {{ formatTaskDue(task.dueAt) }}
              </span>
              <span class="todo-subject" v-if="task.subject">{{ task.subject }}</span>
            </div>
            <div class="todo-item-actions">
              <button
                type="button"
                class="task-icon-btn is-focus"
                :title="t({ 'zh-CN': '立即专注该任务', en: 'Focus on this task', ja: 'このタスクで集中' })"
                :aria-label="t({ 'zh-CN': '立即专注该任务', en: 'Focus on this task', ja: 'このタスクで集中' })"
                @click.stop="startFocusForTask(task)"
              >
                <IconPlayerPlay :size="12" :stroke-width="2.2" />
              </button>
              <button
                type="button"
                class="task-icon-btn"
                :title="t({ 'zh-CN': '编辑任务', en: 'Edit task', ja: 'タスクを編集' })"
                :aria-label="t({ 'zh-CN': '编辑任务', en: 'Edit task', ja: 'タスクを編集' })"
                @click.stop="openEditTaskDialog(task)"
              >
                <IconPencil :size="12" :stroke-width="2" />
              </button>
              <button
                type="button"
                class="task-icon-btn is-danger"
                :disabled="deletingTaskIds.has(task.id)"
                :title="t({ 'zh-CN': '删除任务', en: 'Delete task', ja: 'タスクを削除' })"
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

    <!-- Create Task Modal -->
    <TaskCreateDialog
      v-model="showTaskModal"
      :subjects="availableSubjectsForTask"
      :saving="isCreatingTask"
      @submit="handleAddTask"
    />

    <!-- Edit Task Modal -->
    <TaskCreateDialog
      v-model="showEditTaskModal"
      :title="editTaskModalTitle"
      :submit-text="editTaskSubmitText"
      :subjects="availableSubjectsForTask"
      :saving="isEditingTask"
      :initial-name="editingTask?.title || ''"
      :default-subject-id="editingTask?.subjectId || ''"
      :default-duration="editingTask?.durationMinutes || 60"
      :default-due="editingTaskDueInput"
      :original-due-at="editingTask?.dueAt || ''"
      :initial-desc="editingTask?.description || ''"
      @submit="handleUpdateTask"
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
  IconArrowRight,
  IconArrowUpRight,
  IconChevronRight,
  IconCircleCheck,
  IconFileText,
  IconPencil,
  IconPlayerPlay,
  IconPlus,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-vue'

import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useTaskStore, type Task, type TaskPresentationStatus, DAY_CODES, getTodayDayCode } from '@/store/useTaskStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useReviewStore, type LifecycleReviewStateModel } from '@/store/useReviewStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useAssetStore } from '@/store/useAssetStore'
import type { KnowledgeBlockModel } from '@/services/domainMappers'
import {
  getTasksForTimeline,
  getTimelineDays,
  isCompletedScheduledTask,
  isCompletedTask,
  isScheduledCompletionLocked,
  comparePendingTasks,
  parseDueTimestamp,
} from '@/services/taskViewRules'
import { timelineDateKey } from '@/services/taskSchedulePlanner'
import {
  RECENT_LEARNING_EVENT,
  readRecentLearningEntries,
  recordRecentFileVisit,
  resolveContinueLearningItems,
  type ContinueLearningCard,
  type RecentLearningEntry,
} from '@/services/recentLearningTracker'
import { validateUploadFile } from '@/utils/filePreview'
import { getSubjectIconComponent } from '@/utils/subjectIcon'
import TaskCreateDialog from '@/components/task/TaskCreateDialog.vue'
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

interface TaskFormSubmission {
  name: string
  subjectId: string
  subjectName: string
  duration: number
  due?: string
  dueAt?: string
  desc?: string
}

const router = useRouter()
const route = useRoute()
const knowledgeStore = useKnowledgeStore()
const { recentBlocks } = storeToRefs(knowledgeStore)
const subjectStore = useSubjectStore()
const taskStore = useTaskStore()
const { pendingTasks, allTasks, selectedDay } = storeToRefs(taskStore)
const authStore = useAuthStore()
const sourceStore = useSourceStore()
const reviewStore = useReviewStore()
const pomodoroStore = usePomodoroStore()
const assetStore = useAssetStore()

const isInitialLoading = ref(false)

const dashboardViewMode = ref<'day' | 'week'>('day')
const timelineDays = computed(() => getTimelineDays(taskStore.currentNow))
function formatTimelineDate(day: ReturnType<typeof getTimelineDays>[number], options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(locale.value, options).format(new Date(day.dateKey + 'T00:00:00'))
}

const selectedTimelineDay = computed(() => timelineDays.value.find((day) => day.dayCode === selectedDay.value) ?? timelineDays.value[0])
const viewModeSlideDirection = ref<'forward' | 'backward'>('forward')

const resetToToday = () => {
  taskStore.setSelectedDay(getTodayDayCode())
}

const setDashboardViewMode = (mode: 'day' | 'week', shouldResetToToday = true) => {
  if (dashboardViewMode.value !== mode) {
    viewModeSlideDirection.value = mode === 'week' ? 'forward' : 'backward'
    dashboardViewMode.value = mode
  }
  if (mode === 'day' && shouldResetToToday) {
    resetToToday()
  }
}

watch(
  () => route.path,
  (newPath) => {
    if (newPath === '/') {
      resetToToday()
    }
  }
)

const timelineSlideDirection = ref<'forward' | 'backward'>('forward')

const selectDay = (day: string) => {
  if (day !== selectedDay.value) {
    const currentIdx = timelineDays.value.findIndex((d) => d.dayCode === selectedDay.value)
    const nextIdx = timelineDays.value.findIndex((d) => d.dayCode === day)
    if (currentIdx !== -1 && nextIdx !== -1) {
      timelineSlideDirection.value = nextIdx >= currentIdx ? 'forward' : 'backward'
    }
  }
  taskStore.setSelectedDay(day)
}

const getScheduledTasksForDay = (day: string) => {
  return getTasksForTimeline(allTasks.value).filter((task) => {
    if (!task.scheduledAt) return false
    return DAY_CODES[new Date(task.scheduledAt).getDay()] === day
  })
}

const getTaskTimeStr = (startTime?: string) => {
  if (!startTime) return ''
  return startTime.split(' ').pop() || startTime
}

const username = computed(() => authStore.username || t({ 'zh-CN': '同学', en: 'there', ja: '学習者' }))

const greeting = computed(() => {
  const h = new Date().getHours()
  if (h < 6) return t({ 'zh-CN': '夜深了', en: 'Hello', ja: 'こんばんは' })
  if (h < 12) return t({ 'zh-CN': '早上好', en: 'Good morning', ja: 'おはようございます' })
  if (h < 14) return t({ 'zh-CN': '中午好', en: 'Hello', ja: 'こんにちは' })
  if (h < 18) return t({ 'zh-CN': '下午好', en: 'Good afternoon', ja: 'こんにちは' })
  return t({ 'zh-CN': '晚上好', en: 'Good evening', ja: 'こんばんは' })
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
  const todayKey = timelineDays.value.find((day) => day.isToday)?.dateKey ?? timelineDateKey(taskStore.currentNow.toISOString())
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
const reviewSubjects = ref<SubjectReviewSummaryItem[]>([])
let reviewSummaryGeneration = 0

function summarizeSubjectStates(
  states: readonly LifecycleReviewStateModel[],
  nowMs: number,
): { dueCount: number; pendingLearningCount: number } {
  let dueCount = 0
  let pendingLearningCount = 0
  for (const state of states) {
    if (state.needsLearning) {
      pendingLearningCount += 1
      continue
    }
    if (state.mastered) continue
    const hasPendingSelection = Boolean(state.pendingReviewId && state.pendingReviewRating && state.pendingReviewBaseline)
    const dueAtMs = Date.parse(state.dueAt ?? '')
    if (hasPendingSelection || (Number.isFinite(dueAtMs) && dueAtMs <= nowMs)) {
      dueCount += 1
    }
  }
  return { dueCount, pendingLearningCount }
}

const loadDueReviewsSummary = async (): Promise<void> => {
  const requestGen = ++reviewSummaryGeneration
  const loginGeneration = authStore.loginGeneration
  if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) {
    reviewSubjects.value = []
    isLoadingDueReviews.value = false
    return
  }
  if (typeof reviewStore.loadSubjectStates !== 'function') {
    reviewSubjects.value = []
    return
  }

  const blockCountsFromRecent = new Map<string, number>()
  for (const block of recentBlocks.value) {
    if (!block.subjectId) continue
    blockCountsFromRecent.set(block.subjectId, (blockCountsFromRecent.get(block.subjectId) ?? 0) + 1)
  }

  const candidateSubjects = subjectStore.subjects.filter((subject) => {
    const count = subject.blockCount ?? blockCountsFromRecent.get(subject.id) ?? 0
    return !subject.deletedAt && count > 0
  })

  if (candidateSubjects.length === 0) {
    reviewSubjects.value = []
    isLoadingDueReviews.value = false
    return
  }

  isLoadingDueReviews.value = true
  try {
    const results = await Promise.allSettled(
      candidateSubjects.map(async (subject) => ({
        subject,
        states: await reviewStore.loadSubjectStates(subject.id),
      })),
    )
    if (loginGeneration !== authStore.loginGeneration || requestGen !== reviewSummaryGeneration) return

    const nowMs = Date.now()
    const summaries: SubjectReviewSummaryItem[] = []
    for (const result of results) {
      if (result.status !== 'fulfilled') continue
      const { subject, states } = result.value
      const { dueCount, pendingLearningCount } = summarizeSubjectStates(states, nowMs)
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
    reviewSubjects.value = summaries
  } finally {
    if (loginGeneration === authStore.loginGeneration && requestGen === reviewSummaryGeneration) {
      isLoadingDueReviews.value = false
    }
  }
}

const totalDueReviewCount = computed(() => {
  return reviewSubjects.value.reduce((sum, item) => sum + item.totalCount, 0)
})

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
    limit: 4,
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

function formatDueDateInput(dueAt?: string): string {
  if (!dueAt) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(dueAt)) return dueAt
  const parsed = new Date(dueAt)
  if (Number.isNaN(parsed.getTime())) return ''
  const month = String(parsed.getMonth() + 1).padStart(2, '0')
  const day = String(parsed.getDate()).padStart(2, '0')
  return `${parsed.getFullYear()}-${month}-${day}`
}

const showTaskModal = ref(false)
const isCreatingTask = ref(false)

const showEditTaskModal = ref(false)
const isEditingTask = ref(false)
const editingTask = ref<Task | null>(null)

const editingTaskDueInput = computed(() => formatDueDateInput(editingTask.value?.dueAt))
const editTaskModalTitle = computed(() => t({ 'zh-CN': '编辑学习任务', en: 'Edit study task', ja: '学習タスクを編集' }))
const editTaskSubmitText = computed(() => t({ 'zh-CN': '保存修改', en: 'Save changes', ja: '変更を保存' }))

const availableSubjectsForTask = computed(() => subjectStore.subjects)

const openCreateTaskDialog = () => {
  showTaskModal.value = true
}

const openEditTaskDialog = (task: Task) => {
  editingTask.value = task
  showEditTaskModal.value = true
}

const handleAddTask = async (taskData: {
  name: string
  subjectId: string
  subjectName: string
  duration: number
  due?: string
  dueAt?: string
  desc?: string
}) => {
  if (isCreatingTask.value || !showTaskModal.value) return
  const loginGeneration = authStore.loginGeneration
  isCreatingTask.value = true
  try {
    await taskStore.addTask({
      title: taskData.name,
      subject: taskData.subjectName,
      description: taskData.desc || '',
      durationMinutes: taskData.duration,
      status: 'pending',
      subjectId: taskData.subjectId,
      dueAt: taskData.dueAt,
    })
    if (loginGeneration !== authStore.loginGeneration) return
    showTaskModal.value = false
    ElNotification({
      title: t({ 'zh-CN': '🎯 任务已生成', en: '🎯 Task created', ja: '🎯 タスクを作成しました' }),
      message: t({ 'zh-CN': '「{name}」已加入待安排列表。', en: '“{name}” was added to the unscheduled list.', ja: '「{name}」を未予定リストに追加しました。' }, { name: taskData.name }),
      type: 'success',
      position: 'top-right'
    })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    console.error('创建任务失败', error)
    ElNotification({
      title: t({ 'zh-CN': '创建任务失败', en: 'Could not create task', ja: 'タスクを作成できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '任务保存失败，请重试', en: 'Could not save the task. Try again.', ja: 'タスクを保存できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    isCreatingTask.value = false
  }
}

const handleUpdateTask = async (taskData: TaskFormSubmission) => {
  const target = editingTask.value
  if (!target?.id || isEditingTask.value || !showEditTaskModal.value) return
  const loginGeneration = authStore.loginGeneration
  isEditingTask.value = true
  try {
    await taskStore.updateTaskDetails(target.id, {
      title: taskData.name,
      subjectId: taskData.subjectId,
      durationMinutes: taskData.duration,
      dueAt: taskData.dueAt,
      description: taskData.desc ?? target.description,
    })
    if (loginGeneration !== authStore.loginGeneration) return
    showEditTaskModal.value = false
    editingTask.value = null
    ElNotification({
      title: t({ 'zh-CN': '任务已更新', en: 'Task updated', ja: 'タスクを更新しました' }),
      message: t({ 'zh-CN': '已保存「{name}」的修改。', en: 'Saved changes to “{name}”.', ja: '「{name}」の変更を保存しました。' }, { name: taskData.name }),
      type: 'success',
      position: 'top-right',
      duration: 2200,
    })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    console.error('更新任务失败', error)
    ElNotification({
      title: t({ 'zh-CN': '更新任务失败', en: 'Could not update task', ja: 'タスクを更新できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '修改保存失败，请重试', en: 'Could not save changes. Try again.', ja: '変更を保存できませんでした。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    isEditingTask.value = false
  }
}

const filteredPendingTasks = computed(() => {
  return [...pendingTasks.value].sort(comparePendingTasks)
})

const dayScheduledTasks = computed(() => {
  const tasks = getScheduledTasksForDay(selectedDay.value)
  return [...tasks].sort((a, b) => {
    const timeA = a.startTime ? getTaskTimeStr(a.startTime) : '99:99'
    const timeB = b.startTime ? getTaskTimeStr(b.startTime) : '99:99'
    return timeA.localeCompare(timeB)
  })
})

const unschedulingTaskIds = ref(new Set<string>())

const handleRemoveSchedule = async (task: Task) => {
  if (!task.id || unschedulingTaskIds.value.has(task.id)) return
  const loginGeneration = authStore.loginGeneration
  unschedulingTaskIds.value.add(task.id)
  try {
    await taskStore.unscheduleTask(task.id)
    if (loginGeneration !== authStore.loginGeneration) return
    ElNotification({ title: t({ 'zh-CN': '已移出日程', en: 'Removed from schedule', ja: '予定から外しました' }), type: 'success', position: 'top-right', duration: 2000 })
  } catch (error: unknown) {
    if (loginGeneration !== authStore.loginGeneration) return
    console.error('移出日程失败', error)
    const detail = error instanceof Error ? error.message : t({ 'zh-CN': '移出日程失败，请重试', en: 'Could not remove from schedule. Try again.', ja: '予定から外せませんでした。もう一度お試しください。' })
    ElNotification({ title: t({ 'zh-CN': '移出日程失败', en: 'Could not remove from schedule', ja: '予定から外せませんでした' }), message: detail, type: 'error', position: 'top-right', duration: 2500 })
  } finally {
    unschedulingTaskIds.value.delete(task.id)
  }
}

const deletingTaskIds = ref(new Set<string>())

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

const hydrateDashboardData = async () => {
  const loginGeneration = authStore.loginGeneration
  isInitialLoading.value = true
  try {
    await Promise.allSettled([
      knowledgeStore.fetchBlocks(),
      taskStore.fetchTasks(),
      subjectStore.loadSubjects(),
      sourceStore.loadSources?.() ?? Promise.resolve([]),
      pomodoroStore.initialize?.() ?? Promise.resolve(),
    ])
    if (loginGeneration !== authStore.loginGeneration) return
    refreshRecentEntries()
    await loadDueReviewsSummary()
  } finally {
    if (loginGeneration === authStore.loginGeneration) {
      isInitialLoading.value = false
    }
  }
}

watch(
  () => authStore.loginGeneration,
  () => {
    reviewSummaryGeneration += 1
    importAttemptGeneration += 1
    reviewSubjects.value = []
    isLoadingDueReviews.value = false
    pageDragDepth.value = 0
    showTaskModal.value = false
    showEditTaskModal.value = false
    editingTask.value = null
    blockDialogVisible.value = false
    selectedBlock.value = null
    showFileImportModal.value = false
    isImportingFile.value = false
    resetImportQueueState()
    savingTaskCompletions.value.clear()
    unschedulingTaskIds.value.clear()
    deletingTaskIds.value.clear()
    refreshRecentEntries()
  },
  { flush: 'sync' },
)

watch(
  [() => authStore.loginGeneration, () => subjectStore.subjects, () => recentBlocks.value.length],
  () => {
    refreshRecentEntries()
    void loadDueReviewsSummary()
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
  void loadDueReviewsSummary()
})
</script>

<style scoped>
/* ===== Root Layout (Two-Column Launchpad) ===== */
.dashboard-container {
  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1.22fr) minmax(350px, 1fr);
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--color-bg-page, #EEEEEE);
  padding: calc(18px - var(--card-padding-reduction));
  gap: calc(16px - var(--layout-gap-reduction));

  --color-primary-accent: var(--color-zen-sage, #8B9A6E);
  --color-primary-accent-hover: var(--color-sage-dark, #76855B);
  --accent-text-emphasis: #4f6338;
  --color-primary-light: rgba(139, 154, 110, 0.14);
  --accent-gradient: linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%);
  --surface-panel: var(--color-bg-primary, #F7F2EB);
  --surface-inner: var(--color-bg-tertiary, #FAF7F2);
  --card-border-color: var(--border-subtle, rgba(0, 0, 0, 0.08));
  --dashboard-card-shadow: 0 2px 8px -2px rgba(60, 72, 50, 0.04), 0 12px 28px -6px rgba(60, 72, 50, 0.07);
}

html.dark .dashboard-container {
  background: var(--color-bg-page, #191816);
  --accent-text-emphasis: #c5d4b7;
  --surface-panel: var(--color-bg-primary, #1f1e1c);
  --surface-inner: #292724;
  --card-border-color: rgba(230, 223, 216, 0.08);
  --dashboard-card-shadow: 0 4px 16px -2px rgba(0, 0, 0, 0.42), 0 16px 36px -8px rgba(0, 0, 0, 0.52);
}

/* ===== Page Drag Overlay ===== */
.dashboard-drop-overlay {
  position: absolute;
  inset: calc(14px - var(--card-padding-reduction));
  z-index: 40;
  border-radius: 18px;
  border: 2px dashed var(--color-primary-accent);
  background: rgba(247, 242, 235, 0.9);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

html.dark .dashboard-drop-overlay {
  background: rgba(31, 30, 28, 0.9);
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
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: var(--color-primary-light);
  color: var(--color-primary-accent);
  display: flex;
  align-items: center;
  justify-content: center;
}

.drop-overlay-title {
  font-size: var(--font-size-body-lg, 18px);
  font-weight: 750;
  color: var(--text-primary);
}

.drop-overlay-sub {
  font-size: var(--font-size-body-sm, 13px);
  color: var(--text-muted);
}

/* ===== Left Column: Today's Study Launchpad ===== */
.launchpad-column {
  display: flex;
  flex-direction: column;
  gap: calc(14px - var(--layout-gap-reduction));
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding-right: 2px;
}

.launchpad-hero {
  background: var(--surface-panel);
  border: 1px solid var(--card-border-color);
  border-radius: 16px;
  padding: calc(18px - var(--card-padding-reduction)) calc(20px - var(--card-padding-reduction));
  box-shadow: var(--dashboard-card-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex-shrink: 0;
}

.hero-top-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.welcome-title {
  font-size: calc(20px + var(--ui-font-size-adjustment));
  font-weight: 800;
  color: var(--text-primary);
  letter-spacing: -0.02em;
  margin: 0;
  min-width: 0;
}

.hero-date-chip {
  font-size: var(--font-size-caption, 12px);
  font-weight: 650;
  color: var(--text-muted);
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  border-radius: 9999px;
  padding: 4px 11px;
  white-space: nowrap;
  flex-shrink: 0;
}

.daily-brief-bar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: var(--font-size-body-sm, 13px);
  color: var(--text-secondary);
}

.brief-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-weight: 600;
}

.brief-item.is-urgent {
  color: #b45309;
  font-weight: 700;
}

html.dark .brief-item.is-urgent {
  color: #fbbf24;
}

.brief-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-muted);
  flex-shrink: 0;
}

.brief-dot.is-sage {
  background: var(--color-primary-accent);
}

.brief-dot.is-amber {
  background: #d97706;
}

.brief-sep {
  color: var(--text-muted);
  opacity: 0.6;
}

/* Shared Launchpad Cards */
.launchpad-card {
  background: var(--surface-panel);
  border: 1px solid var(--card-border-color);
  border-radius: 16px;
  padding: calc(16px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction));
  box-shadow: var(--dashboard-card-shadow);
  display: flex;
  flex-direction: column;
  gap: 12px;
  flex-shrink: 0;
}

.card-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.card-section-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.card-section-title {
  font-size: calc(13px + var(--ui-font-size-adjustment));
  font-weight: 750;
  color: var(--text-secondary);
  margin: 0;
  letter-spacing: 0.01em;
}

.section-count-pill {
  font-size: var(--font-size-caption, 12px);
  font-weight: 700;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  border-radius: 9999px;
  padding: 2px 9px;
  font-variant-numeric: tabular-nums;
}

.section-links-group {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.section-link-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  background: none;
  border: none;
  padding: 2px 4px;
  font-size: var(--font-size-caption, 12px);
  font-weight: 650;
  color: var(--text-muted);
  cursor: pointer;
  border-radius: 6px;
  transition: color var(--transition-fast), background-color var(--transition-fast);
}

.section-link-btn:hover {
  color: var(--color-primary-accent-hover);
  background: var(--color-primary-light);
}

html.dark .section-link-btn:hover {
  color: #e6dfd8;
}

/* Hero Quick Actions (Inline compact buttons inside Hero) */
.hero-actions-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  border-top: 1px solid var(--card-border-color);
  padding-top: 11px;
  margin-top: 2px;
}

.hero-action-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.hero-action-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: auto;
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--card-border-color);
  background: var(--surface-inner);
  color: var(--text-primary);
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 650;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.hero-action-btn:hover {
  border-color: rgba(139, 154, 110, 0.5);
  background: rgba(139, 154, 110, 0.1);
  transform: translateY(-1px);
}

.hero-action-btn.is-primary {
  background: var(--accent-gradient);
  border-color: transparent;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.28);
}

.hero-action-btn.is-primary:hover {
  opacity: 0.94;
  background: var(--accent-gradient);
}

.hero-action-btn.is-focus-running {
  border-color: rgba(139, 154, 110, 0.55);
  background: rgba(139, 154, 110, 0.14);
  color: var(--accent-text-emphasis);
}

.hero-action-btn.is-focus-running:hover {
  background: rgba(139, 154, 110, 0.22);
}

.live-focus-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--color-primary-accent);
  box-shadow: 0 0 0 3px rgba(139, 154, 110, 0.22);
}

.hero-drag-hint {
  font-size: var(--font-size-caption, 12px);
  color: var(--text-muted);
  white-space: nowrap;
}

/* Today's Due Reviews */
.review-launchpad-card {
  flex: 1 0 auto;
}

.review-status-line,
.continue-loading-line,
.continue-empty-line {
  font-size: var(--font-size-caption, 12px);
  color: var(--text-muted);
  padding: 4px 2px;
}

.review-subject-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.review-subject-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 13px;
  border-radius: 12px;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.review-subject-card:hover {
  border-color: rgba(139, 154, 110, 0.5);
  background: rgba(139, 154, 110, 0.1);
  transform: translateY(-1px);
}

.review-card-top {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.review-subject-icon {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: var(--color-primary-light);
  color: var(--color-primary-accent);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.review-subject-name {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.review-count-badge {
  font-size: var(--font-size-caption, 12px);
  font-weight: 750;
  color: #ffffff;
  background: var(--color-primary-accent);
  border-radius: 9999px;
  min-width: 24px;
  height: 22px;
  padding: 0 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.review-card-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.review-subject-breakdown {
  flex: 1;
  min-width: 0;
  font-size: var(--font-size-caption, 12px);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.review-go-cta {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: var(--font-size-caption, 12px);
  font-weight: 650;
  color: var(--accent-text-emphasis);
  flex-shrink: 0;
}

.review-cleared-banner {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 2px;
  color: var(--text-secondary);
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 600;
}

.review-cleared-icon {
  color: var(--color-primary-accent);
  flex-shrink: 0;
}

/* Continue Studying Grid */
.continue-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.continue-item-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 13px;
  border-radius: 12px;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  text-align: left;
  cursor: pointer;
  min-width: 0;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.continue-item-card:hover {
  border-color: rgba(139, 154, 110, 0.5);
  background: rgba(139, 154, 110, 0.1);
  transform: translateY(-1px);
}

.continue-item-top {
  display: flex;
  align-items: center;
  gap: 8px;
}

.continue-item-badge {
  width: 28px;
  height: 28px;
  border-radius: 8px;
  background: rgba(110, 136, 152, 0.14);
  color: #546e7a;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

html.dark .continue-item-badge {
  color: #a9c1cf;
}

.continue-item-badge.is-file {
  background: var(--color-primary-light);
  color: var(--color-primary-accent);
}

.continue-item-time {
  font-size: 11.5px;
  color: var(--text-muted);
  margin-left: auto;
  white-space: nowrap;
}

.continue-item-arrow {
  color: var(--text-muted);
  flex-shrink: 0;
  transition: transform 0.18s ease, color 0.18s ease;
}

.continue-item-card:hover .continue-item-arrow {
  color: var(--color-primary-accent);
  transform: translate(1px, -1px);
}

.continue-item-title {
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-item-meta {
  font-size: var(--font-size-caption, 12px);
  color: var(--text-muted);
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
  color: var(--text-secondary);
  font-weight: 600;
}

.onboarding-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}

.onboarding-step {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: 8px;
  padding: 12px;
  border-radius: 12px;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  transition: all 0.2s ease;
}

.onboarding-step:hover {
  border-color: rgba(139, 154, 110, 0.5);
  background: rgba(139, 154, 110, 0.08);
  transform: translateY(-1px);
}

.onboarding-step-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.step-index {
  width: 24px;
  height: 24px;
  border-radius: 50%;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-size: 12px;
  font-weight: 750;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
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
  color: var(--text-primary);
  line-height: 1.35;
}

.step-copy span {
  font-size: var(--font-size-caption, 12px);
  color: var(--text-muted);
  line-height: 1.4;
}

.step-arrow {
  color: var(--text-muted);
  flex-shrink: 0;
}

/* ===== Right Column: Schedule & Actionable To-Do List ===== */
.dashboard-right {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--surface-panel);
  border-radius: 16px;
  border: 1px solid var(--card-border-color);
  box-shadow: var(--dashboard-card-shadow);
}

/* Compact Timeline */
.compact-timeline {
  flex: 1.18;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: calc(18px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)) calc(12px - var(--card-padding-reduction));
}

.timeline-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 14px;
  flex-shrink: 0;
}

.timeline-title {
  font-size: calc(12.5px + var(--ui-font-size-adjustment));
  font-weight: 800;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin: 0;
}

.dashboard-time-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.db-view-toggle {
  display: flex;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  border-radius: 9999px;
  padding: 3px;
  gap: 2px;
}

.db-view-toggle-btn {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 650;
  padding: 4px 11px;
  border-radius: 9999px;
  cursor: pointer;
  outline: none;
  font-family: inherit;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  line-height: 1.2;
}

.db-view-toggle-btn:hover {
  color: var(--text-primary);
  background: rgba(139, 154, 110, 0.14);
}

.db-view-toggle-btn.is-active {
  background: var(--accent-gradient);
  color: #ffffff;
  font-weight: 750;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.3);
}

.db-day-selector {
  display: flex;
  justify-content: space-between;
  margin-bottom: 12px;
  padding: 0 2px;
  flex-shrink: 0;
}

.db-day-btn {
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  color: var(--text-secondary);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
}

.db-day-btn:active {
  transform: scale(0.92);
}

.db-day-week {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-muted);
  transition: color 0.15s ease;
}

.db-day-btn.is-today .db-day-week,
.db-day-btn.is-active .db-day-week {
  color: var(--accent-text-emphasis);
}

.db-day-date-circle {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1.5px solid transparent;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.db-day-date {
  font-size: 13.5px;
  font-weight: 650;
}

.db-day-btn.is-today .db-day-date-circle {
  border-color: var(--color-primary-accent);
  color: var(--accent-text-emphasis);
  background: rgba(139, 154, 110, 0.12);
}

.db-day-btn:hover .db-day-date-circle {
  background: rgba(139, 154, 110, 0.16);
  color: var(--text-primary);
  transform: translateY(-1px);
}

.db-day-btn.is-active .db-day-date-circle {
  border-color: transparent;
  background: var(--accent-gradient);
  color: #ffffff;
  box-shadow: 0 4px 12px rgba(125, 147, 114, 0.35);
}

.db-day-btn.is-active .db-day-date {
  font-weight: 800;
}

/* Week View */
.db-weekly-list-gantt {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: 1;
  overflow-y: auto;
  padding: 2px;
}

.db-weekly-day-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 12px;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  border-radius: var(--radius-md);
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.db-weekly-day-row:hover {
  border-color: var(--color-primary-accent);
  background: rgba(139, 154, 110, 0.1);
}

.db-weekly-day-row.is-today {
  border-color: var(--color-primary-accent);
  background: rgba(139, 154, 110, 0.08);
}

.db-weekly-row-label {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.db-weekly-row-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-primary);
}

.db-weekly-row-count {
  font-size: 12px;
  color: var(--text-muted);
}

.db-weekly-row-timeline {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.db-weekly-task-block {
  display: flex;
  flex-direction: column;
  padding: 4px 8px;
  border-left: 2.5px solid;
  background: rgba(139, 154, 110, 0.1);
  border-radius: 6px;
  flex-shrink: 0;
  min-width: 84px;
  max-width: 132px;
  box-sizing: border-box;
}

html.dark .db-weekly-task-block {
  background: rgba(255, 255, 255, 0.06);
}

.db-weekly-block-time {
  font-size: 11.5px;
  color: var(--text-muted);
  font-weight: 600;
}

.db-weekly-task-block.is-completed {
  opacity: 0.55;
  filter: grayscale(100%);
}

.db-weekly-task-block.is-completed .db-weekly-block-name {
  text-decoration: line-through;
  color: var(--text-muted);
}

.db-weekly-block-name {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.db-weekly-row-empty {
  font-size: 12px;
  color: var(--text-muted);
  opacity: 0.7;
  padding: 2px 0;
}

/* Mode & Day Slide Transitions */
.timeline-mode-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}

.timeline-day-mode-container,
.timeline-week-mode-container {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  height: 100%;
  width: 100%;
}

.timeline-mode-slide-forward-enter-active,
.timeline-mode-slide-backward-enter-active,
.timeline-slide-forward-enter-active,
.timeline-slide-backward-enter-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.timeline-mode-slide-forward-leave-active,
.timeline-mode-slide-backward-leave-active,
.timeline-slide-forward-leave-active,
.timeline-slide-backward-leave-active {
  transition: opacity 0.12s ease, transform 0.12s ease;
}

.timeline-mode-slide-forward-enter-from,
.timeline-slide-forward-enter-from {
  opacity: 0;
  transform: translateX(16px);
}

.timeline-mode-slide-forward-leave-to,
.timeline-slide-forward-leave-to {
  opacity: 0;
  transform: translateX(-14px);
}

.timeline-mode-slide-backward-enter-from,
.timeline-slide-backward-enter-from {
  opacity: 0;
  transform: translateX(-16px);
}

.timeline-mode-slide-backward-leave-to,
.timeline-slide-backward-leave-to {
  opacity: 0;
  transform: translateX(14px);
}

/* Scheduled Task List */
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
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px 2px 6px;
  height: 100%;
}

.scheduled-task-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  background: var(--surface-inner);
  border: 1px solid rgba(139, 154, 110, 0.28);
  border-left: 3px solid var(--color-primary-accent);
  border-radius: 12px;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.scheduled-task-card:hover {
  background: rgba(139, 154, 110, 0.12);
  border-color: rgba(139, 154, 110, 0.5);
  transform: translateY(-1px);
}

html.dark .scheduled-task-card {
  border-color: rgba(139, 154, 110, 0.22);
}

html.dark .scheduled-task-card:hover {
  background: #312f2b;
  border-color: rgba(139, 154, 110, 0.45);
}

.scheduled-task-card.is-completed {
  opacity: 0.56;
  filter: grayscale(100%);
}

.scheduled-task-card.is-completed .scheduled-task-title {
  text-decoration: line-through;
  color: var(--text-muted);
}

.scheduled-task-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  cursor: pointer;
}

.scheduled-task-content.is-completion-locked {
  cursor: not-allowed;
}

.scheduled-task-header {
  display: flex;
  align-items: center;
  gap: 7px;
  flex-wrap: wrap;
}

.scheduled-task-time {
  font-size: 12px;
  font-weight: 700;
  color: var(--accent-text-emphasis);
  background: rgba(139, 154, 110, 0.14);
  padding: 1.5px 7px;
  border-radius: 6px;
}

.scheduled-task-subject {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-muted);
  background: rgba(0, 0, 0, 0.04);
  padding: 1.5px 7px;
  border-radius: 6px;
}

html.dark .scheduled-task-subject {
  background: rgba(255, 255, 255, 0.07);
}

.scheduled-task-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.scheduled-task-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.task-icon-btn,
.scheduled-task-remove-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  opacity: 0.55;
  transition: all 0.18s ease;
  padding: 5px;
  border-radius: 7px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.scheduled-task-card:hover .task-icon-btn,
.scheduled-task-card:hover .scheduled-task-remove-btn,
.todo-item:hover .task-icon-btn,
.task-icon-btn:focus-visible,
.scheduled-task-remove-btn:focus-visible {
  opacity: 1;
}

.task-icon-btn:hover {
  color: var(--text-primary);
  background: rgba(0, 0, 0, 0.06);
}

html.dark .task-icon-btn:hover {
  background: rgba(255, 255, 255, 0.09);
}

.task-icon-btn.is-focus:hover {
  color: var(--color-primary-accent);
  background: rgba(139, 154, 110, 0.16);
}

.task-icon-btn.is-danger:hover,
.scheduled-task-remove-btn:hover {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.12);
}

.task-icon-btn:disabled,
.scheduled-task-remove-btn:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}

.empty-scheduled-state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px 16px;
  color: var(--text-muted);
  font-size: 12.5px;
  text-align: center;
}

/* Horizontal Divider */
.right-divider {
  height: 1px;
  background: var(--card-border-color);
  flex-shrink: 0;
  margin: 0 18px;
}

/* Actionable Todo Section */
.todo-section {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  padding: calc(14px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)) calc(16px - var(--card-padding-reduction));
}

.todo-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 10px;
  flex-shrink: 0;
}

.todo-title-group {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.todo-title {
  font-size: calc(12.5px + var(--ui-font-size-adjustment));
  font-weight: 800;
  color: var(--text-secondary);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  margin: 0;
}

.todo-count-badge {
  font-size: 11.5px;
  font-weight: 700;
  color: var(--text-muted);
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
  border-radius: 9999px;
  padding: 1px 7px;
  font-variant-numeric: tabular-nums;
}

.todo-fab-add-btn {
  background: var(--accent-gradient);
  color: #FFFFFF;
  border: none;
  border-radius: 50%;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.todo-fab-add-btn .fab-plus-icon {
  transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  flex-shrink: 0;
}

.todo-fab-add-btn:hover {
  transform: translateY(-1.5px) scale(1.06);
  box-shadow: 0 6px 14px rgba(139, 154, 110, 0.44);
}

.todo-fab-add-btn:hover .fab-plus-icon {
  transform: rotate(90deg);
}

.todo-jump-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 650;
  color: var(--accent-text-emphasis);
  background: rgba(139, 154, 110, 0.14);
  border: 1px solid rgba(139, 154, 110, 0.3);
  border-radius: 9999px;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  font-family: inherit;
  line-height: 1.4;
}

.todo-jump-btn:hover {
  background: rgba(139, 154, 110, 0.24);
  color: var(--text-primary);
}

.todo-list {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 2px 2px 6px;
}

.todo-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  border-radius: 12px;
  background: var(--surface-inner);
  border: 1px solid var(--card-border-color);
}

.todo-item:hover {
  background: rgba(139, 154, 110, 0.11);
  border-color: rgba(139, 154, 110, 0.46);
  transform: translateY(-1px);
}

html.dark .todo-item:hover {
  background: #312f2b;
  border-color: rgba(139, 154, 110, 0.42);
}

.todo-item.is-completed {
  opacity: 0.55;
  filter: grayscale(100%);
}

.todo-item.is-completed .todo-name {
  text-decoration: line-through;
  color: var(--text-muted);
}

.task-checkbox {
  width: 15px;
  height: 15px;
  border-radius: 4px;
  cursor: pointer;
  flex-shrink: 0;
  accent-color: var(--color-primary-accent);
}

.task-checkbox:disabled {
  cursor: not-allowed;
}

.todo-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
}

.todo-name {
  font-size: calc(13px + var(--ui-font-size-adjustment));
  font-weight: 650;
  color: var(--text-primary);
  flex: 1;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.todo-subject {
  background: rgba(139, 154, 110, 0.16);
  color: var(--text-primary);
  border: 1px solid rgba(139, 154, 110, 0.28);
  padding: 2px 8px;
  border-radius: 8px;
  font-size: 11.5px;
  font-weight: 650;
  flex: 0 1 auto;
  min-width: 0;
  max-width: 108px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.todo-due-badge {
  font-size: 11.5px;
  color: var(--text-muted);
  background: rgba(0, 0, 0, 0.04);
  padding: 2px 7px;
  border-radius: 6px;
  white-space: nowrap;
  flex-shrink: 0;
  font-weight: 600;
}

.todo-due-badge.is-overdue {
  color: #ef4444;
  background: rgba(239, 68, 68, 0.12);
  font-weight: 700;
}

html.dark .todo-due-badge {
  background: rgba(255, 255, 255, 0.07);
}

html.dark .todo-due-badge.is-overdue {
  color: #f87171;
  background: rgba(239, 68, 68, 0.22);
}

.todo-item-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.empty-pending {
  font-size: 12.5px;
  color: var(--text-muted);
  text-align: center;
  padding: 24px 0;
}

.empty-pending-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-weight: 600;
}

.empty-pending-icon {
  color: var(--color-primary-accent);
  flex-shrink: 0;
}

/* ===== Responsive Adaptation ===== */
@media (max-width: 1080px) {
  .dashboard-container {
    grid-template-columns: minmax(0, 1.05fr) minmax(330px, 1fr);
    padding: calc(12px - var(--card-padding-reduction));
    gap: calc(12px - var(--layout-gap-reduction));
  }

  .hero-action-btn {
    font-size: 12px;
    padding: 0 10px;
  }
}

@media (max-width: 820px) {
  .dashboard-container {
    grid-template-columns: 1fr;
    overflow-y: auto;
  }

  .launchpad-column {
    overflow-y: visible;
  }

  .dashboard-right {
    min-height: 520px;
  }

  .continue-grid,
  .review-subject-grid,
  .onboarding-steps {
    grid-template-columns: 1fr;
  }
}
</style>
