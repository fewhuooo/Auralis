<template>
  <div class="review-dashboard">
    <header class="review-dashboard__header">
      <div class="review-dashboard__title-group">
        <span class="review-dashboard__eyebrow">{{ t(reviewMessages.title) }}</span>
        <div class="review-dashboard__title-row">
          <h2 class="review-dashboard__title">{{ subjectName }}</h2>
          <span v-if="concluded" class="review-dashboard__pill review-dashboard__pill--muted">
            {{ t(reviewMessages.concludedBadge) }}
          </span>
          <span
            v-else-if="courseEndDate && courseEndExpired"
            class="review-dashboard__pill review-dashboard__pill--muted"
          >
            {{ t(reviewMessages.courseEndExpired) }}
          </span>
          <span
            v-else-if="courseEndDate && courseEndRemainingDays !== null"
            class="review-dashboard__pill review-dashboard__pill--accent"
          >
            {{ t(reviewMessages.courseEndCountdown, { days: courseEndRemainingDays }) }}
          </span>
          <span v-else-if="courseEndDate" class="review-dashboard__pill review-dashboard__pill--accent">
            {{ t(reviewMessages.courseEndLabel, { date: courseEndDate }) }}
          </span>
        </div>
      </div>

      <button
        type="button"
        class="review-dashboard__conclude-btn"
        :disabled="isUpdatingSetting || isLoading"
        @click="emit('toggle-conclude')"
      >
        {{ concluded ? t(reviewMessages.resumeBtn) : t(reviewMessages.concludeBtn) }}
      </button>
    </header>

    <div v-if="stateError" class="review-dashboard__notice review-dashboard__notice--error" role="alert">
      <span>{{ stateError }}</span>
      <button type="button" class="review-dashboard__notice-btn" :disabled="isLoading" @click="emit('retry')">
        {{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}
      </button>
    </div>

    <div v-if="syncError" class="review-dashboard__notice" role="status">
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
          <span class="review-dashboard__conflict-title">{{ block.title || t({ 'zh-CN': '未命名知识块', en: 'Untitled block', ja: '無題のブロック' }) }}</span>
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
      <IconBook :size="28" :stroke-width="1.6" class="review-dashboard__empty-icon" />
      <h3>{{ t(reviewMessages.emptyTitle) }}</h3>
      <p>{{ t(reviewMessages.emptyHint) }}</p>
    </div>

    <template v-else>
      <section class="review-dashboard__overview-card">
        <div class="review-dashboard__stats-main">
          <div class="review-dashboard__metrics">
            <div class="review-dashboard__metric">
              <span class="review-dashboard__metric-label">
                <i class="review-dashboard__dot review-dashboard__dot--due"></i>
                {{ t(reviewMessages.dueLabel) }}
              </span>
              <strong class="review-dashboard__metric-value review-dashboard__metric-value--due">{{ dueCount }}</strong>
            </div>
            <div class="review-dashboard__metric">
              <span class="review-dashboard__metric-label">
                <i class="review-dashboard__dot review-dashboard__dot--learning"></i>
                {{ t(reviewMessages.learningLabel) }}
              </span>
              <strong class="review-dashboard__metric-value">{{ learningCount }}</strong>
            </div>
            <div class="review-dashboard__metric">
              <span class="review-dashboard__metric-label">
                <i class="review-dashboard__dot review-dashboard__dot--reviewing"></i>
                {{ t(reviewMessages.reviewingLabel) }}
              </span>
              <strong class="review-dashboard__metric-value">{{ reviewingCount }}</strong>
            </div>
            <div class="review-dashboard__metric">
              <span class="review-dashboard__metric-label">
                <i class="review-dashboard__dot review-dashboard__dot--mastered"></i>
                {{ t(reviewMessages.masteredLabel) }}
              </span>
              <strong class="review-dashboard__metric-value">{{ masteredCount }}</strong>
            </div>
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

        <div class="review-dashboard__ring-wrap">
          <svg class="review-dashboard__ring-svg" viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" :r="RING_RADIUS" fill="none" class="review-dashboard__ring-track" />
            <circle
              cx="50"
              cy="50"
              :r="RING_RADIUS"
              fill="none"
              class="review-dashboard__ring-progress"
              :stroke-dasharray="RING_CIRCUMFERENCE"
              :stroke-dashoffset="ringDashOffset"
            />
          </svg>
          <div class="review-dashboard__ring-center">
            <strong>{{ masteredPercent }}%</strong>
            <span>{{ masteredCount }}/{{ totalCount }}</span>
          </div>
        </div>
      </section>

      <section class="review-dashboard__controls-card">
        <div class="review-dashboard__scopes" role="tablist">
          <button
            v-for="item in scopeItems"
            :key="item.value"
            type="button"
            role="tab"
            :aria-selected="scopeFilter === item.value"
            class="review-dashboard__scope-pill"
            :class="{ 'is-active': scopeFilter === item.value }"
            @click="emit('update:scopeFilter', item.value)"
          >
            <span>{{ t(item.label) }}</span>
            <span class="review-dashboard__scope-count">{{ scopeCounts[item.value] }}</span>
          </button>
        </div>

        <div class="review-dashboard__toolbar">
          <div class="review-dashboard__filters">
            <select
              class="review-dashboard__source-select"
              :value="sourceFilterId ?? ''"
              @change="onSourceChange"
            >
              <option value="">{{ t(reviewMessages.sourceFilterAll) }}</option>
              <option v-for="src in sourceOptions" :key="src.id" :value="src.id">
                {{ src.name }}
              </option>
            </select>

            <label class="review-dashboard__practice-toggle">
              <input
                type="checkbox"
                :checked="practiceOnly"
                @change="onPracticeChange"
              />
              <span>{{ t(reviewMessages.practiceOnlyLabel) }}</span>
            </label>
          </div>

          <button
            type="button"
            class="review-dashboard__start-btn"
            :disabled="isLoading || matchedCount === 0"
            @click="emit('start')"
          >
            <span>{{ startButtonLabel }}</span>
            <IconChevronRight :size="15" :stroke-width="2.2" />
          </button>
        </div>

        <div v-if="matchedCount === 0" class="review-dashboard__no-match">
          <strong>{{ t(reviewMessages.noMatchTitle) }}</strong>
          <span>{{ t(reviewMessages.noMatchHint) }}</span>
        </div>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconBook, IconChevronRight } from '@tabler/icons-vue'
