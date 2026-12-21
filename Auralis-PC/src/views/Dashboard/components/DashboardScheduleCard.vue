<template>
  <section
    class="compact-timeline"
    :class="{ 'is-month-view': dashboardViewMode === 'month' }"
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
              @click="emit('shiftMonth', -1)"
            >
              <IconChevronLeft :size="13" />
            </button>
            <button type="button" class="db-today-btn" @click="emit('resetToday')">
              {{ t({ 'zh-CN': '今天', en: 'Today', ja: '今日' }) }}
            </button>
            <button
              type="button"
              class="db-cal-nav-btn"
              :aria-label="t({ 'zh-CN': '下一月', en: 'Next month', ja: '翌月' })"
              @click="emit('shiftMonth', 1)"
            >
              <IconChevronRight :size="13" />
            </button>
          </div>
        </template>

        <template v-else>
          <button type="button" class="db-back-month-btn" @click="emit('returnMonth')">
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
              @click="emit('shiftDay', -1)"
            >
              <IconChevronLeft :size="13" />
            </button>
            <button
              type="button"
              class="db-cal-nav-btn"
              :aria-label="t({ 'zh-CN': '后一天', en: 'Next day', ja: '翌日' })"
              @click="emit('shiftDay', 1)"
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
            @click="emit('setViewMode', 'month')"
          >
            {{ t({ 'zh-CN': '月', en: 'Month', ja: '月' }) }}
          </button>
          <button
            type="button"
            class="db-view-toggle-btn"
            :class="{ 'is-active': dashboardViewMode === 'day' }"
            @click="emit('setViewMode', 'day')"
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
            :current-now="currentNow"
            :tasks="allTasks"
            :readonly="true"
            :compact="true"
            @select-day="emit('openDay', $event)"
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
              @click="emit('openDay', day.dateKey)"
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
            <button type="button" class="empty-scheduled-action" @click="emit('openTimeline')">
              {{ t({ 'zh-CN': '前往排期', en: 'Open schedule', ja: '予定を開く' }) }}
              <IconChevronRight :size="12" :stroke-width="2" />
            </button>
          </div>

          <div v-else class="scheduled-task-viewport">
            <Transition :name="`timeline-slide-${timelineSlideDirection}`" mode="out-in">
              <div :key="selectedDateKey" class="scheduled-task-list">
                <div
                  v-for="task in dayScheduledTasks"
                  :key="task.id"
                  class="scheduled-task-card is-readonly"
                  :class="{
                    'is-completed': isCompletedScheduledTask(task),
                    'is-past': isScheduledTaskPast(task, currentNow) && !isCompletedScheduledTask(task),
                  }"
                >
                  <div class="scheduled-task-content">
                    <div class="scheduled-task-title">{{ formatTodoDisplayTitle(task.title, resolveTaskSubjectName(task)) }}</div>
                    <div class="scheduled-task-meta">
                      <span class="scheduled-task-time">{{ formatTaskTimeRange(task) }}</span>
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
                      <span v-if="resolveTaskSubjectName(task)" class="scheduled-task-subject">{{ resolveTaskSubjectName(task) }}</span>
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
</template>

<script setup lang="ts">
import { IconChevronLeft, IconChevronRight, IconMapPin } from '@tabler/icons-vue'
import TimelineMonthView from '@/components/timeline/TimelineMonthView.vue'
import { t } from '@/i18n'
import type { WeekDayInfo } from '@/services/taskSchedulePlanner'
import { isCompletedScheduledTask, isScheduledTaskPast } from '@/services/taskViewRules'
import type { Task } from '@/store/useTaskStore'
import { formatTodoDisplayTitle } from '../dashboardFormatters'

defineProps<{
  dashboardViewMode: 'month' | 'day'
  viewModeSlideDirection: 'forward' | 'backward'
  timelineSlideDirection: 'forward' | 'backward'
  scheduleMonthHeading: string
  scheduleMonthAnchor: Date
  selectedDateKey: string
  selectedDayHeading: string
  isSelectedDayToday: boolean
  selectedWeekDays: WeekDayInfo[]
  dayScheduledTasks: Task[]
  overlappingDayTaskIds: Set<string>
  allTasks: Task[]
  currentNow: Date
  formatTimelineDate: (dateKey: string, options: Intl.DateTimeFormatOptions) => string
  formatTaskTimeRange: (task: Task) => string
  resolveTaskSubjectName: (task?: Task | null) => string
}>()

const emit = defineEmits<{
  shiftMonth: [delta: number]
  resetToday: []
  returnMonth: []
  shiftDay: [delta: number]
  setViewMode: [mode: 'month' | 'day']
  openDay: [dateKey: string]
  openTimeline: []
}>()
</script>

<style scoped>
.compact-timeline {
  margin-top: auto;
  flex: 0 1 472px;
  height: 472px;
  max-height: 472px;
  min-height: 0;
  width: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  padding: 13px 15px;
}

