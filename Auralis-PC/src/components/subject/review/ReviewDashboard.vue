<template>
  <div class="review-dashboard">
    <header class="review-dashboard__header">
      <div class="review-dashboard__title-group">
        <span class="review-dashboard__eyebrow">{{ t(reviewMessages.heroEyebrow) }}</span>
        <div class="review-dashboard__title-row">
          <h2 class="review-dashboard__title">{{ subjectName }}</h2>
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
        <IconBook :size="26" :stroke-width="1.6" />
      </div>
      <h3>{{ t(reviewMessages.emptyTitle) }}</h3>
      <p>{{ t(reviewMessages.emptyHint) }}</p>
    </div>

    <template v-else>
      <div class="review-dashboard__hero">
        <!-- Left: Launchpad -->
        <section class="review-dashboard__launchpad">
          <div class="review-dashboard__launchpad-head">
            <h3 class="review-dashboard__section-title">{{ t(reviewMessages.title) }}</h3>
            <p class="review-dashboard__launchpad-cue">
              {{ t(reviewMessages.launchpadCue, { count: matchedCount }) }}
            </p>
          </div>

          <!-- Inset segmented scope tray -->
          <div class="review-dashboard__scope-tray" role="tablist">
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

          <!-- Source chip strip -->
          <div v-if="sourceOptions.length > 0" class="review-dashboard__source-strip">
            <button
              type="button"
              class="review-dashboard__source-chip"
              :class="{ 'is-active': sourceFilterId === null }"
              @click="emit('update:sourceFilterId', null)"
            >
              {{ t(reviewMessages.allSourcesShort) }}
            </button>
            <button
              v-for="src in sourceOptions"
              :key="src.id"
              type="button"
              class="review-dashboard__source-chip"
              :class="{ 'is-active': sourceFilterId === src.id }"
              :title="src.name"
              @click="emit('update:sourceFilterId', src.id)"
            >
              {{ src.name }}
            </button>
          </div>

          <!-- Practice switch + Primary CTA -->
          <div class="review-dashboard__launch-footer">
            <button
              type="button"
              role="switch"
              :aria-checked="practiceOnly"
              class="review-dashboard__switch-row"
              @click="emit('update:practiceOnly', !practiceOnly)"
            >
              <span class="review-dashboard__switch-track" :class="{ 'is-on': practiceOnly }">
                <span class="review-dashboard__switch-thumb"></span>
              </span>
              <span class="review-dashboard__switch-copy">
                <strong>{{ t(reviewMessages.practiceOnlyLabel) }}</strong>
                <small>{{ t(reviewMessages.practiceModeDesc) }}</small>
              </span>
            </button>

            <button
              type="button"
              class="review-dashboard__start-btn"
              :disabled="isLoading || matchedCount === 0"
              @click="emit('start')"
            >
              <IconPlayerPlay :size="15" :stroke-width="2.1" class="review-dashboard__start-icon" />
              <span>{{ startButtonLabel }}</span>
              <span v-if="matchedCount > 0" class="review-dashboard__start-count">{{ matchedCount }}</span>
            </button>
          </div>

          <div v-if="matchedCount === 0" class="review-dashboard__no-match">
            <strong>{{ t(reviewMessages.noMatchTitle) }}</strong>
            <span>{{ t(reviewMessages.noMatchHint) }}</span>
          </div>
        </section>

        <!-- Right: Mastery card -->
        <section class="review-dashboard__mastery">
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
              <span>{{ t(reviewMessages.masteredRatioCaption, { done: masteredCount, total: totalCount }) }}</span>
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

          <div class="review-dashboard__tiles">
            <div class="review-dashboard__tile" :class="{ 'is-due-active': dueCount > 0 }">
              <span class="review-dashboard__tile-label">
                <i class="review-dashboard__dot review-dashboard__dot--due"></i>
                {{ t(reviewMessages.dueLabel) }}
              </span>
              <strong>{{ dueCount }}</strong>
            </div>
            <div class="review-dashboard__tile">
              <span class="review-dashboard__tile-label">
                <i class="review-dashboard__dot review-dashboard__dot--learning"></i>
                {{ t(reviewMessages.learningLabel) }}
              </span>
              <strong>{{ learningCount }}</strong>
            </div>
            <div class="review-dashboard__tile">
              <span class="review-dashboard__tile-label">
                <i class="review-dashboard__dot review-dashboard__dot--reviewing"></i>
                {{ t(reviewMessages.reviewingLabel) }}
              </span>
              <strong>{{ reviewingCount }}</strong>
            </div>
            <div class="review-dashboard__tile">
              <span class="review-dashboard__tile-label">
                <i class="review-dashboard__dot review-dashboard__dot--mastered"></i>
                {{ t(reviewMessages.masteredLabel) }}
              </span>
              <strong>{{ masteredCount }}</strong>
            </div>
          </div>
        </section>
      </div>

      <!-- Bottom: Live Queue Preview -->
      <section v-if="previewItems.length > 0" class="review-dashboard__queue">
        <div class="review-dashboard__queue-head">
          <h3 class="review-dashboard__queue-title">{{ t(reviewMessages.queuePreviewTitle) }}</h3>
          <span class="review-dashboard__queue-meta">
            {{ t(reviewMessages.queuePreviewCount, { count: previewItems.length }) }}
          </span>
        </div>

        <ul class="review-dashboard__queue-list">
          <li v-for="(item, index) in visiblePreviewItems" :key="item.id">
            <button
              type="button"
              class="review-dashboard__queue-row"
              :title="t(reviewMessages.queueStartHere)"
              @click="emit('start-from-card', item.id)"
            >
              <span class="review-dashboard__queue-index">{{ String(index + 1).padStart(2, '0') }}</span>
              <span class="review-dashboard__queue-main">
                <span class="review-dashboard__queue-name">{{ item.title }}</span>
                <span class="review-dashboard__queue-source">{{ item.sourceName }}</span>
              </span>
              <span
                class="review-dashboard__queue-pill"
                :class="`review-dashboard__queue-pill--${item.bucket}`"
              >
                {{ previewBadgeText(item) }}
              </span>
              <IconChevronRight :size="14" :stroke-width="2" class="review-dashboard__queue-arrow" />
            </button>
          </li>
        </ul>

        <p v-if="remainingPreviewCount > 0" class="review-dashboard__queue-more">
          {{ t(reviewMessages.queuePreviewMore, { count: remainingPreviewCount }) }}
        </p>
      </section>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconBook, IconCheck, IconChevronRight, IconPlayerPlay, IconRotate } from '@tabler/icons-vue'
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

