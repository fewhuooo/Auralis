<template>
  <div class="review-dashboard">
    <header class="review-dashboard__header">
      <div class="review-dashboard__title-row">
        <h2 class="review-dashboard__title">{{ t(reviewMessages.title) }}</h2>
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
        :disabled="isUpdatingSetting || isLoading"
        @click="emit('toggle-conclude')"
      >
        <IconRotate v-if="concluded" :size="14" :stroke-width="1.9" />
        <IconCheck v-else :size="14" :stroke-width="1.9" />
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
      <section class="review-dashboard__studio-card">
        <!-- Stage 1: 掌握度总览与极简细环 -->
        <div class="review-dashboard__studio-top">
          <div class="review-dashboard__identity-col">
            <div class="review-dashboard__subject-header">
              <div class="review-dashboard__subject-icon-box">
                <IconBook :size="19" :stroke-width="1.8" />
              </div>
              <div class="review-dashboard__subject-info">
                <h3 class="review-dashboard__subject-name">{{ subjectName }}</h3>
                <span class="review-dashboard__subject-meta" :class="{ 'is-due': dueCount > 0 }">
                  {{ t(reviewMessages.subjectSummaryMeta, { total: totalCount, due: dueCount }) }}
                </span>
              </div>
            </div>

            <div class="review-dashboard__bar-wrap">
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
              <div class="review-dashboard__bar-legend">
                <span class="review-dashboard__legend-item">
                  <i class="review-dashboard__dot review-dashboard__dot--learning"></i>
                  {{ t(reviewMessages.learningLabel) }} {{ learningCount }}
                </span>
                <span class="review-dashboard__legend-item">
                  <i class="review-dashboard__dot review-dashboard__dot--reviewing"></i>
                  {{ t(reviewMessages.reviewingLabel) }} {{ reviewingCount }}
                </span>
                <span class="review-dashboard__legend-item">
                  <i class="review-dashboard__dot review-dashboard__dot--mastered"></i>
                  {{ t(reviewMessages.masteredLabel) }} {{ masteredCount }}
                </span>
              </div>
            </div>
          </div>

          <div class="review-dashboard__ring-wrap">
            <svg class="review-dashboard__ring-svg" viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" :r="RING_RADIUS" fill="none" class="review-dashboard__ring-track" />
              <circle
                cx="60"
                cy="60"
                :r="RING_RADIUS"
                fill="none"
                class="review-dashboard__ring-progress"
                :stroke-dasharray="RING_CIRCUMFERENCE"
                :stroke-dashoffset="ringDashOffset"
              />
            </svg>
            <div class="review-dashboard__ring-center">
              <strong>{{ masteredPercent }}<small>%</small></strong>
              <span class="review-dashboard__ring-pill">{{ masteredCount }} / {{ totalCount }}</span>
            </div>
          </div>
        </div>

        <!-- Stage 2: 范围 Tab 与轻量控制栏 -->
        <div class="review-dashboard__toolbar">
          <div class="review-dashboard__scope-tabs" role="tablist">
            <button
              v-for="item in scopeItems"
              :key="item.value"
              type="button"
              role="tab"
              :aria-selected="scopeFilter === item.value"
              class="review-dashboard__scope-tab"
              :class="{ 'is-active': scopeFilter === item.value }"
              @click="emit('update:scopeFilter', item.value)"
            >
              <span>{{ t(item.label) }}</span>
              <span class="review-dashboard__scope-count">{{ scopeCounts[item.value] }}</span>
            </button>
          </div>

          <div class="review-dashboard__toolbar-right">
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

            <button
              type="button"
              role="switch"
              :aria-checked="practiceOnly"
              :title="t(reviewMessages.practiceModeDesc)"
              class="review-dashboard__practice-toggle"
              :class="{ 'is-on': practiceOnly }"
              @click="emit('update:practiceOnly', !practiceOnly)"
            >
              <span class="review-dashboard__practice-check" aria-hidden="true">
                <IconCheck v-if="practiceOnly" :size="11" :stroke-width="2.6" />
              </span>
              <span>{{ t(reviewMessages.practiceShortLabel) }}</span>
            </button>
          </div>
        </div>

        <!-- Stage 3: 双栏宣纸启动与 3 卡预览 -->
        <div class="review-dashboard__deck">
          <div class="review-dashboard__launch-panel">
            <div class="review-dashboard__launch-copy">
              <h4>{{ t(activeScopeItem.label) }}</h4>
              <p>{{ t(activeScopeItem.desc) }}</p>
            </div>

            <div class="review-dashboard__launch-bottom">
              <div class="review-dashboard__ready-metric">
                <strong>{{ matchedCount }}</strong>
                <span>{{ t(reviewMessages.readyQueueUnit) }}</span>
              </div>

              <button
                type="button"
                class="review-dashboard__start-btn"
                :disabled="isLoading || matchedCount === 0"
                @click="emit('start')"
              >
                <IconPlayerPlay :size="14" :stroke-width="2.1" class="review-dashboard__start-icon" />
                <span>{{ startButtonLabel }}</span>
              </button>
            </div>
          </div>

          <div class="review-dashboard__peek-panel">
            <div class="review-dashboard__peek-head">
              <span class="review-dashboard__peek-title">{{ t(reviewMessages.queuePreviewTitle) }}</span>
              <button
                v-if="previewItems.length > PEEK_LIMIT"
                type="button"
                class="review-dashboard__peek-toggle"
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
              <span>{{ t(reviewMessages.noMatchTitle) }}</span>
              <button
                v-if="scopeFilter !== 'smart' && scopeCounts.smart > 0"
                type="button"
                class="review-dashboard__inline-link"
                @click="emit('update:scopeFilter', 'smart')"
              >
                {{ t(reviewMessages.switchToSmartBtn) }}
              </button>
              <button
                v-else-if="scopeFilter !== 'all' && scopeCounts.all > 0"
                type="button"
                class="review-dashboard__inline-link"
                @click="emit('update:scopeFilter', 'all')"
              >
                {{ t(reviewMessages.switchToAllBtn) }}
              </button>
            </div>
          </div>
        </div>
      </section>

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
  IconCheck,
  IconChevronDown,
  IconPlayerPlay,
  IconRotate,
} from '@tabler/icons-vue'
import { t, type Message } from '@/i18n'
import type { ReviewCardBucket } from '@/services/localCore'
import { computeMasteryDistribution } from '@/utils/statsMetrics'
import { reviewMessages, type ReviewScopeFilter } from './reviewMessages'

