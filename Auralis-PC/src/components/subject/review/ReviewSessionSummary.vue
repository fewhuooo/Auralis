<template>
  <div class="review-summary">
    <section class="review-summary__overview-card">
      <div class="review-summary__overview-top">
        <div class="review-summary__heading">
          <div class="review-summary__emblem">
            <IconCircleCheck :size="18" :stroke-width="1.9" />
          </div>
          <div class="review-summary__heading-copy">
            <h2>{{ t(reviewMessages.summaryTitle) }}</h2>
            <p>{{ t(reviewMessages.summarySubtitle, { total: history.length, mastered: newlyMasteredCount }) }}</p>
            <span v-if="practiceOnly" class="review-summary__practice-note" role="status">
              {{ t(reviewMessages.summaryPracticeNote) }}
            </span>
          </div>
        </div>

        <div v-if="totalRated > 0" class="review-summary__recall">
          <strong>{{ recallRatePercent }}<small>%</small></strong>
          <span>{{ t(reviewMessages.recallRateLabel) }}</span>
        </div>
      </div>

      <div class="review-summary__distribution">
        <div v-if="totalRated > 0" class="review-summary__bar" aria-hidden="true">
          <div v-if="ratingCounts.AGAIN > 0" class="review-summary__seg review-summary__seg--again" :style="{ flex: ratingCounts.AGAIN }"></div>
          <div v-if="ratingCounts.HARD > 0" class="review-summary__seg review-summary__seg--hard" :style="{ flex: ratingCounts.HARD }"></div>
          <div v-if="ratingCounts.GOOD > 0" class="review-summary__seg review-summary__seg--good" :style="{ flex: ratingCounts.GOOD }"></div>
          <div v-if="ratingCounts.EASY > 0" class="review-summary__seg review-summary__seg--easy" :style="{ flex: ratingCounts.EASY }"></div>
        </div>

        <div class="review-summary__counts">
          <span class="review-summary__count-item">
            <i class="review-summary__dot review-summary__dot--again"></i>
            <span>{{ t(reviewMessages.ratingAgain) }}</span>
            <strong>{{ ratingCounts.AGAIN }}</strong>
          </span>
          <span class="review-summary__count-item">
            <i class="review-summary__dot review-summary__dot--hard"></i>
            <span>{{ t(reviewMessages.ratingHard) }}</span>
            <strong>{{ ratingCounts.HARD }}</strong>
          </span>
          <span class="review-summary__count-item">
            <i class="review-summary__dot review-summary__dot--good"></i>
            <span>{{ t(reviewMessages.ratingGood) }}</span>
            <strong>{{ ratingCounts.GOOD }}</strong>
          </span>
          <span class="review-summary__count-item">
            <i class="review-summary__dot review-summary__dot--easy"></i>
            <span>{{ t(reviewMessages.ratingEasy) }}</span>
            <strong>{{ ratingCounts.EASY }}</strong>
          </span>
        </div>
      </div>
    </section>

    <section v-if="history.length > 0" class="review-summary__table-card">
      <div class="review-summary__table-head">
        <span>{{ t({ 'zh-CN': '知识块', en: 'Block', ja: 'ブロック' }) }}</span>
        <span>{{ t({ 'zh-CN': '评估', en: 'Rating', ja: '評価' }) }}</span>
        <span class="is-right">{{ t(reviewMessages.summaryNextColumn) }}</span>
      </div>
      <div
        v-for="(entry, index) in history"
        :key="`${entry.blockId}-${index}`"
        class="review-summary__row"
      >
        <span class="review-summary__row-title">{{ entry.blockTitle }}</span>
        <span class="review-summary__rating-badge" :class="`is-${entry.rating.toLowerCase()}`">
          <i class="review-summary__rating-dot"></i>
          <span>{{ ratingText(entry.rating) }}</span>
        </span>
        <span class="review-summary__row-interval">{{ intervalLabel(entry) }}</span>
      </div>
    </section>

    <footer class="review-summary__actions">
      <button
        type="button"
        class="review-summary__btn"
        @click="emit('back')"
      >
        {{ t(reviewMessages.summaryBackBtn) }}
      </button>
      <button
        type="button"
        class="review-summary__btn review-summary__btn--primary"
        :disabled="!canContinueWeak"
        @click="emit('continue-weak')"
      >
        {{ t(reviewMessages.continueWeakBtn) }}
      </button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconCircleCheck } from '@tabler/icons-vue'
import { t } from '@/i18n'
import type { ReviewRating } from '@/services/localCore'
import { reviewMessages } from './reviewMessages'
import type { ReviewSessionHistoryEntry } from './useReviewSession'

const props = defineProps<{
  history: ReviewSessionHistoryEntry[]
  ratingCounts: Record<ReviewRating, number>
  newlyMasteredCount: number
  practiceOnly: boolean
  canContinueWeak: boolean
}>()

const emit = defineEmits<{
  'continue-weak': []
  back: []
}>()

const totalRated = computed(() =>
  props.ratingCounts.AGAIN + props.ratingCounts.HARD + props.ratingCounts.GOOD + props.ratingCounts.EASY,
)

const recallRatePercent = computed(() => {
  if (totalRated.value <= 0) return 0
  return Math.round(((props.ratingCounts.GOOD + props.ratingCounts.EASY) / totalRated.value) * 100)
})

