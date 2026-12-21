<template>
  <div class="review-session">
    <header class="review-session__topbar">
      <div class="review-session__progress">
        <span>{{ t(reviewMessages.progressLabel, { done: passedCount, remaining: remainingCount }) }}</span>
        <span v-if="practiceOnly" class="review-session__tag review-session__tag--practice">
          {{ t(reviewMessages.practiceTag) }}
        </span>
      </div>

      <div class="review-session__top-actions">
        <button
          type="button"
          class="review-session__top-btn"
          :disabled="!canUndo || isSubmitting"
          @click="emit('undo')"
        >
          <IconArrowBackUp :size="14" :stroke-width="1.9" />
          <span>{{ t(reviewMessages.undoBtn) }}</span>
        </button>

        <button
          v-if="isArchived"
          type="button"
          class="review-session__top-btn"
          :disabled="isSubmitting"
          @click="emit('reopen')"
        >
          <IconRotate :size="14" :stroke-width="1.9" />
          <span>{{ t(reviewMessages.reopenBtn) }}</span>
        </button>
        <button
          v-else
          type="button"
          class="review-session__top-btn"
          :disabled="isSubmitting"
          @click="emit('archive')"
        >
          <IconArchive :size="14" :stroke-width="1.9" />
          <span>{{ t(reviewMessages.archiveBtn) }}</span>
        </button>

        <button
          type="button"
          class="review-session__top-btn review-session__top-btn--primary"
          :disabled="isSubmitting"
          @click="emit('finish')"
        >
          <span>{{ t(reviewMessages.endBtn) }}</span>
        </button>
      </div>
    </header>

    <div v-if="milestoneVisible" class="review-session__milestone" role="status">
      <span>{{ t(reviewMessages.milestoneBanner, { count: milestoneCount }) }}</span>
      <button type="button" class="review-session__banner-btn" @click="emit('dismiss-milestone')">
        {{ t({ 'zh-CN': '知道了', en: 'Got it', ja: '閉じる' }) }}
      </button>
    </div>

    <div v-if="actionError" class="review-session__error" role="alert">
      <span>{{ actionError }}</span>
      <button type="button" class="review-session__banner-btn" @click="emit('dismiss-error')">
        {{ t({ 'zh-CN': '关闭', en: 'Dismiss', ja: '閉じる' }) }}
      </button>
    </div>

    <article class="review-session__card">
      <div class="review-session__card-meta">
        <span class="review-session__source">
          {{ t(reviewMessages.cardSourcePrefix) }} · {{ sourceName }}
        </span>
        <div class="review-session__tags">
          <span v-if="isRetry" class="review-session__tag review-session__tag--retry">
            {{ t(reviewMessages.requeueTag) }}
          </span>
          <span v-if="retentionPercent !== null" class="review-session__tag">
            {{ t(reviewMessages.retentionLabel, { pct: retentionPercent }) }}
          </span>
          <span v-else class="review-session__tag review-session__tag--new">
            {{ t(reviewMessages.newCardTag) }}
          </span>
        </div>
      </div>

      <h2 class="review-session__card-title">{{ meta.block.title }}</h2>

      <div v-if="!revealed" class="review-session__front-actions">
        <button
          type="button"
          class="review-session__reveal-btn"
          :disabled="isSubmitting"
          @click="emit('reveal')"
        >
          <IconEye :size="16" :stroke-width="1.9" />
          <span>{{ t(reviewMessages.revealBtn) }}</span>
        </button>
      </div>

      <template v-else>
        <div class="review-session__divider"></div>
        <!-- eslint-disable-next-line vue/no-v-html -->
        <div class="review-session__content markdown-body" v-html="renderedContent"></div>

        <div class="review-session__ratings">
          <button
            v-for="option in ratingOptions"
            :key="option.rating"
            type="button"
            class="review-session__rate-btn"
            :class="`review-session__rate-btn--${option.tone}`"
            :disabled="isSubmitting"
            @click="emit('rate', option.rating)"
          >
            <span class="review-session__rate-key">{{ option.key }}</span>
            <span class="review-session__rate-label">{{ t(option.label) }}</span>
            <span class="review-session__rate-interval">{{ intervalText(option.rating) }}</span>
          </button>
        </div>
      </template>
    </article>

    <footer class="review-session__hint">
      {{ t(reviewMessages.shortcutsHint) }}
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconArchive, IconArrowBackUp, IconEye, IconRotate } from '@tabler/icons-vue'
import { t, type Message } from '@/i18n'
import type { Fsrs6IntervalPreview, ReviewRating } from '@/services/localCore'
import { renderMarkdown } from '@/utils/markdown'
import { reviewMessages } from './reviewMessages'
import type { ReviewBlockMeta } from './useReviewSession'

const props = defineProps<{
  meta: ReviewBlockMeta
  sourceName: string
  isRetry: boolean
  practiceOnly: boolean
  revealed: boolean
  passedCount: number
  remainingCount: number
  previews: Record<ReviewRating, Fsrs6IntervalPreview> | null
  canUndo: boolean
  isSubmitting: boolean
  milestoneVisible: boolean
  milestoneCount: number
  actionError: string | null
}>()

