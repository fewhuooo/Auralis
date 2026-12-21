<template>
  <header class="zen-date-hero" :aria-label="greetingText">
    <div class="zen-masthead">
      <div class="zen-date-display" :title="todayDateChip">{{ heroMonthDay }}</div>
      <span class="zen-masthead-sep" aria-hidden="true"></span>
      <div class="zen-masthead-meta">
        <div class="zen-date-full">{{ heroFullDateLabel }}</div>
        <h1 class="zen-greeting-line">{{ heroCalmGreeting }}</h1>
      </div>
    </div>

    <div class="zen-summary-line">
      <span class="zen-summary-item">
        <span>{{ t({ 'zh-CN': '今日排期', en: 'Scheduled', ja: '今日の予定' }) }}</span>
        <strong class="zen-summary-num">{{ todayScheduledSummary.completed }}/{{ todayScheduledSummary.total }}</strong>
      </span>
      <span class="zen-summary-sep" aria-hidden="true">·</span>
      <span v-if="totalDueOnlyCount > 0" class="zen-summary-item">
        <span>{{ t({ 'zh-CN': '待复习', en: 'Due', ja: '要復習' }) }}</span>
        <strong class="zen-summary-num">{{ totalDueOnlyCount }}</strong>
      </span>
      <span v-else-if="totalDueReviewCount > 0" class="zen-summary-item">
        <span>{{ t({ 'zh-CN': '待学习', en: 'New', ja: '未学習' }) }}</span>
        <strong class="zen-summary-num">{{ totalDueReviewCount }}</strong>
      </span>
      <span v-else class="zen-summary-item">{{ t({ 'zh-CN': '复习已清零', en: 'Reviews cleared', ja: '復習クリア' }) }}</span>
      <template v-if="urgentDeadlineCount > 0">
        <span class="zen-summary-sep" aria-hidden="true">·</span>
        <span class="zen-summary-urgent">{{ t({ 'zh-CN': '临近截止 {count}', en: '{count} DDL', ja: '期限 {count}' }, { count: urgentDeadlineCount }) }}</span>
      </template>
      <span class="zen-summary-sep" aria-hidden="true">·</span>
      <span v-if="isPomodoroFocusRunning" class="zen-focus-live">
        <span class="live-focus-dot" aria-hidden="true"></span>
        <span>{{ t({ 'zh-CN': '专注中', en: 'Focusing', ja: '集中中' }) }}</span>
      </span>
      <span v-else-if="isPomodoroBreakRunning" class="zen-focus-live is-break">
        <span class="live-focus-dot" aria-hidden="true"></span>
        <span>{{ t({ 'zh-CN': '休息中', en: 'On break', ja: '休憩中' }) }}</span>
      </span>
      <span v-else class="zen-summary-item">
        <span>{{ t({ 'zh-CN': '专注', en: 'Focus', ja: '集中' }) }}</span>
        <strong class="zen-summary-num">{{ todayFocusLabel }}</strong>
      </span>
    </div>

    <div class="zen-quick-list" :aria-label="t({ 'zh-CN': '快捷操作', en: 'Quick actions', ja: 'クイック操作' })">
      <button
        type="button"
        class="zen-quick-btn is-primary"
        :aria-describedby="activeTooltipKey === 'hero-import' ? 'dashboard-zen-tooltip' : undefined"
        @click="emit('openImport')"
        @mouseenter="emit('showTooltip', $event, 'hero-import', t({ 'zh-CN': '点击导入，或将 PDF / Word / PPT 直接拖入首页任意位置', en: 'Click or drop PDF, Word, or PPT files anywhere on this page', ja: 'クリック、または PDF / Word / PPT を画面にドラッグして取り込み' }), 'bottom')"
        @mouseleave="emit('hideTooltip')"
        @focus="emit('showTooltip', $event, 'hero-import', t({ 'zh-CN': '点击导入，或将 PDF / Word / PPT 直接拖入首页任意位置', en: 'Click or drop PDF, Word, or PPT files anywhere on this page', ja: 'クリック、または PDF / Word / PPT を画面にドラッグして取り込み' }), 'bottom')"
        @blur="emit('hideTooltip')"
      >
        <IconPlus :size="14" :stroke-width="2" />
        <span>{{ t({ 'zh-CN': '导入资料', en: 'Import file', ja: '資料を取り込む' }) }}</span>
      </button>
      <button type="button" class="zen-quick-btn" data-timeline-popover-trigger @click="emit('openCreateTask', $event)">
        <IconPlus :size="14" :stroke-width="1.9" />
        <span>{{ t({ 'zh-CN': '速记待办', en: 'Quick to-do', ja: 'タスクを追加' }) }}</span>
      </button>
      <button
        type="button"
        class="zen-quick-btn"
        :class="{ 'is-focus-running': isPomodoroRunning, 'is-break': isPomodoroBreakRunning }"
        @click="emit('navigate', '/pomodoro')"
      >
        <span v-if="isPomodoroRunning" class="live-focus-dot" aria-hidden="true"></span>
        <IconPlayerPlay v-else :size="13" :stroke-width="1.9" />
        <span>{{ isPomodoroRunning
          ? (isPomodoroBreakRunning
            ? t({ 'zh-CN': '休息中', en: 'On break', ja: '休憩中' })
            : t({ 'zh-CN': '专注中', en: 'Focusing', ja: '集中中' }))
          : t({ 'zh-CN': '立即专注', en: 'Focus now', ja: '今すぐ集中' }) }}</span>
      </button>
      <button type="button" class="zen-quick-btn" @click="emit('navigate', '/asset')">
        <IconDatabase :size="14" :stroke-width="1.8" />
        <span>{{ t({ 'zh-CN': '资料库', en: 'Library', ja: '資料ライブラリ' }) }}</span>
      </button>
    </div>
  </header>