export interface ReviewPreviewItem {
  id: string
  title: string
  sourceName: string
  bucket: ReviewCardBucket
  retrievability: number | null
}

const RING_RADIUS = 52
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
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
  scopeFilter: ReviewScopeFilter
  sourceFilterId: string | null
  practiceOnly: boolean
  sourceOptions: Array<{ id: string; name: string }>
  scopeCounts: Record<ReviewScopeFilter, number>
  matchedCount: number
  previewItems: ReviewPreviewItem[]
  conflictBlocks: Array<{ id: string; title: string }>
  adoptingConflictIds: Set<string>
  syncError: string | null
  stateError: string | null
  isLoading: boolean
}>()

const emit = defineEmits<{
  'update:scopeFilter': [value: ReviewScopeFilter]
  'update:sourceFilterId': [value: string | null]
  'update:practiceOnly': [value: boolean]
  start: []
  'start-from-card': [blockId: string]
  'toggle-conclude': []
  'adopt-conflict': [blockId: string]
  retry: []
}>()

const scopeItems: Array<{ value: ReviewScopeFilter; label: Message; desc: Message }> = [
  { value: 'smart', label: reviewMessages.scopeSmart, desc: reviewMessages.scopeDescSmart },
  { value: 'learning', label: reviewMessages.scopeLearning, desc: reviewMessages.scopeDescLearning },
  { value: 'due', label: reviewMessages.scopeDue, desc: reviewMessages.scopeDescDue },
  { value: 'mastered', label: reviewMessages.scopeMastered, desc: reviewMessages.scopeDescMastered },
  { value: 'all', label: reviewMessages.scopeAll, desc: reviewMessages.scopeDescAll },
]