.timeline-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  min-height: 26px;
  margin-bottom: 8px;
  flex-shrink: 0;
}

.timeline-header-left {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  overflow: hidden;
}

.timeline-title {
  font-size: calc(14.5px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.db-cal-nav {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex-shrink: 0;
}

.db-cal-nav-btn {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--ink-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: color 0.14s ease, background-color 0.14s ease;
}

.db-cal-nav-btn:hover {
  color: var(--ink-primary);
  background: rgba(139, 154, 110, 0.1);
}

.db-cal-nav-btn:focus-visible,
.db-today-btn:focus-visible,
.db-back-month-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

.db-today-btn,
.db-back-month-btn {
  height: 22px;
  padding: 0 8px;
  border-radius: 6px;
  border: none;
  background: transparent;
  color: var(--ink-secondary);
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: color 0.14s ease, background-color 0.14s ease;
}

.db-today-btn:hover,
.db-back-month-btn:hover {
  color: var(--ink-primary);
  background: rgba(139, 154, 110, 0.1);
}

.dashboard-time-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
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
  white-space: nowrap;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease;
  line-height: 1.3;
}

.db-view-toggle-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
  border-radius: 4px;
}

.db-view-toggle-btn:hover {
  color: var(--ink-primary);
}

.db-view-toggle-btn.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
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
.timeline-mode-slide-backward-enter-active {
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.timeline-mode-slide-forward-leave-active,
.timeline-mode-slide-backward-leave-active {
  transition: opacity 0.11s ease, transform 0.11s ease;
}

.timeline-mode-slide-forward-enter-from {
  opacity: 0;
  transform: translateX(14px);
}

.timeline-mode-slide-forward-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}

.timeline-mode-slide-backward-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}

.timeline-mode-slide-backward-leave-to {
  opacity: 0;
  transform: translateX(12px);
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

.db-day-selector {
  display: flex;
  justify-content: space-between;
  margin-bottom: 10px;
  padding: 0 2px;
  flex-shrink: 0;
}

.db-day-btn {
  background: transparent;
  border: none;
  padding: 0;
  cursor: pointer;
  color: var(--ink-secondary);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 3px;
}

.db-day-week {
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-muted);
}

.db-day-btn.is-today .db-day-week,
.db-day-btn.is-active .db-day-week {
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.db-day-date-circle {
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1.5px solid transparent;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
}

.db-day-date {
  font-size: 12px;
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
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 20px 0;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.empty-scheduled-sep {
  opacity: 0.6;
}

.empty-scheduled-action {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  background: none;
  border: none;
  padding: 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-secondary);
  cursor: pointer;
  font-family: inherit;
}

.empty-scheduled-action:hover {
  color: var(--olive-accent);
}

.scheduled-task-viewport {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  position: relative;
  overflow: hidden;
}

.timeline-slide-forward-enter-active,
.timeline-slide-backward-enter-active {
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.timeline-slide-forward-leave-active,
.timeline-slide-backward-leave-active {
  transition: opacity 0.11s ease, transform 0.11s ease;
}

.timeline-slide-forward-enter-from {
  opacity: 0;
  transform: translateX(14px);
}

.timeline-slide-forward-leave-to {
  opacity: 0;
  transform: translateX(-12px);
}

.timeline-slide-backward-enter-from {
  opacity: 0;
  transform: translateX(-14px);
}

.timeline-slide-backward-leave-to {
  opacity: 0;
  transform: translateX(12px);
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
  padding: 9px 12px;
  border-radius: var(--radius-sm);
  background: rgba(139, 154, 110, 0.14);
  border: 1px solid rgba(139, 154, 110, 0.28);
  border-left: 3px solid var(--color-zen-sage);
}

html.dark .scheduled-task-card {
  background: rgba(139, 154, 110, 0.18);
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

.scheduled-task-title {
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 500;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
  line-height: 1.3;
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
  color: var(--accent-text-emphasis);
  font-variant-numeric: tabular-nums;
}

.scheduled-overlap-tag,
.scheduled-done-tag {
  font-size: 10.5px;
  font-weight: 600;
  color: var(--accent-text-emphasis);
  background: rgba(139, 154, 110, 0.16);
  padding: 0 5px;
  border-radius: 4px;
}

.scheduled-task-location {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  font-size: 11px;
  color: var(--ink-muted);
  max-width: 110px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.scheduled-task-subject {
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-secondary);
  background: rgba(255, 255, 255, 0.55);
  padding: 0 5px;
  border-radius: 4px;
}

html.dark .scheduled-task-subject {
  background: rgba(255, 255, 255, 0.08);
}

@media (max-width: 900px) {
  .compact-timeline {
    flex: 0 0 auto;
    height: 400px;
  }
}

@media (max-height: 660px) {
  .compact-timeline {
    flex: 0 0 auto;
    min-height: 360px;
  }
}
</style>