const emit = defineEmits<{
  reveal: []
  rate: [rating: ReviewRating]
  undo: []
  archive: []
  reopen: []
  finish: []
  'dismiss-milestone': []
  'dismiss-error': []
}>()

const ratingOptions: Array<{
  rating: ReviewRating
  key: string
  label: Message
  tone: 'again' | 'hard' | 'good' | 'easy'
}> = [
  { rating: 'AGAIN', key: '1', label: reviewMessages.ratingAgain, tone: 'again' },
  { rating: 'HARD', key: '2', label: reviewMessages.ratingHard, tone: 'hard' },
  { rating: 'GOOD', key: '3', label: reviewMessages.ratingGood, tone: 'good' },
  { rating: 'EASY', key: '4', label: reviewMessages.ratingEasy, tone: 'easy' },
]

const isArchived = computed(() => props.meta.state?.state === 'ARCHIVED')

const retentionPercent = computed<number | null>(() => {
  if (props.meta.retrievability === null) return null
  return Math.max(0, Math.min(100, Math.round(props.meta.retrievability * 100)))
})

const renderedContent = computed(() => renderMarkdown(props.meta.block.content ?? ''))

function intervalText(rating: ReviewRating): string {
  if (props.practiceOnly) return t(reviewMessages.practiceTag)
  if (rating === 'AGAIN') return t(reviewMessages.intervalNow)
  const days = props.previews?.[rating]?.scheduledDays ?? 0
  if (days <= 0) return t(reviewMessages.intervalNow)
  return t(reviewMessages.intervalDays, { days })
}
</script>

<style scoped>
.review-session {
  max-width: 820px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.review-session__topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.review-session__progress {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-secondary);
  font-variant-numeric: tabular-nums;
}

.review-session__top-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.review-session__top-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 11px;
  border-radius: 8px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: border-color 0.15s ease, color 0.15s ease;
}

.review-session__top-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
  color: var(--ink-primary);
}

.review-session__top-btn--primary {
  color: var(--accent-text-emphasis);
  border-color: var(--olive-accent);
  background: var(--color-primary-light);
}

.review-session__top-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.review-session__milestone,
.review-session__error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 14px;
  border-radius: 10px;
  font-size: 12.5px;
  line-height: 1.45;
}

.review-session__milestone {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-session__error {
  border: 1px solid var(--color-danger);
  background: var(--surface-card);
  color: var(--color-danger);
}

.review-session__banner-btn {
  border: none;
  background: transparent;
  color: inherit;
  font-size: 12px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
}

.review-session__card {
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 28px;
  border-radius: 18px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  min-height: 320px;
}

.review-session__card-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.review-session__source {
  font-size: 12px;
  color: var(--ink-muted);
}

.review-session__tags {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.review-session__tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-secondary);
  background: var(--color-bg-secondary);
}

.review-session__tag--new {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-session__tag--retry {
  color: var(--color-warning);
  background: var(--color-bg-secondary);
}

.review-session__tag--practice {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-session__card-title {
  margin: 0;
  font-size: 22px;
  font-weight: 700;
  color: var(--ink-primary);
  line-height: 1.35;
}

.review-session__front-actions {
  margin-top: auto;
  padding-top: 28px;
  display: flex;
  justify-content: center;
}

.review-session__reveal-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 44px;
  padding: 0 28px;
  border-radius: 12px;
  border: none;
  background: var(--olive-accent);
  color: #fff;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.12s ease;
}

.review-session__reveal-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.review-session__reveal-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.review-session__divider {
  height: 1px;
  background: var(--hairline-divider);
}

.review-session__content {
  font-size: 14.5px;
  line-height: 1.7;
  color: var(--ink-primary);
  word-break: break-word;
}

.review-session__ratings {
  margin-top: auto;
  padding-top: 12px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.review-session__rate-btn {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 12px 10px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--color-bg-secondary);
  color: var(--ink-primary);
  font-family: inherit;
  cursor: pointer;
  transition: border-color 0.15s ease, transform 0.12s ease, background-color 0.15s ease;
}

.review-session__rate-btn:hover:not(:disabled) {
  transform: translateY(-1px);
}

.review-session__rate-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.review-session__rate-btn--again:hover:not(:disabled) {
  border-color: var(--color-danger);
  color: var(--color-danger);
}

.review-session__rate-btn--hard:hover:not(:disabled) {
  border-color: var(--color-warning);
  color: var(--color-warning);
}

.review-session__rate-btn--good:hover:not(:disabled) {
  border-color: var(--olive-accent);
  color: var(--accent-text-emphasis);
}

.review-session__rate-btn--easy:hover:not(:disabled) {
  border-color: var(--color-success);
  color: var(--color-success);
}

.review-session__rate-key {
  position: absolute;
  top: 6px;
  left: 8px;
  font-size: 10.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-session__rate-label {
  font-size: 14px;
  font-weight: 600;
}

.review-session__rate-interval {
  font-size: 11.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-session__hint {
  text-align: center;
  font-size: 11.5px;
  color: var(--ink-muted);
}

@media (max-width: 600px) {
  .review-session__ratings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