const RING_RADIUS = 50
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS
const MAX_VISIBLE_PREVIEW = 8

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

const visiblePreviewItems = computed(() => props.previewItems.slice(0, MAX_VISIBLE_PREVIEW))
const remainingPreviewCount = computed(() => Math.max(0, props.previewItems.length - MAX_VISIBLE_PREVIEW))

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
</script>

<style scoped>
.review-dashboard {
  max-width: 960px;
  width: 100%;
  margin: 0 auto;
  padding: 32px 32px 56px;
  display: flex;
  flex-direction: column;
  gap: 20px;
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
  letter-spacing: 0.04em;
}

.review-dashboard__title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.review-dashboard__title {
  margin: 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink-primary);
  line-height: 1.25;
}

.review-dashboard__badge {
  display: inline-flex;
  align-items: center;
  padding: 3px 10px;
  border-radius: 999px;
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
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.03);
  transition: border-color 0.16s ease, color 0.16s ease, background-color 0.16s ease;
}

.review-dashboard__conclude-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
  color: var(--ink-primary);
}

.review-dashboard__conclude-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

/* Notices */
.review-dashboard__notice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  font-size: 13px;
  line-height: 1.45;
}

.review-dashboard__notice--warn {
  border-color: var(--due-accent);
  background: var(--due-tint);
  color: var(--due-accent);
}

.review-dashboard__notice--error {
  border-color: var(--tone-again);
  background: var(--tone-again-bg);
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

/* Empty & Loading */
.review-dashboard__empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding: 72px 24px;
  border-radius: 18px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  text-align: center;
  color: var(--ink-muted);
}

