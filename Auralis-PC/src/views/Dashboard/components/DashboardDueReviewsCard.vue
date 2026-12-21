<template>
  <section class="zen-panel review-panel">
    <div class="zen-panel-header">
      <div class="zen-panel-title-wrap">
        <h2 class="zen-panel-title">{{ t({ 'zh-CN': '今日待复习', en: 'Due for review', ja: '今日の復習' }) }}</h2>
      </div>
      <button type="button" class="zen-panel-link" @click="emit('navigateSubjects')">
        <span>{{ t({ 'zh-CN': '学科大厅', en: 'Subjects', ja: '科目一覧' }) }}</span>
        <IconChevronRight :size="12" :stroke-width="2" />
      </button>
    </div>

    <div v-if="isLoading && reviewSubjects.length === 0" class="review-panel-empty" role="status">
      {{ t({ 'zh-CN': '正在汇总各学科到期复习…', en: 'Checking due reviews across subjects…', ja: '科目ごとの復習予定を確認中…' }) }}
    </div>
    <div v-else-if="reviewSubjects.length > 0" class="review-panel-list" @scroll.passive="emit('hideTooltip')">
      <template v-if="dueReviewSubjects.length > 0">
        <button
          v-for="item in dueReviewSubjects"
          :key="item.subjectId"
          type="button"
          class="review-subject-row"
          :aria-describedby="activeTooltipKey === `review:${item.subjectId}` ? 'dashboard-zen-tooltip' : undefined"
          @click="emit('openReview', item)"
          @mouseenter="item.subjectName.length > 14 && emit('showTooltip', $event, `review:${item.subjectId}`, item.subjectName)"
          @mouseleave="emit('hideTooltip')"
          @focus="item.subjectName.length > 14 && emit('showTooltip', $event, `review:${item.subjectId}`, item.subjectName)"
          @blur="emit('hideTooltip')"
        >
          <span class="review-subject-name">{{ item.subjectName }}</span>
          <div class="review-row-right">
            <div class="review-pill-track" aria-hidden="true">
              <span class="review-pill-fill" :style="{ width: `${Math.max(12, getReviewDueBarPercent(item))}%` }"></span>
            </div>
            <span class="review-count-badge">{{ item.dueCount }}</span>
          </div>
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
          @click="emit('update:showZeroDueSubjects', !showZeroDueSubjects)"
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
            :aria-describedby="activeTooltipKey === `review:${item.subjectId}` ? 'dashboard-zen-tooltip' : undefined"
            @click="emit('openReview', item)"
            @mouseenter="item.subjectName.length > 14 && emit('showTooltip', $event, `review:${item.subjectId}`, item.subjectName)"
            @mouseleave="emit('hideTooltip')"
            @focus="item.subjectName.length > 14 && emit('showTooltip', $event, `review:${item.subjectId}`, item.subjectName)"
            @blur="emit('hideTooltip')"
          >
            <span class="review-subject-name">{{ item.subjectName }}</span>
            <div class="review-row-right">
              <span v-if="item.pendingLearningCount > 0" class="review-row-pending">
                {{ t({ 'zh-CN': '待学 {learn}', en: '{learn} new', ja: '未学習 {learn}' }, { learn: item.pendingLearningCount }) }}
              </span>
              <span class="review-count-badge is-zero">0</span>
            </div>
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
</template>

<script setup lang="ts">
import { IconChevronDown, IconChevronRight, IconCircleCheck } from '@tabler/icons-vue'
import type { ZenTooltipPlacement } from '@/composables/useZenTooltip'
import { t } from '@/i18n'
import type { SubjectReviewSummaryItem } from '../useDashboardReviewSummary'

defineProps<{
  isLoading: boolean
  reviewSubjects: SubjectReviewSummaryItem[]
  dueReviewSubjects: SubjectReviewSummaryItem[]
  zeroDueReviewSubjects: SubjectReviewSummaryItem[]
  showZeroDueSubjects: boolean
  getReviewDueBarPercent: (item: Pick<SubjectReviewSummaryItem, 'dueCount' | 'pendingLearningCount'>) => number
  activeTooltipKey: string | null
}>()

const emit = defineEmits<{
  'update:showZeroDueSubjects': [value: boolean]
  navigateSubjects: []
  openReview: [item: SubjectReviewSummaryItem]
  showTooltip: [event: Event, key: string, text: string, placement?: ZenTooltipPlacement]
  hideTooltip: []
}>()
</script>

<style scoped>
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
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  height: 44px;
  min-height: 44px;
  padding: 0 4px;
  border-radius: 6px;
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
  background: var(--todo-row-hover);
}

.review-subject-row:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: -2px;
}

.review-subject-row.is-zero-due .review-subject-name {
  color: var(--ink-secondary);
  font-weight: 400;
}

.review-subject-name {
  flex: 1;
  min-width: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment));
  font-weight: 500;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.review-row-right {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.review-row-pending {
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-pill-track {
  width: 52px;
  height: 8px;
  border-radius: 999px;
  background: #EAE9E4;
  overflow: hidden;
  flex-shrink: 0;
}

html.dark .review-pill-track {
  background: rgba(255, 255, 255, 0.1);
}

.review-pill-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: rgba(135, 152, 126, 0.55);
  transition: width 0.2s ease;
}

html.dark .review-pill-fill {
  background: rgba(139, 154, 110, 0.65);
}

.review-count-badge {
  min-width: 28px;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: #ECEBE6;
  color: var(--ink-primary);
  font-size: 12px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  line-height: 1;
}

html.dark .review-count-badge {
  background: rgba(255, 255, 255, 0.09);
  color: var(--ink-primary);
}

.review-count-badge.is-zero {
  background: transparent;
  color: var(--ink-muted);
  font-weight: 400;
}

.review-zero-due-group {
  display: flex;
  flex-direction: column;
  flex-shrink: 0;
  border-top: 1px solid var(--hairline-divider);
}

.review-zero-toggle-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  height: 36px;
  padding: 0 4px;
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
  background: var(--todo-row-hover);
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

.review-panel-empty,
.review-due-cleared-inline {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-muted);
  padding: 24px 0;
}

.review-cleared-content {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.review-cleared-icon {
  color: var(--olive-accent);
  flex-shrink: 0;
}
</style>