import { t, type Message } from '@/i18n'
import { computeMasteryDistribution } from '@/utils/statsMetrics'
import { reviewMessages, type ReviewScopeFilter } from './reviewMessages'

const RING_RADIUS = 40
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS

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
  'toggle-conclude': []
  'adopt-conflict': [blockId: string]
  retry: []
}>()

const scopeItems: Array<{ value: ReviewScopeFilter; label: Message }> = [
  { value: 'smart', label: reviewMessages.scopeSmart },
  { value: 'learning', label: reviewMessages.scopeLearning },
  { value: 'due', label: reviewMessages.scopeDue },
  { value: 'mastered', label: reviewMessages.scopeMastered },
  { value: 'all', label: reviewMessages.scopeAll },
]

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

function onSourceChange(event: Event): void {
  const target = event.target
  if (target instanceof HTMLSelectElement) {
    emit('update:sourceFilterId', target.value || null)
  }
}

function onPracticeChange(event: Event): void {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('update:practiceOnly', target.checked)
  }
}
</script>

<style scoped>
.review-dashboard {
  max-width: 820px;
  width: 100%;
  margin: 0 auto;
  padding: 28px 24px 40px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.review-dashboard__header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
}

.review-dashboard__title-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.review-dashboard__eyebrow {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--accent-text-emphasis);
  letter-spacing: 0.02em;
}

.review-dashboard__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.review-dashboard__title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  color: var(--ink-primary);
  line-height: 1.25;
}

.review-dashboard__pill {
  display: inline-flex;
  align-items: center;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 500;
  white-space: nowrap;
}

.review-dashboard__pill--muted {
  color: var(--ink-muted);
  background: var(--color-bg-secondary);
}

.review-dashboard__pill--accent {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-dashboard__conclude-btn {
  height: 34px;
  padding: 0 14px;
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
  transition: border-color 0.15s ease, color 0.15s ease;
}

.review-dashboard__conclude-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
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
  padding: 10px 14px;
  border-radius: 10px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  font-size: 12.5px;
  line-height: 1.45;
}

