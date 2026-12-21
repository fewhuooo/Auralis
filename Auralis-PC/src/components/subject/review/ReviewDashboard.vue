<template>
  <div class="review-dashboard">
    <div class="review-dashboard__masthead-block">
      <!-- 顶行：轻量学科上下文与结课开关 -->
      <header class="review-dashboard__subject-bar">
        <div class="review-dashboard__subject-meta">
          <span class="review-dashboard__subject-name">{{ subjectName }}</span>
          <span class="review-dashboard__meta-sep" aria-hidden="true">·</span>
          <span v-if="concluded" class="review-dashboard__badge review-dashboard__badge--muted">
            {{ t(reviewMessages.concludedBadge) }}
          </span>
          <span
            v-else-if="courseEndDate && courseEndExpired"
            class="review-dashboard__badge review-dashboard__badge--muted"
          >
            {{ t(reviewMessages.courseEndExpired) }}
          </span>
          <span
            v-else-if="courseEndDate && courseEndRemainingDays !== null"
            class="review-dashboard__badge review-dashboard__badge--due"
          >
            {{ t(reviewMessages.courseEndCountdown, { days: courseEndRemainingDays }) }}
          </span>
          <span v-else-if="courseEndDate" class="review-dashboard__badge review-dashboard__badge--sage">
            {{ t(reviewMessages.courseEndLabel, { date: courseEndDate }) }}
          </span>
          <span v-else class="review-dashboard__badge review-dashboard__badge--sage">
            {{ t(reviewMessages.longTermBadge) }}
          </span>
        </div>

        <button
          type="button"
          class="review-dashboard__conclude-btn"
          :class="{ 'is-concluded': concluded }"
          :title="concluded ? t(reviewMessages.resumeTooltip) : t(reviewMessages.concludeTooltip)"
          :disabled="isUpdatingSetting || isLoading"
          @click="emit('toggle-conclude')"
        >
          <IconRotate v-if="concluded" :size="13.5" :stroke-width="1.9" class="review-dashboard__conclude-icon" />
          <IconCircleCheck v-else :size="13.5" :stroke-width="1.9" class="review-dashboard__conclude-icon" />
          <span>{{ concluded ? t(reviewMessages.resumeBtn) : t(reviewMessages.concludeBtn) }}</span>
        </button>
      </header>

      <div v-if="stateError" class="review-dashboard__notice review-dashboard__notice--error" role="alert">
        <span>{{ stateError }}</span>
        <button type="button" class="review-dashboard__notice-btn" :disabled="isLoading" @click="emit('retry')">
          {{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}
        </button>
      </div>

      <div v-if="syncError" class="review-dashboard__notice review-dashboard__notice--warn" role="status">
        <span>{{ t(reviewMessages.syncErrorLabel, { error: syncError }) }}</span>
      </div>

      <div v-if="conflictBlocks.length > 0" class="review-dashboard__notice review-dashboard__notice--error" role="alert">
        <div class="review-dashboard__conflict-list">
          <span>{{ t(reviewMessages.conflictBanner, { count: conflictBlocks.length }) }}</span>
          <div
            v-for="block in conflictBlocks"
            :key="block.id"
            class="review-dashboard__conflict-item"
          >
            <span class="review-dashboard__conflict-title">
              {{ block.title || t({ 'zh-CN': '未命名知识块', en: 'Untitled block', ja: '無題のブロック' }) }}
            </span>
            <button
              type="button"
              class="review-dashboard__notice-btn"
              :disabled="adoptingConflictIds.has(block.id)"
              @click="emit('adopt-conflict', block.id)"
            >
              {{ adoptingConflictIds.has(block.id)
                ? t({ 'zh-CN': '处理中…', en: 'Adopting…', ja: '処理中…' })
                : t(reviewMessages.adoptCloudBtn) }}
            </button>
          </div>
        </div>
      </div>

      <template v-if="totalCount > 0">
        <!-- 无框主焦点行（对齐首页 DashboardHeroHeader 语法） -->
        <div class="review-dashboard__focal-row">
          <div class="review-dashboard__masthead">
            <div class="review-dashboard__display-num">{{ matchedCount }}</div>
            <span class="review-dashboard__masthead-sep" aria-hidden="true"></span>
            <div class="review-dashboard__masthead-copy">
              <h2 class="review-dashboard__headline">{{ headlineText }}</h2>
              <p class="review-dashboard__desc">{{ descriptionText }}</p>
            </div>
          </div>

          <button
            type="button"
            class="review-dashboard__start-btn"
            :disabled="isLoading || matchedCount === 0"
            @click="emit('start')"
          >
            <IconPlayerPlay :size="15" :stroke-width="2.1" class="review-dashboard__start-icon" />
            <span>{{ startButtonLabel }}</span>
          </button>
        </div>

        <!-- 2 模式切换 Tab + 来源下拉 -->
        <div class="review-dashboard__mode-row">
          <div class="review-dashboard__mode-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              :aria-selected="mode === 'continuous'"
              class="review-dashboard__mode-tab"
              :class="{ 'is-active': mode === 'continuous' }"
              @click="emit('update:mode', 'continuous')"
            >
              <span>{{ t(reviewMessages.modeContinuous) }}</span>
              <span class="review-dashboard__mode-count">{{ modeCounts.continuous }}</span>
            </button>

            <button
              type="button"
              role="tab"
              :aria-selected="mode === 'practice'"
              class="review-dashboard__mode-tab"
              :class="{ 'is-active': mode === 'practice' }"
              @click="emit('update:mode', 'practice')"
            >
              <span>{{ t(reviewMessages.modePractice) }}</span>
              <span class="review-dashboard__mode-tag">{{ t(reviewMessages.practiceTag) }}</span>
              <span class="review-dashboard__mode-count">{{ modeCounts.practice }}</span>
            </button>
          </div>

          <div
            v-if="sourceOptions.length > 0"
            ref="sourceDropdownRef"
            class="review-dashboard__source-dropdown"
          >
            <button
              type="button"
              class="review-dashboard__source-trigger"
              aria-haspopup="listbox"
              :aria-expanded="isSourceMenuOpen"
              @click="isSourceMenuOpen = !isSourceMenuOpen"
            >
              <span class="review-dashboard__source-label">{{ selectedSourceLabel }}</span>
              <IconChevronDown
                :size="13"
                :stroke-width="2"
                class="review-dashboard__source-chevron"
                :class="{ 'is-open': isSourceMenuOpen }"
              />
            </button>

            <div v-if="isSourceMenuOpen" class="review-dashboard__source-menu" role="listbox">
              <button
                type="button"
                role="option"
                class="review-dashboard__source-option"
                :class="{ 'is-selected': sourceFilterId === null }"
                :aria-selected="sourceFilterId === null"
                @click="selectSource(null)"
              >
                {{ t(reviewMessages.sourceFilterAll) }}
              </button>
              <button
                v-for="src in sourceOptions"
                :key="src.id"
                type="button"
                role="option"
                class="review-dashboard__source-option"
                :class="{ 'is-selected': sourceFilterId === src.id }"
                :aria-selected="sourceFilterId === src.id"
                :title="src.name"
                @click="selectSource(src.id)"
              >
                {{ src.name }}
              </button>
            </div>
          </div>
        </div>
      </template>
    </div>

    <div v-if="isLoading && totalCount === 0" class="review-dashboard__empty" role="status">
      <div class="review-dashboard__spinner"></div>
      <span>{{ t(reviewMessages.loading) }}</span>
    </div>

    <div v-else-if="totalCount === 0" class="review-dashboard__empty">
      <div class="review-dashboard__empty-badge">
        <IconBook :size="22" :stroke-width="1.7" />
      </div>
      <h3>{{ t(reviewMessages.emptyTitle) }}</h3>
      <p>{{ t(reviewMessages.emptyHint) }}</p>
    </div>

    <template v-else>
      <div class="review-dashboard__canvas-divider" aria-hidden="true"></div>

      <!-- 纯白平卡双列（对齐首页 .zen-panel） -->
      <div class="review-dashboard__panels">
        <section class="review-dashboard__panel">
          <div class="review-dashboard__panel-head">
            <h3 class="review-dashboard__panel-title">{{ t(reviewMessages.masteryProgressTitle) }}</h3>
            <span class="review-dashboard__panel-meta">{{ masteredCount }} / {{ totalCount }}</span>
          </div>

          <div class="review-dashboard__mastery-body">
            <div class="review-dashboard__mastery-pct">
              <strong>{{ masteredPercent }}</strong><small>%</small>
            </div>
            <div
              class="review-dashboard__bar-track"
              role="progressbar"
              :aria-valuenow="masteredCount"
              :aria-valuemin="0"
              :aria-valuemax="totalCount"
            >
              <div
                v-if="distribution.pendingPct > 0"
                class="review-dashboard__bar-seg review-dashboard__bar-seg--learning"
                :style="{ width: `${distribution.pendingPct}%` }"
              ></div>
              <div
                v-if="distribution.reviewingPct > 0"
                class="review-dashboard__bar-seg review-dashboard__bar-seg--reviewing"
                :style="{ width: `${distribution.reviewingPct}%` }"
              ></div>
              <div
                v-if="distribution.masteredPct > 0"
                class="review-dashboard__bar-seg review-dashboard__bar-seg--mastered"
                :style="{ width: `${distribution.masteredPct}%` }"
              ></div>
            </div>
          </div>

          <div class="review-dashboard__stats-row">
            <div class="review-dashboard__stat" :class="{ 'is-due-active': dueCount > 0 }">
              <span class="review-dashboard__stat-label">
                <i class="review-dashboard__dot review-dashboard__dot--due"></i>
                {{ t(reviewMessages.dueLabel) }}
              </span>
              <strong>{{ dueCount }}</strong>
            </div>

            <div class="review-dashboard__stat">
              <span class="review-dashboard__stat-label">
                <i class="review-dashboard__dot review-dashboard__dot--learning"></i>
                {{ t(reviewMessages.learningLabel) }}
              </span>
              <strong>{{ learningCount }}</strong>
            </div>

            <div class="review-dashboard__stat">
              <span class="review-dashboard__stat-label">
                <i class="review-dashboard__dot review-dashboard__dot--reviewing"></i>
                {{ t(reviewMessages.reviewingLabel) }}
              </span>
              <strong>{{ reviewingCount }}</strong>
            </div>

            <div class="review-dashboard__stat is-mastered">
              <span class="review-dashboard__stat-label">
                <i class="review-dashboard__dot review-dashboard__dot--mastered"></i>
                {{ t(reviewMessages.masteredLabel) }}
              </span>
              <strong>{{ masteredCount }}</strong>
            </div>
          </div>
        </section>

        <section class="review-dashboard__panel">
          <div class="review-dashboard__panel-head">
            <h3 class="review-dashboard__panel-title">{{ t(reviewMessages.queuePreviewTitle) }}</h3>
            <button
              v-if="previewItems.length > PEEK_LIMIT"
              type="button"
              class="review-dashboard__panel-link"
              :aria-expanded="isQueueOpen"
              @click="isQueueOpen = !isQueueOpen"
            >
              {{ isQueueOpen
                ? t(reviewMessages.collapseShort)
                : t(reviewMessages.viewAllQueueShort, { count: previewItems.length }) }}
            </button>
          </div>

          <ul v-if="peekItems.length > 0" class="review-dashboard__peek-list">
            <li v-for="(item, index) in peekItems" :key="item.id">
              <button
                type="button"
                class="review-dashboard__peek-row"
                :title="t(reviewMessages.queueStartHere)"
                @click="emit('start-from-card', item.id)"
              >
                <span class="review-dashboard__queue-index">{{ String(index + 1).padStart(2, '0') }}</span>
                <span class="review-dashboard__peek-name">{{ item.title }}</span>
                <i
                  class="review-dashboard__status-dot"
                  :class="`is-${item.bucket}`"
                  :title="previewBadgeText(item)"
                ></i>
                <IconArrowRight :size="13" :stroke-width="1.9" class="review-dashboard__queue-arrow" aria-hidden="true" />
              </button>
            </li>
          </ul>

          <div v-else class="review-dashboard__peek-empty">
            <IconCircleCheck :size="18" :stroke-width="1.8" class="review-dashboard__cleared-icon" />
            <span>{{ sourceFilterId ? t(reviewMessages.noCardsInSourceHint) : t(reviewMessages.allMasteredTitle) }}</span>
            <button
              v-if="mode === 'continuous' && totalCount > 0"
              type="button"
              class="review-dashboard__inline-link"
              @click="emit('update:mode', 'practice')"
            >
              {{ t(reviewMessages.switchToPracticeBtn) }}
            </button>
          </div>
        </section>
      </div>

      <!-- 按需展开的完整队列抽屉（默认折叠） -->
      <section v-if="isQueueOpen && previewItems.length > PEEK_LIMIT" class="review-dashboard__queue-drawer">
        <ul class="review-dashboard__queue-list">
          <li v-for="(item, index) in previewItems" :key="item.id">
            <button
              type="button"
              class="review-dashboard__queue-row"
              :title="t(reviewMessages.queueStartHere)"
              @click="emit('start-from-card', item.id)"
            >
              <span class="review-dashboard__queue-index">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="review-dashboard__queue-name">{{ item.title }}</span>
              <span v-if="item.sourceName" class="review-dashboard__queue-source">{{ item.sourceName }}</span>
              <span
                class="review-dashboard__queue-status"
                :class="`review-dashboard__queue-status--${item.bucket}`"
              >
                <i class="review-dashboard__status-dot" :class="`is-${item.bucket}`"></i>
                <span>{{ previewBadgeText(item) }}</span>
              </span>
              <IconArrowRight :size="14" :stroke-width="1.9" class="review-dashboard__queue-arrow" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import {
  IconArrowRight,
  IconBook,
  IconChevronDown,
  IconCircleCheck,
  IconPlayerPlay,
  IconRotate,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import type { ReviewCardBucket } from '@/services/localCore'
import { computeMasteryDistribution } from '@/utils/statsMetrics'
import { reviewMessages, type ReviewMode } from './reviewMessages'

export interface ReviewPreviewItem {
  id: string
  title: string
  sourceName: string
  bucket: ReviewCardBucket
  retrievability: number | null
}

const PEEK_LIMIT = 3

const props = defineProps<{
  subjectName: string
  totalCount: number
  learningCount: number
  reviewingCount: number
  dueCount: number
  masteredCount: number
  concluded: boolean
  courseEndDate: string | null
  courseEndRemainingDays: number | null
  courseEndExpired: boolean
  isUpdatingSetting: boolean
  mode: ReviewMode
  sourceFilterId: string | null
  sourceOptions: Array<{ id: string; name: string }>
  modeCounts: Record<ReviewMode, number>
  matchedCount: number
  previewItems: ReviewPreviewItem[]
  conflictBlocks: Array<{ id: string; title: string }>
  adoptingConflictIds: Set<string>
  syncError: string | null
  stateError: string | null
  isLoading: boolean
}>()

const emit = defineEmits<{
  'update:mode': [value: ReviewMode]
  'update:sourceFilterId': [value: string | null]
  start: []
  'start-from-card': [blockId: string]
  'toggle-conclude': []
  'adopt-conflict': [blockId: string]
  retry: []
}>()

const isQueueOpen = ref(false)
const isSourceMenuOpen = ref(false)
const sourceDropdownRef = ref<HTMLElement | null>(null)

const distribution = computed(() =>
  computeMasteryDistribution(props.learningCount, props.reviewingCount, props.masteredCount),
)

const masteredPercent = computed(() => {
  if (props.totalCount <= 0) return 0
  return Math.round((props.masteredCount / props.totalCount) * 100)
})

const headlineText = computed(() => {
  if (props.mode === 'practice') return t(reviewMessages.modePracticeHeadline)
  if (props.matchedCount === 0 && !props.sourceFilterId) return t(reviewMessages.allMasteredTitle)
  return t(reviewMessages.modeContinuousHeadline)
})

const descriptionText = computed(() => {
  if (props.mode === 'practice') return t(reviewMessages.modePracticeDesc)
  if (props.matchedCount === 0 && !props.sourceFilterId) return t(reviewMessages.allMasteredHint)
  return t(reviewMessages.modeContinuousDesc)
})

const startButtonLabel = computed(() =>
  props.mode === 'practice'
    ? t(reviewMessages.startPracticeBtn)
    : t(reviewMessages.startBtn),
)

const selectedSourceLabel = computed(() => {
  if (!props.sourceFilterId) return t(reviewMessages.sourceFilterAll)
  return props.sourceOptions.find((src) => src.id === props.sourceFilterId)?.name
    ?? t(reviewMessages.sourceFilterAll)
})

const peekItems = computed(() => props.previewItems.slice(0, PEEK_LIMIT))

function selectSource(sourceId: string | null): void {
  isSourceMenuOpen.value = false
  emit('update:sourceFilterId', sourceId)
}

function previewBadgeText(item: ReviewPreviewItem): string {
  if (item.bucket === 'learning') return t(reviewMessages.newCardTag)
  if (item.bucket === 'due') return t(reviewMessages.dueLabel)
  if (item.bucket === 'mastered') return t(reviewMessages.masteredLabel)
  if (item.retrievability !== null) {
    return t(reviewMessages.retentionLabel, {
      pct: Math.max(0, Math.min(100, Math.round(item.retrievability * 100))),
    })
  }
  return t(reviewMessages.reviewingLabel)
}

function handleDocumentClick(event: MouseEvent): void {
  if (!isSourceMenuOpen.value) return
  const root = sourceDropdownRef.value
  const target = event.target
  if (root && target instanceof Node && root.contains(target)) return
  isSourceMenuOpen.value = false
}

function handleDocumentKeydown(event: KeyboardEvent): void {
  if (isSourceMenuOpen.value && event.key === 'Escape') {
    isSourceMenuOpen.value = false
  }
}

watch(
  () => props.previewItems.length,
  (count) => {
    if (count <= PEEK_LIMIT) isQueueOpen.value = false
  },
)

onMounted(() => {
  if (typeof document !== 'undefined') {
    document.addEventListener('click', handleDocumentClick)
    document.addEventListener('keydown', handleDocumentKeydown)
  }
})

onUnmounted(() => {
  if (typeof document !== 'undefined') {
    document.removeEventListener('click', handleDocumentClick)
    document.removeEventListener('keydown', handleDocumentKeydown)
  }
})
</script>

<style scoped>
.review-dashboard {
  width: min(90%, 980px);
  max-width: 980px;
  margin: auto;
  padding: 28px 24px 40px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

/* 无框顶部区域（直接落在 #F7F6F3 / #181816 画布上，对齐首页 DashboardHeroHeader） */
.review-dashboard__masthead-block {
  display: flex;
  flex-direction: column;
}

.review-dashboard__subject-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-dashboard__subject-meta {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.review-dashboard__subject-name {
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-secondary);
}

.review-dashboard__meta-sep {
  color: var(--ink-muted);
  opacity: 0.45;
}

.review-dashboard__badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

.review-dashboard__badge--muted {
  color: var(--ink-muted);
  background: var(--surface-subtle);
}

.review-dashboard__badge--sage {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-dashboard__badge--due {
  color: var(--due-accent);
  background: var(--due-tint);
}

.review-dashboard__conclude-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  margin-right: -8px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.review-dashboard__conclude-icon {
  opacity: 0.78;
  transition: opacity 0.15s ease;
}

.review-dashboard__conclude-btn:hover:not(:disabled) {
  background: rgba(44, 46, 43, 0.045);
  color: var(--ink-primary);
}

.review-dashboard__conclude-btn:hover:not(:disabled) .review-dashboard__conclude-icon {
  opacity: 1;
}

:global(html.dark) .review-dashboard__conclude-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.06);
}

.review-dashboard__conclude-btn.is-concluded {
  color: var(--accent-text-emphasis);
}

.review-dashboard__conclude-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* 提示条 */
.review-dashboard__notice {
  margin-top: 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  color: var(--ink-secondary);
  font-size: 13px;
  line-height: 1.45;
}

.review-dashboard__notice--warn {
  border-color: rgba(196, 154, 108, 0.42);
  color: var(--due-accent);
}

.review-dashboard__notice--error {
  border-color: rgba(200, 85, 80, 0.35);
  color: var(--tone-again);
}

.review-dashboard__notice-btn {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 8px;
  padding: 4px 12px;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: opacity 0.15s ease;
}

.review-dashboard__notice-btn:hover:not(:disabled) {
  opacity: 0.8;
}

.review-dashboard__notice-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.review-dashboard__conflict-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.review-dashboard__conflict-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-dashboard__conflict-title {
  color: var(--ink-primary);
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 主焦点行（无外框，大号细体数字 + 细竖线 + 主操作按钮） */
.review-dashboard__focal-row {
  margin-top: 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 24px;
}

.review-dashboard__masthead {
  display: flex;
  align-items: center;
  gap: 18px;
  min-width: 0;
}

.review-dashboard__display-num {
  font-size: clamp(46px, 4.4vw, 56px);
  font-weight: 300;
  line-height: 1;
  letter-spacing: -0.03em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.review-dashboard__masthead-sep {
  width: 1px;
  height: 42px;
  background: var(--card-border-subtle);
  flex-shrink: 0;
}

.review-dashboard__masthead-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.review-dashboard__headline {
  margin: 0;
  font-size: calc(16px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  letter-spacing: 0.015em;
  line-height: 1.3;
  color: var(--ink-primary);
}

.review-dashboard__desc {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: var(--ink-muted);
}

.review-dashboard__start-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 42px;
  padding: 0 24px;
  border: none;
  border-radius: 9px;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.review-dashboard__start-btn:hover:not(:disabled) {
  background: var(--olive-solid-hover);
}

.review-dashboard__start-btn:disabled {
  background: var(--surface-subtle);
  color: var(--ink-muted);
  cursor: not-allowed;
}

.review-dashboard__start-icon {
  flex-shrink: 0;
}

/* 2 模式切换条 */
.review-dashboard__mode-row {
  margin-top: 26px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
}

.review-dashboard__mode-tabs {
  display: inline-flex;
  align-items: center;
  gap: 22px;
}

.review-dashboard__mode-tab {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 4px 0 10px;
  margin-bottom: -1px;
  color: var(--ink-muted);
  font-size: 13.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  z-index: 1;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.review-dashboard__mode-tab:hover {
  color: var(--ink-primary);
}

.review-dashboard__mode-tab.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

.review-dashboard__mode-tag {
  padding: 1px 6px;
  border-radius: 5px;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-size: 10.5px;
  font-weight: 500;
  line-height: 1.4;
}

.review-dashboard__mode-tab.is-active .review-dashboard__mode-tag {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-dashboard__mode-count {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__mode-tab.is-active .review-dashboard__mode-count {
  color: var(--accent-text-emphasis);
}

.review-dashboard__source-dropdown {
  position: relative;
  flex-shrink: 0;
  margin-bottom: 6px;
}

.review-dashboard__source-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  max-width: 220px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.review-dashboard__source-trigger:hover {
  background: var(--surface-card);
  border-color: var(--card-border-subtle);
  color: var(--ink-primary);
}

.review-dashboard__source-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-dashboard__source-chevron {
  flex-shrink: 0;
  transition: transform 0.16s ease;
}

.review-dashboard__source-chevron.is-open {
  transform: rotate(180deg);
}

.review-dashboard__source-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  min-width: 156px;
  max-width: 260px;
  max-height: 260px;
  overflow-y: auto;
  padding: 4px;
  border-radius: 10px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 30;
}

:global(html.dark) .review-dashboard__source-menu {
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
}

.review-dashboard__source-option {
  width: 100%;
  text-align: left;
  padding: 6px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.review-dashboard__source-option:hover {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.review-dashboard__source-option.is-selected {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

/* 细横线分割（对齐首页 .zen-canvas-divider） */
.review-dashboard__canvas-divider {
  height: 1px;
  width: 100%;
  background: var(--card-border-subtle);
  margin: 0 0 22px;
  flex-shrink: 0;
}

/* 空态 / 加载态 */
.review-dashboard__empty {
  margin-top: 24px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 280px;
  padding: 56px 24px;
  border-radius: 14px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  text-align: center;
  color: var(--ink-muted);
}

.review-dashboard__empty-badge {
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 2px;
}

.review-dashboard__empty h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-dashboard__empty p {
  margin: 0;
  max-width: 380px;
  font-size: 13px;
  line-height: 1.55;
}

.review-dashboard__spinner {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: 2px solid var(--card-border-subtle);
  border-top-color: var(--olive-accent);
  animation: review-spin 0.8s linear infinite;
}

@keyframes review-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 纯白平卡双列（对齐 Dashboard .zen-panel） */
.review-dashboard__panels {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
}

.review-dashboard__panel {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 16px;
  min-width: 0;
  min-height: 214px;
  padding: 20px 24px;
  border-radius: 14px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  box-sizing: border-box;
}

:global(html.dark) .review-dashboard__panel {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
}

.review-dashboard__panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.review-dashboard__panel-title {
  margin: 0;
  font-size: calc(15px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  letter-spacing: 0.015em;
  color: var(--ink-primary);
}

.review-dashboard__panel-meta {
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__panel-link {
  border: none;
  background: transparent;
  padding: 2px 4px;
  border-radius: 5px;
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: color 0.15s ease;
}

.review-dashboard__panel-link:hover {
  color: var(--ink-primary);
}

.review-dashboard__mastery-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.review-dashboard__mastery-pct {
  display: inline-flex;
  align-items: baseline;
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.review-dashboard__mastery-pct strong {
  font-size: 32px;
  font-weight: 300;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
}

.review-dashboard__mastery-pct small {
  font-size: 14px;
  font-weight: 400;
  color: var(--ink-muted);
  margin-left: 2px;
}

.review-dashboard__bar-track {
  display: flex;
  height: 6px;
  width: 100%;
  border-radius: 999px;
  overflow: hidden;
  background: var(--hairline-divider);
}

.review-dashboard__bar-seg {
  height: 100%;
  transition: width 0.36s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-dashboard__bar-seg--learning {
  background: var(--mastery-new-fill);
}

.review-dashboard__bar-seg--reviewing {
  background: var(--mastery-reviewing-fill);
}

.review-dashboard__bar-seg--mastered {
  background: var(--olive-accent);
}

.review-dashboard__stats-row {
  padding-top: 14px;
  border-top: 1px solid var(--hairline-divider);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.review-dashboard__stat {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.review-dashboard__stat-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--ink-muted);
  white-space: nowrap;
}

.review-dashboard__stat strong {
  font-size: 17px;
  font-weight: 600;
  line-height: 1.1;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__stat.is-due-active strong {
  color: var(--due-accent);
}

.review-dashboard__stat.is-mastered strong {
  color: var(--accent-text-emphasis);
}

.review-dashboard__dot {
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
}

.review-dashboard__dot--due {
  background: var(--due-accent);
}

.review-dashboard__dot--learning {
  background: var(--mastery-new-fill);
}

.review-dashboard__dot--reviewing {
  background: var(--mastery-reviewing-fill);
}

.review-dashboard__dot--mastered {
  background: var(--olive-accent);
}

/* 右卡：即将出题（对齐 DashboardDueReviewsCard 44px 行） */
.review-dashboard__peek-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  flex: 1;
}

.review-dashboard__peek-list li {
  border-bottom: 1px solid var(--hairline-divider);
}

.review-dashboard__peek-list li:last-child {
  border-bottom: none;
}

.review-dashboard__peek-row {
  width: 100%;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.review-dashboard__peek-row:hover {
  background: rgba(44, 46, 43, 0.03);
}

:global(html.dark) .review-dashboard__peek-row:hover {
  background: rgba(255, 255, 255, 0.04);
}

.review-dashboard__peek-name {
  flex: 1;
  min-width: 0;
  font-size: calc(13.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-dashboard__peek-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-muted);
  text-align: center;
  padding: 12px 0;
}

.review-dashboard__cleared-icon {
  color: var(--olive-accent);
}

.review-dashboard__inline-link {
  border: none;
  background: transparent;
  padding: 0;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  color: var(--accent-text-emphasis);
  cursor: pointer;
}

.review-dashboard__inline-link:hover {
  text-decoration: underline;
}

/* 可选完整队列抽屉（默认收起） */
.review-dashboard__queue-drawer {
  margin-top: 16px;
  width: 100%;
  max-height: 250px;
  overflow-y: auto;
  border-radius: 14px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  padding: 6px 18px;
  box-sizing: border-box;
}

:global(html.dark) .review-dashboard__queue-drawer {
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.22);
}

.review-dashboard__queue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.review-dashboard__queue-list li {
  border-bottom: 1px solid var(--hairline-divider);
}

.review-dashboard__queue-list li:last-child {
  border-bottom: none;
}

.review-dashboard__queue-row {
  width: 100%;
  height: 44px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.review-dashboard__queue-row:hover {
  background: rgba(44, 46, 43, 0.03);
}

:global(html.dark) .review-dashboard__queue-row:hover {
  background: rgba(255, 255, 255, 0.04);
}

.review-dashboard__queue-index {
  width: 22px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  font-family: var(--font-family-mono, monospace);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.review-dashboard__queue-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-dashboard__queue-source {
  flex-shrink: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  color: var(--ink-muted);
}

.review-dashboard__queue-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-dashboard__queue-status--due {
  color: var(--due-accent);
}

.review-dashboard__queue-status--reviewing {
  color: var(--ink-secondary);
}

.review-dashboard__queue-status--mastered {
  color: var(--accent-text-emphasis);
}

.review-dashboard__status-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--mastery-new-fill);
  flex-shrink: 0;
}

.review-dashboard__status-dot.is-due {
  background: var(--due-accent);
}

.review-dashboard__status-dot.is-reviewing {
  background: var(--mastery-reviewing-fill);
}

.review-dashboard__status-dot.is-mastered {
  background: var(--olive-accent);
}

.review-dashboard__queue-arrow {
  color: var(--ink-muted);
  flex-shrink: 0;
  transition: color 0.15s ease, transform 0.15s ease;
}

.review-dashboard__peek-row:hover .review-dashboard__queue-arrow,
.review-dashboard__queue-row:hover .review-dashboard__queue-arrow {
  color: var(--accent-text-emphasis);
  transform: translateX(2px);
}

@media (max-width: 820px) {
  .review-dashboard {
    width: 100%;
    padding: 20px 16px 32px;
  }

  .review-dashboard__panels {
    grid-template-columns: 1fr;
  }

  .review-dashboard__queue-source {
    display: none;
  }
}
</style>