</template>

<script setup lang="ts">
import { IconDatabase, IconPlayerPlay, IconPlus } from '@tabler/icons-vue'
import type { ZenTooltipPlacement } from '@/composables/useZenTooltip'
import { t } from '@/i18n'

defineProps<{
  greetingText: string
  todayDateChip: string
  heroMonthDay: string
  heroFullDateLabel: string
  heroCalmGreeting: string
  todayScheduledSummary: { completed: number; total: number }
  totalDueOnlyCount: number
  totalDueReviewCount: number
  urgentDeadlineCount: number
  isPomodoroRunning: boolean
  isPomodoroFocusRunning: boolean
  isPomodoroBreakRunning: boolean
  todayFocusLabel: string
  activeTooltipKey: string | null
}>()

const emit = defineEmits<{
  openImport: []
  openCreateTask: [event: MouseEvent]
  navigate: [path: string]
  showTooltip: [event: Event, key: string, text: string, placement?: ZenTooltipPlacement]
  hideTooltip: []
}>()
</script>

<style scoped>
.zen-date-hero {
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  flex-shrink: 0;
  padding: 0 2px;
  box-sizing: border-box;
}

.zen-masthead {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 14px;
  max-width: 100%;
  min-width: 0;
}

.zen-date-display {
  font-size: clamp(42px, 3.6vw, 48px);
  font-weight: 300;
  line-height: 1;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.zen-masthead-sep {
  width: 1px;
  height: 34px;
  background: var(--hairline-divider);
  flex-shrink: 0;
}

.zen-masthead-meta {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  gap: 4px;
  min-width: 0;
}

.zen-date-full {
  font-size: calc(12px + var(--ui-font-size-adjustment));
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 1.3;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.zen-greeting-line {
  margin: 0;
  font-size: calc(15.5px + var(--ui-font-size-adjustment));
  font-weight: 500;
  letter-spacing: 0.02em;
  line-height: 1.35;
  color: var(--ink-primary);
}

.zen-summary-line {
  margin-top: 12px;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 8px;
  font-size: calc(12.5px + var(--ui-font-size-adjustment));
  font-weight: 400;
  color: var(--ink-muted);
  letter-spacing: 0.015em;
  font-variant-numeric: tabular-nums;
}

.zen-summary-item {
  display: inline-flex;
  align-items: baseline;
  gap: 4px;
  white-space: nowrap;
}

.zen-summary-num {
  font-weight: 500;
  color: var(--ink-secondary);
}

.zen-summary-sep {
  opacity: 0.45;
  user-select: none;
}

.zen-summary-urgent {
  color: #B45309;
  font-weight: 500;
  white-space: nowrap;
}

html.dark .zen-summary-urgent {
  color: #FBBF24;
}

.zen-focus-live {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

.zen-focus-live.is-break {
  color: #9C7146;
}

.live-focus-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--olive-accent);
  box-shadow: 0 0 0 3px rgba(107, 123, 92, 0.2);
}

.is-break .live-focus-dot {
  background: #C89B6D;
  box-shadow: 0 0 0 3px rgba(200, 155, 109, 0.22);
}

.zen-quick-list {
  margin-top: 14px;
  margin-left: -8px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  max-width: 100%;
}

.zen-quick-btn {
  height: 30px;
  padding: 0 10px 0 8px;
  border-radius: 7px;
  border: none;
  background: transparent;
  box-shadow: none;
  color: var(--ink-secondary);
  font-size: calc(13px + var(--ui-font-size-adjustment));
  font-weight: 400;
  letter-spacing: 0.02em;
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 8px;
  cursor: pointer;
  white-space: nowrap;
  font-family: inherit;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.zen-quick-btn svg {
  opacity: 0.72;
  flex-shrink: 0;
  transition: opacity 0.16s ease;
}

.zen-quick-btn:hover {
  background: rgba(44, 46, 43, 0.045);
  color: var(--ink-primary);
}

.zen-quick-btn:hover svg {
  opacity: 1;
}

html.dark .zen-quick-btn:hover {
  background: rgba(255, 255, 255, 0.06);
  color: var(--ink-primary);
}

.zen-quick-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

.zen-quick-btn.is-primary {
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

.zen-quick-btn.is-primary svg {
  opacity: 0.92;
}

.zen-quick-btn.is-primary:hover {
  background: rgba(107, 123, 92, 0.09);
  color: var(--accent-text-emphasis);
}

html.dark .zen-quick-btn.is-primary:hover {
  background: rgba(139, 154, 110, 0.14);
  color: var(--accent-text-emphasis);
}

.zen-quick-btn.is-focus-running {
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

.zen-quick-btn.is-focus-running:hover {
  background: rgba(107, 123, 92, 0.09);
  color: var(--accent-text-emphasis);
}

html.dark .zen-quick-btn.is-focus-running:hover {
  background: rgba(139, 154, 110, 0.14);
  color: var(--accent-text-emphasis);
}

@media (max-width: 1120px) {
  .zen-masthead {
    gap: 11px;
  }

  .zen-masthead-sep {
    height: 30px;
  }

  .zen-date-display {
    font-size: clamp(38px, 3.6vw, 44px);
  }

  .zen-greeting-line {
    font-size: calc(14.5px + var(--ui-font-size-adjustment));
  }
}

@media (max-width: 900px) {
  .zen-quick-list {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
  }
}
</style>