const isQueueOpen = ref(false)
const isSourceMenuOpen = ref(false)
const sourceDropdownRef = ref<HTMLElement | null>(null)

const activeScopeItem = computed(() =>
  scopeItems.find((item) => item.value === props.scopeFilter) ?? scopeItems[0],
)

const distribution = computed(() =>
  computeMasteryDistribution(props.learningCount, props.reviewingCount, props.masteredCount),
)

const masteredPercent = computed(() => {
  if (props.totalCount <= 0) return 0
  return Math.round((props.masteredCount / props.totalCount) * 100)
})

const ringDashOffset = computed(() => RING_CIRCUMFERENCE * (1 - masteredPercent.value / 100))

const startButtonLabel = computed(() => {
  if (props.scopeFilter === 'due' && props.dueCount === 0 && props.reviewingCount > 0) {
    return t(reviewMessages.continueWeakBtn)
  }
  return t(reviewMessages.startBtn)
})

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
  width: min(92%, 1040px);
  max-width: 1040px;
  margin: auto;
  padding: 28px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 18px;
  box-sizing: border-box;
}

.review-dashboard__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.review-dashboard__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
  min-width: 0;
}

.review-dashboard__title {
  margin: 0;
  font-size: calc(22px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  letter-spacing: 0.015em;
  line-height: 1.25;
  color: var(--ink-primary);
}

.review-dashboard__badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 6px;
  font-size: 12px;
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
  gap: 6px;
  height: 34px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.review-dashboard__conclude-btn:hover:not(:disabled) {
  border-color: rgba(107, 123, 92, 0.42);
  color: var(--ink-primary);
}

.review-dashboard__conclude-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

.review-dashboard__notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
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

.review-dashboard__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 360px;
  padding: 64px 24px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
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

/* 居中饱满的宣纸工作室主卡 */
.review-dashboard__studio-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 28px;
  min-height: clamp(460px, 60vh, 570px);
  padding: 36px 40px 32px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
}

/* Stage 1 */
.review-dashboard__studio-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 40px;
}

.review-dashboard__identity-col {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 22px;
}

.review-dashboard__subject-header {
  display: flex;
  align-items: center;
  gap: 14px;
}

.review-dashboard__subject-icon-box {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  flex-shrink: 0;
}

.review-dashboard__subject-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.review-dashboard__subject-name {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.015em;
  line-height: 1.25;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.review-dashboard__subject-meta {
  font-size: 13px;
  line-height: 1.4;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__subject-meta.is-due {
  color: var(--due-accent);
}

.review-dashboard__bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: 520px;
}

.review-dashboard__bar-track {
  display: flex;
  height: 7px;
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

.review-dashboard__bar-legend {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.review-dashboard__dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
  flex-shrink: 0;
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

/* 细线掌握率圆环 */
.review-dashboard__ring-wrap {
  position: relative;
  width: 140px;
  height: 140px;
  flex-shrink: 0;
}

.review-dashboard__ring-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.review-dashboard__ring-track {
  stroke: var(--hairline-divider);
  stroke-width: 5.5;
}

.review-dashboard__ring-progress {
  stroke: var(--olive-accent);
  stroke-width: 6;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.45s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-dashboard__ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-variant-numeric: tabular-nums;
}

.review-dashboard__ring-center strong {
  font-size: 30px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
}

.review-dashboard__ring-center strong small {
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-muted);
  margin-left: 1px;
}

.review-dashboard__ring-pill {
  padding: 2px 9px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-paper);
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  line-height: 1.2;
}

/* Stage 2: 中部范围筛选与轻量控制 */
.review-dashboard__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding-top: 20px;
  border-top: 1px solid var(--hairline-divider);
}

.review-dashboard__scope-tabs {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 18px;
}

