<template>
  <div class="review-summary">
    <section class="review-summary__hero">
      <div class="review-summary__emblem">
        <IconCircleCheck :size="26" :stroke-width="1.8" />
      </div>
      <h2>{{ t(reviewMessages.summaryTitle) }}</h2>
      <p>{{ t(reviewMessages.summarySubtitle, { total: history.length, mastered: newlyMasteredCount }) }}</p>

      <div v-if="practiceOnly" class="review-summary__practice-note" role="status">
        {{ t(reviewMessages.summaryPracticeNote) }}
      </div>

      <div v-if="totalRated > 0" class="review-summary__recall-chip">
        <span>{{ t(reviewMessages.recallRateLabel) }}</span>
        <strong>{{ recallRatePercent }}%</strong>
      </div>
    </section>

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

    <div v-if="totalRated > 0" class="review-summary__bar" aria-hidden="true">
      <div v-if="ratingCounts.AGAIN > 0" class="review-summary__seg review-summary__seg--again" :style="{ flex: ratingCounts.AGAIN }"></div>
      <div v-if="ratingCounts.HARD > 0" class="review-summary__seg review-summary__seg--hard" :style="{ flex: ratingCounts.HARD }"></div>
      <div v-if="ratingCounts.GOOD > 0" class="review-summary__seg review-summary__seg--good" :style="{ flex: ratingCounts.GOOD }"></div>
      <div v-if="ratingCounts.EASY > 0" class="review-summary__seg review-summary__seg--easy" :style="{ flex: ratingCounts.EASY }"></div>
    </div>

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
        <span>
          <span class="review-summary__rating-pill" :class="`is-${entry.rating.toLowerCase()}`">
            {{ ratingText(entry.rating) }}
          </span>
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
  max-width: 740px;
  width: 100%;
  margin: 0 auto;
  padding: 36px 28px 56px;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.review-summary__hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 8px;
  padding: 28px 24px;
  border-radius: 20px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
}

.review-summary__emblem {
  width: 48px;
  height: 48px;
  border-radius: 15px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.review-summary__hero h2 {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink-primary);
}

.review-summary__hero p {
  margin: 0;
  font-size: 13.5px;
  color: var(--ink-secondary);
}

.review-summary__recall-chip {
  margin-top: 6px;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 5px 14px;
  border-radius: 999px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
}

.review-summary__recall-chip strong {
  font-size: 14px;
  font-weight: 700;
}

.review-summary__practice-note {
  margin-top: 4px;
  padding: 7px 14px;
  border-radius: 10px;
  background: var(--due-tint);
  color: var(--due-accent);
  font-size: 12px;
}

.review-summary__grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.review-summary__stat {
  display: flex;
  flex-direction: column;
  gap: 5px;
  padding: 15px 16px;
  border-radius: 14px;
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
  line-height: 1.1;
}

.review-summary__stat--again strong { color: var(--tone-again); }
.review-summary__stat--hard strong { color: var(--tone-hard); }
.review-summary__stat--good strong { color: var(--tone-good); }
.review-summary__stat--easy strong { color: var(--tone-easy); }

.review-summary__bar {
  display: flex;
  height: 7px;
  border-radius: 999px;
  overflow: hidden;
  gap: 2px;
}

.review-summary__seg--again { background: var(--tone-again); }
.review-summary__seg--hard { background: var(--tone-hard); }
.review-summary__seg--good { background: var(--tone-good); }
.review-summary__seg--easy { background: var(--tone-easy); }

.review-summary__table-card {
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--shadow-card);
  overflow: hidden;
}

.review-summary__table-head,
.review-summary__row {
  display: grid;
  grid-template-columns: 1fr 96px 104px;
  gap: 12px;
  align-items: center;
  padding: 11px 18px;
  font-size: 12.5px;
}

.review-summary__table-head {
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-weight: 600;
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

.review-summary__rating-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
}

.review-summary__rating-pill.is-again { background: var(--tone-again-bg); color: var(--tone-again); }
.review-summary__rating-pill.is-hard { background: var(--tone-hard-bg); color: var(--tone-hard); }
.review-summary__rating-pill.is-good { background: var(--tone-good-bg); color: var(--tone-good); }
.review-summary__rating-pill.is-easy { background: var(--tone-easy-bg); color: var(--tone-easy); }
.review-summary__rating-pill.is-archive,
.review-summary__rating-pill.is-reopen { background: var(--surface-subtle); color: var(--ink-secondary); }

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
  height: 40px;
  padding: 0 20px;
  border-radius: 11px;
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
  border-color: var(--olive-accent);
}

.review-summary__btn--primary {
  border: none;
  background: var(--olive-accent);
  color: #FFFFFF;
  font-weight: 600;
  box-shadow: 0 4px 14px -2px rgba(107, 123, 92, 0.36);
}

.review-summary__btn--primary:hover:not(:disabled) {
  background: var(--olive-accent-hover);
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