.review-dashboard__empty-badge {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.review-dashboard__empty h3 {
  margin: 0;
  font-size: 16px;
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
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 2.5px solid var(--hairline-divider);
  border-top-color: var(--olive-accent);
  animation: review-spin 0.8s linear infinite;
}

@keyframes review-spin {
  to {
    transform: rotate(360deg);
  }
}

/* Hero Split Grid */
.review-dashboard__hero {
  display: grid;
  grid-template-columns: minmax(0, 1.45fr) minmax(260px, 1fr);
  gap: 18px;
  align-items: stretch;
}

.review-dashboard__launchpad,
.review-dashboard__mastery,
.review-dashboard__queue {
  border-radius: 18px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
}

.review-dashboard__launchpad {
  padding: 24px 26px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.review-dashboard__launchpad-head {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.review-dashboard__section-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-dashboard__launchpad-cue {
  margin: 0;
  font-size: 12.5px;
  color: var(--ink-muted);
}

/* Segmented Scope Tray */
.review-dashboard__scope-tray {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: var(--surface-subtle);
}

.review-dashboard__scope-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 11px;
  border-radius: 9px;
  border: none;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.review-dashboard__scope-tab:hover:not(.is-active) {
  color: var(--ink-primary);
}

.review-dashboard__scope-tab.is-active {
  background: var(--surface-card);
  color: var(--accent-text-emphasis);
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.08);
}

.review-dashboard__scope-count {
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  padding: 1px 5px;
  border-radius: 6px;
  background: var(--surface-hover);
  color: var(--ink-muted);
}

.review-dashboard__scope-tab.is-active .review-dashboard__scope-count {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

/* Source Chips */
.review-dashboard__source-strip {
  display: flex;
  align-items: center;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
}

.review-dashboard__source-chip {
  flex-shrink: 0;
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 4px 11px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle);
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12px;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.review-dashboard__source-chip:hover {
  border-color: var(--olive-accent);
  color: var(--ink-primary);
}

.review-dashboard__source-chip.is-active {
  border-color: var(--olive-accent);
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

/* Switch & Primary CTA */
.review-dashboard__launch-footer {
  margin-top: auto;
  padding-top: 14px;
  border-top: 1px solid var(--hairline-divider);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 14px;
}

.review-dashboard__switch-row {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
}

.review-dashboard__switch-track {
  position: relative;
  width: 34px;
  height: 20px;
  border-radius: 999px;
  background: var(--surface-hover);
  border: 1px solid var(--card-border-subtle);
  flex-shrink: 0;
  transition: background-color 0.18s ease, border-color 0.18s ease;
}

.review-dashboard__switch-track.is-on {
  background: var(--olive-accent);
  border-color: var(--olive-accent);
}

.review-dashboard__switch-thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #FFFFFF;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.18);
  transition: transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-dashboard__switch-track.is-on .review-dashboard__switch-thumb {
  transform: translateX(14px);
}

.review-dashboard__switch-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.review-dashboard__switch-copy strong {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-primary);
}

.review-dashboard__switch-copy small {
  font-size: 11px;
  color: var(--ink-muted);
}

.review-dashboard__start-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  padding: 0 22px;
  border-radius: 12px;
  border: none;
  background: var(--olive-accent);
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  box-shadow: 0 4px 14px -2px rgba(107, 123, 92, 0.38);
  transition: background-color 0.16s ease, transform 0.12s ease, box-shadow 0.16s ease, opacity 0.16s ease;
}

.review-dashboard__start-btn:hover:not(:disabled) {
  background: var(--olive-accent-hover);
  transform: translateY(-1px);
  box-shadow: 0 6px 18px -2px rgba(107, 123, 92, 0.45);
}

.review-dashboard__start-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.review-dashboard__start-btn:disabled {
  background: var(--surface-hover);
  color: var(--ink-muted);
  box-shadow: none;
  cursor: not-allowed;
}

.review-dashboard__start-icon {
  flex-shrink: 0;
}

.review-dashboard__start-count {
  padding: 1px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.22);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.review-dashboard__no-match {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-size: 12.5px;
}

.review-dashboard__no-match strong {
  color: var(--ink-secondary);
  font-weight: 600;
}

/* Right Mastery Card */
.review-dashboard__mastery {
  padding: 24px 22px 22px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.review-dashboard__ring-wrap {
  position: relative;
  width: 124px;
  height: 124px;
}

.review-dashboard__ring-svg {
  width: 100%;
  height: 100%;
  transform: rotate(-90deg);
}

.review-dashboard__ring-track {
  stroke: var(--hairline-divider);
  stroke-width: 9;
}

.review-dashboard__ring-progress {
  stroke: var(--olive-accent);
  stroke-width: 9;
  stroke-linecap: round;
  transition: stroke-dashoffset 0.4s cubic-bezier(0.22, 1, 0.36, 1);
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
  font-size: 26px;
  font-weight: 700;
  color: var(--ink-primary);
  line-height: 1;
}

.review-dashboard__ring-center strong small {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink-muted);
  margin-left: 1px;
}

.review-dashboard__ring-center span {
  font-size: 11px;
  color: var(--ink-muted);
}

.review-dashboard__bar-track {
  display: flex;
  width: 100%;
  height: 7px;
  border-radius: 999px;
  overflow: hidden;
  background: var(--hairline-divider);
}

.review-dashboard__bar-seg {
  height: 100%;
  transition: width 0.3s ease;
}

.review-dashboard__bar-seg--learning {
  background: var(--mastery-new-fill);
}

.review-dashboard__bar-seg--reviewing {
  background: rgba(107, 123, 92, 0.48);
}

.review-dashboard__bar-seg--mastered {
  background: var(--olive-accent);
}

.review-dashboard__tiles {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.review-dashboard__tile {
  padding: 10px 12px;
  border-radius: 11px;
  background: var(--surface-subtle);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.review-dashboard__tile.is-due-active {
  background: var(--due-tint);
}

.review-dashboard__tile-label {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: var(--ink-muted);
}

.review-dashboard__tile strong {
  font-size: 19px;
  font-weight: 700;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1.1;
}

.review-dashboard__tile.is-due-active strong {
  color: var(--due-accent);
}

.review-dashboard__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-dashboard__dot--due {
  background: var(--due-accent);
}

.review-dashboard__dot--learning {
  background: var(--mastery-new-fill);
}

.review-dashboard__dot--reviewing {
  background: rgba(107, 123, 92, 0.55);
}

.review-dashboard__dot--mastered {
  background: var(--olive-accent);
}

/* Queue Preview */
.review-dashboard__queue {
  padding: 20px 22px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.review-dashboard__queue-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding: 0 4px 4px;
}

.review-dashboard__queue-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-dashboard__queue-meta {
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-dashboard__queue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.review-dashboard__queue-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 11px 10px;
  border: none;
  border-top: 1px solid var(--hairline-divider);
  background: transparent;
  color: var(--ink-primary);
  text-align: left;
  font-family: inherit;
  cursor: pointer;
  border-radius: 9px;
  transition: background-color 0.14s ease;
}

.review-dashboard__queue-row:hover {
  background: var(--surface-subtle);
}

.review-dashboard__queue-index {
  width: 24px;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--ink-muted);
  font-family: var(--font-family-mono, monospace);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.review-dashboard__queue-main {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
}

.review-dashboard__queue-name {
  font-size: 13.5px;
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
  font-size: 11.5px;
  color: var(--ink-muted);
}

.review-dashboard__queue-pill {
  flex-shrink: 0;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}

.review-dashboard__queue-pill--learning {
  background: var(--surface-subtle);
  color: var(--ink-secondary);
}

.review-dashboard__queue-pill--due {
  background: var(--due-tint);
  color: var(--due-accent);
}

.review-dashboard__queue-pill--reviewing {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-dashboard__queue-pill--mastered {
  background: var(--tone-easy-bg);
  color: var(--tone-easy);
}

.review-dashboard__queue-arrow {
  color: var(--ink-muted);
  opacity: 0;
  transform: translateX(-3px);
  transition: opacity 0.14s ease, transform 0.14s ease;
  flex-shrink: 0;
}

.review-dashboard__queue-row:hover .review-dashboard__queue-arrow {
  opacity: 1;
  transform: translateX(0);
}

.review-dashboard__queue-more {
  margin: 4px 4px 2px;
  font-size: 12px;
  color: var(--ink-muted);
  text-align: center;
}

@media (max-width: 780px) {
  .review-dashboard {
    padding: 24px 18px 40px;
  }

  .review-dashboard__hero {
    grid-template-columns: 1fr;
  }

  .review-dashboard__queue-source {
    display: none;
  }
}
</style>