.review-dashboard__scope-tab {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  padding: 3px 0 5px;
  color: var(--ink-muted);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.review-dashboard__scope-tab:hover {
  color: var(--ink-primary);
}

.review-dashboard__scope-tab.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

.review-dashboard__scope-count {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__scope-tab.is-active .review-dashboard__scope-count {
  color: var(--accent-text-emphasis);
}

.review-dashboard__toolbar-right {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.review-dashboard__source-dropdown {
  position: relative;
  flex-shrink: 0;
}

.review-dashboard__source-trigger {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  max-width: 200px;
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
  background: var(--surface-subtle);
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

.review-dashboard__practice-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 28px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.review-dashboard__practice-toggle:hover {
  border-color: rgba(107, 123, 92, 0.36);
  color: var(--ink-primary);
}

.review-dashboard__practice-toggle.is-on {
  border-color: rgba(107, 123, 92, 0.42);
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-dashboard__practice-check {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.review-dashboard__practice-toggle.is-on .review-dashboard__practice-check {
  border-color: var(--olive-accent);
  background: var(--olive-accent);
  color: #FFFFFF;
}

/* Stage 3: 下部双栏宣纸卡 */
.review-dashboard__deck {
  display: grid;
  grid-template-columns: 1.18fr 0.82fr;
  gap: 18px;
}

.review-dashboard__launch-panel,
.review-dashboard__peek-panel {
  border-radius: 13px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-paper);
  min-height: 164px;
  box-sizing: border-box;
}

.review-dashboard__launch-panel {
  padding: 22px 24px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 20px;
}

.review-dashboard__launch-copy {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-dashboard__launch-copy h4 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-dashboard__launch-copy p {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.review-dashboard__launch-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.review-dashboard__ready-metric {
  display: inline-flex;
  align-items: baseline;
  gap: 8px;
  font-variant-numeric: tabular-nums;
}

.review-dashboard__ready-metric strong {
  font-size: 34px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.02em;
  color: var(--ink-primary);
}

.review-dashboard__ready-metric span {
  font-size: 13px;
  color: var(--ink-muted);
}

.review-dashboard__start-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 42px;
  padding: 0 22px;
  border: none;
  border-radius: 9px;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-size: 13.5px;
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

/* 右侧 3 卡轻量预览 */
.review-dashboard__peek-panel {
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
}

.review-dashboard__peek-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.review-dashboard__peek-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--ink-secondary);
}

.review-dashboard__peek-toggle {
  border: none;
  background: transparent;
  padding: 2px 4px;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  color: var(--ink-muted);
  cursor: pointer;
  transition: color 0.14s ease;
}

.review-dashboard__peek-toggle:hover {
  color: var(--accent-text-emphasis);
}

.review-dashboard__peek-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  flex: 1;
  justify-content: center;
}

.review-dashboard__peek-list li {
  border-bottom: 1px solid var(--hairline-divider);
}

.review-dashboard__peek-list li:last-child {
  border-bottom: none;
}

.review-dashboard__peek-row {
  width: 100%;
  height: 36px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.review-dashboard__peek-row:hover {
  background: rgba(0, 0, 0, 0.03);
}

:global(html.dark) .review-dashboard__peek-row:hover {
  background: rgba(255, 255, 255, 0.045);
}

.review-dashboard__peek-name {
  flex: 1;
  min-width: 0;
  font-size: 13px;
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
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink-muted);
  text-align: center;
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
  width: 100%;
  max-height: 260px;
  overflow-y: auto;
  border-radius: 13px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
  padding: 6px 16px;
  box-sizing: border-box;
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
  height: 42px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 6px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.review-dashboard__queue-row:hover {
  background: rgba(0, 0, 0, 0.025);
}

:global(html.dark) .review-dashboard__queue-row:hover {
  background: rgba(255, 255, 255, 0.035);
}

.review-dashboard__queue-index {
  width: 22px;
  font-size: 11px;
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

@media (max-width: 860px) {
  .review-dashboard {
    width: 100%;
    padding: 20px 16px 32px;
  }

  .review-dashboard__studio-card {
    padding: 24px 20px;
    min-height: auto;
  }

  .review-dashboard__studio-top {
    flex-direction: column;
    align-items: flex-start;
    gap: 20px;
  }

  .review-dashboard__ring-wrap {
    width: 112px;
    height: 112px;
  }

  .review-dashboard__deck {
    grid-template-columns: 1fr;
  }

  .review-dashboard__queue-source {
    display: none;
  }
}
</style>