function ratingText(rating: ReviewSessionHistoryEntry['rating']): string {
  switch (rating) {
    case 'AGAIN':
      return t(reviewMessages.ratingAgain)
    case 'HARD':
      return t(reviewMessages.ratingHard)
    case 'GOOD':
      return t(reviewMessages.ratingGood)
    case 'EASY':
      return t(reviewMessages.ratingEasy)
    case 'ARCHIVE':
      return t(reviewMessages.archiveBtn)
    case 'REOPEN':
      return t(reviewMessages.reopenBtn)
  }
}

function intervalLabel(entry: ReviewSessionHistoryEntry): string {
  if (entry.practiceOnly) return t(reviewMessages.practiceTag)
  if (entry.rating === 'ARCHIVE') return t(reviewMessages.masteredLabel)
  if (entry.rating === 'REOPEN') return t(reviewMessages.learningLabel)
  if (entry.scheduledDays <= 0) return t(reviewMessages.intervalNow)
  return t(reviewMessages.intervalDays, { days: entry.scheduledDays })
}
</script>

<style scoped>
.review-summary {
  max-width: 820px;
  width: 100%;
  margin: 0 auto;
  padding: 28px 36px 48px;
  display: flex;
  flex-direction: column;
  gap: 20px;
  box-sizing: border-box;
}

.review-summary__overview-card {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 24px 28px;
  border-radius: 14px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
}

.review-summary__overview-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
}

.review-summary__heading {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  min-width: 0;
}

.review-summary__emblem {
  width: 36px;
  height: 36px;
  border-radius: 10px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.review-summary__heading-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.review-summary__heading-copy h2 {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ink-primary);
  line-height: 1.25;
}

.review-summary__heading-copy p {
  margin: 0;
  font-size: 13px;
  color: var(--ink-secondary);
}

.review-summary__practice-note {
  display: inline-flex;
  align-self: flex-start;
  margin-top: 4px;
  padding: 3px 9px;
  border-radius: 6px;
  background: var(--due-tint);
  color: var(--due-accent);
  font-size: 12px;
}

.review-summary__recall {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}

.review-summary__recall strong {
  font-size: 36px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
}

.review-summary__recall strong small {
  font-size: 16px;
  font-weight: 500;
  color: var(--ink-muted);
  margin-left: 2px;
}

.review-summary__recall span {
  font-size: 12px;
  color: var(--ink-muted);
}

.review-summary__distribution {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-top: 16px;
  border-top: 1px solid var(--hairline-divider);
}

.review-summary__bar {
  display: flex;
  height: 6px;
  border-radius: 999px;
  overflow: hidden;
  gap: 2px;
  background: var(--hairline-divider);
}

.review-summary__seg--again { background: var(--tone-again); }
.review-summary__seg--hard { background: var(--tone-hard); }
.review-summary__seg--good { background: var(--tone-good); }
.review-summary__seg--easy { background: var(--tone-easy); }

.review-summary__counts {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 20px;
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-summary__count-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.review-summary__count-item strong {
  color: var(--ink-primary);
  font-weight: 600;
}

.review-summary__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-summary__dot--again { background: var(--tone-again); }
.review-summary__dot--hard { background: var(--tone-hard); }
.review-summary__dot--good { background: var(--tone-good); }
.review-summary__dot--easy { background: var(--tone-easy); }

.review-summary__table-card {
  border-radius: 14px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
  overflow: hidden;
}

.review-summary__table-head,
.review-summary__row {
  display: grid;
  grid-template-columns: 1fr 104px 104px;
  gap: 12px;
  align-items: center;
  padding: 11px 20px;
  font-size: 12.5px;
}

.review-summary__table-head {
  background: var(--surface-paper);
  color: var(--ink-muted);
  font-weight: 500;
}

.review-summary__table-head .is-right {
  text-align: right;
}

.review-summary__row {
  border-top: 1px solid var(--hairline-divider);
  color: var(--ink-primary);
}

.review-summary__row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}

.review-summary__rating-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-secondary);
}

.review-summary__rating-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--mastery-new-fill);
  flex-shrink: 0;
}

.review-summary__rating-badge.is-again { color: var(--tone-again); }
.review-summary__rating-badge.is-again .review-summary__rating-dot { background: var(--tone-again); }
.review-summary__rating-badge.is-hard { color: var(--tone-hard); }
.review-summary__rating-badge.is-hard .review-summary__rating-dot { background: var(--tone-hard); }
.review-summary__rating-badge.is-good { color: var(--tone-good); }
.review-summary__rating-badge.is-good .review-summary__rating-dot { background: var(--tone-good); }
.review-summary__rating-badge.is-easy { color: var(--tone-easy); }
.review-summary__rating-badge.is-easy .review-summary__rating-dot { background: var(--tone-easy); }

.review-summary__row-interval {
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.review-summary__actions {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
}

.review-summary__btn {
  height: 36px;
  padding: 0 18px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-primary);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.review-summary__btn:hover:not(:disabled) {
  border-color: rgba(107, 123, 92, 0.42);
}

.review-summary__btn--primary {
  border: none;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-weight: 600;
}

.review-summary__btn--primary:hover:not(:disabled) {
  background: var(--olive-solid-hover);
}

.review-summary__btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 640px) {
  .review-summary {
    padding: 20px 18px 36px;
  }

  .review-summary__overview-card {
    padding: 18px 20px;
  }

  .review-summary__recall {
    align-items: flex-start;
  }
}
</style>