.review-dashboard__notice--error {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

.review-dashboard__notice-btn {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 7px;
  padding: 4px 10px;
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.review-dashboard__notice-btn:disabled {
  opacity: 0.55;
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
  padding: 56px 24px;
  border-radius: 14px;
  border: 1px dashed var(--card-border-subtle);
  background: var(--surface-card);
  text-align: center;
  color: var(--ink-muted);
}

.review-dashboard__empty h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-dashboard__empty p {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
}

.review-dashboard__empty-icon {
  color: var(--ink-muted);
  opacity: 0.7;
}

.review-dashboard__spinner {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  border: 2px solid var(--hairline-divider);
  border-top-color: var(--olive-accent);
  animation: review-spin 0.8s linear infinite;
}

@keyframes review-spin {
  to {
    transform: rotate(360deg);
  }
}

.review-dashboard__overview-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 28px;
  padding: 24px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
}

.review-dashboard__stats-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.review-dashboard__metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}

.review-dashboard__metric {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.review-dashboard__metric-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-muted);
}

.review-dashboard__metric-value {
  font-size: 24px;
  font-weight: 700;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.review-dashboard__metric-value--due {
  color: var(--accent-text-emphasis);
}

.review-dashboard__dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-dashboard__dot--due {
  background: var(--olive-accent);
}

.review-dashboard__dot--learning {
  background: var(--color-warning);
}

.review-dashboard__dot--reviewing {
  background: var(--olive-accent);
  opacity: 0.55;
}

.review-dashboard__dot--mastered {
  background: var(--color-success);
}

.review-dashboard__bar-track {
  display: flex;
  width: 100%;
  height: 8px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--color-bg-secondary);
}

.review-dashboard__bar-seg {
  height: 100%;
  transition: width 0.25s ease;
}

.review-dashboard__bar-seg--learning {
  background: var(--color-warning);
}

.review-dashboard__bar-seg--reviewing {
  background: var(--olive-accent);
  opacity: 0.65;
}

.review-dashboard__bar-seg--mastered {
  background: var(--color-success);
}

.review-dashboard__ring-wrap {
  position: relative;
  width: 112px;
  height: 112px;
  flex-shrink: 0;
}

.review-dashboard__ring-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.review-dashboard__ring-track {
  stroke: var(--hairline-divider);
  stroke-width: 8;
}

.review-dashboard__ring-progress {
  stroke: var(--olive-accent);
  stroke-width: 8;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.35s ease;
}

.review-dashboard__ring-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}

.review-dashboard__ring-center strong {
  font-size: 20px;
  font-weight: 700;
  color: var(--ink-primary);
  line-height: 1;
}

.review-dashboard__ring-center span {
  font-size: 11px;
  color: var(--ink-muted);
}

.review-dashboard__controls-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 20px 24px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
}

.review-dashboard__scopes {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.review-dashboard__scope-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 12px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.review-dashboard__scope-pill:hover {
  color: var(--ink-primary);
  border-color: var(--olive-accent);
}

.review-dashboard__scope-pill.is-active {
  background: var(--color-primary-light);
  border-color: var(--olive-accent);
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.review-dashboard__scope-count {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  opacity: 0.85;
}

.review-dashboard__toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
}

.review-dashboard__filters {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 14px;
}

.review-dashboard__source-select {
  height: 34px;
  max-width: 220px;
  padding: 0 10px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--color-bg-secondary);
  color: var(--ink-primary);
  font-size: 12.5px;
  font-family: inherit;
  outline: none;
}

.review-dashboard__source-select:focus {
  border-color: var(--olive-accent);
}

.review-dashboard__practice-toggle {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 12.5px;
  color: var(--ink-secondary);
  cursor: pointer;
  user-select: none;
}

.review-dashboard__practice-toggle input {
  accent-color: var(--olive-accent);
  cursor: pointer;
}

.review-dashboard__start-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 38px;
  padding: 0 18px;
  border-radius: 10px;
  border: none;
  background: var(--olive-accent);
  color: #fff;
  font-size: 13.5px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: opacity 0.15s ease, transform 0.12s ease;
}

.review-dashboard__start-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.review-dashboard__start-btn:active:not(:disabled) {
  transform: scale(0.985);
}

.review-dashboard__start-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-dashboard__no-match {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border-radius: 10px;
  background: var(--color-bg-secondary);
  color: var(--ink-muted);
  font-size: 12.5px;
}

.review-dashboard__no-match strong {
  color: var(--ink-secondary);
  font-weight: 600;
}

@media (max-width: 680px) {
  .review-dashboard__overview-card {
    flex-direction: column;
    align-items: stretch;
  }

  .review-dashboard__ring-wrap {
    align-self: center;
  }

  .review-dashboard__metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
