<template>
  <div class="review-summary">
    <header class="review-summary__header">
      <h2>{{ t(reviewMessages.summaryTitle) }}</h2>
      <p>{{ t(reviewMessages.summarySubtitle, { total: history.length, mastered: newlyMasteredCount }) }}</p>
    </header>

    <div v-if="practiceOnly" class="review-summary__practice-note" role="status">
      {{ t(reviewMessages.summaryPracticeNote) }}
    </div>

    <section class="review-summary__grid">
      <div class="review-summary__stat review-summary__stat--again">
        <span>{{ t(reviewMessages.ratingAgain) }}</span>
        <strong>{{ ratingCounts.AGAIN }}</strong>
      </div>
      <div class="review-summary__stat review-summary__stat--hard">
        <span>{{ t(reviewMessages.ratingHard) }}</span>
        <strong>{{ ratingCounts.HARD }}</strong>
      </div>
      <div class="review-summary__stat review-summary__stat--good">
        <span>{{ t(reviewMessages.ratingGood) }}</span>
        <strong>{{ ratingCounts.GOOD }}</strong>
      </div>
      <div class="review-summary__stat review-summary__stat--easy">
        <span>{{ t(reviewMessages.ratingEasy) }}</span>
        <strong>{{ ratingCounts.EASY }}</strong>
      </div>
    </section>

    <section v-if="history.length > 0" class="review-summary__table-card">
      <div class="review-summary__table-head">
        <span>{{ t({ 'zh-CN': '知识块', en: 'Block', ja: 'ブロック' }) }}</span>
        <span>{{ t({ 'zh-CN': '评估', en: 'Rating', ja: '評価' }) }}</span>
        <span>{{ t(reviewMessages.summaryNextColumn) }}</span>
      </div>
      <div
        v-for="(entry, index) in history"
        :key="`${entry.blockId}-${index}`"
        class="review-summary__row"
      >
        <span class="review-summary__row-title">{{ entry.blockTitle }}</span>
        <span class="review-summary__row-rating">{{ ratingText(entry.rating) }}</span>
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
import { t } from '@/i18n'
import type { ReviewRating } from '@/services/localCore'
import { reviewMessages } from './reviewMessages'
import type { ReviewSessionHistoryEntry } from './useReviewSession'

defineProps<{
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
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
  padding: 28px 24px 40px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.review-summary__header h2 {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 700;
  color: var(--ink-primary);
}

.review-summary__header p {
  margin: 0;
  font-size: 13.5px;
  color: var(--ink-secondary);
}

.review-summary__practice-note {
  padding: 10px 14px;
  border-radius: 10px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-size: 12.5px;
}

.review-summary__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
}

.review-summary__stat {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  font-variant-numeric: tabular-nums;
}

.review-summary__stat span {
  font-size: 12px;
  color: var(--ink-muted);
}

.review-summary__stat strong {
  font-size: 24px;
  font-weight: 700;
  color: var(--ink-primary);
}

.review-summary__stat--again strong {
  color: var(--color-danger);
}

.review-summary__stat--hard strong {
  color: var(--color-warning);
}

.review-summary__stat--good strong {
  color: var(--accent-text-emphasis);
}

.review-summary__stat--easy strong {
  color: var(--color-success);
}

.review-summary__table-card {
  border-radius: 14px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  overflow: hidden;
}

.review-summary__table-head,
.review-summary__row {
  display: grid;
  grid-template-columns: 1fr 90px 110px;
  gap: 12px;
  align-items: center;
  padding: 10px 16px;
  font-size: 12.5px;
}

.review-summary__table-head {
  background: var(--color-bg-secondary);
  color: var(--ink-muted);
  font-weight: 600;
}

.review-summary__row {
  border-top: 1px solid var(--hairline-divider);
  color: var(--ink-primary);
}

.review-summary__row-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-summary__row-rating {
  color: var(--ink-secondary);
}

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
  height: 38px;
  padding: 0 18px;
  border-radius: 10px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-primary);
  font-size: 13px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
}

.review-summary__btn--primary {
  border: none;
  background: var(--olive-accent);
  color: #fff;
  font-weight: 600;
}

.review-summary__btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

@media (max-width: 600px) {
  .review-summary__grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
