<template>
  <div class="review-session">
    <div class="review-session__progress-rail" aria-hidden="true">
      <div class="review-session__progress-fill" :style="{ width: `${progressPercent}%` }"></div>
    </div>

    <div class="review-session__inner">
      <header class="review-session__topbar">
        <div class="review-session__breadcrumb">
          <span v-if="subjectName" class="review-session__subject">{{ subjectName }}</span>
          <span v-if="subjectName" class="review-session__sep">·</span>
          <span class="review-session__counter">
            {{ t(reviewMessages.progressLabel, { done: passedCount, remaining: remainingCount }) }}
          </span>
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
            class="review-session__top-btn review-session__top-btn--finish"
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

      <article class="review-session__card" :class="{ 'is-revealed': revealed }">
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

        <div v-if="!revealed" class="review-session__front-stage">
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
              <kbd class="review-session__rate-key">{{ option.key }}</kbd>
              <span class="review-session__rate-label">{{ t(option.label) }}</span>
              <span class="review-session__rate-interval">{{ intervalText(option.rating) }}</span>
            </button>
          </div>
        </template>
      </article>

      <footer class="review-session__hint">
        <span class="review-session__hint-item"><kbd>Space</kbd> {{ t({ 'zh-CN': '翻面', en: 'Flip', ja: '表示' }) }}</span>
        <span class="review-session__hint-item"><kbd>1–4</kbd> {{ t({ 'zh-CN': '评分', en: 'Rate', ja: '評価' }) }}</span>
        <span class="review-session__hint-item"><kbd>Ctrl+Z</kbd> {{ t({ 'zh-CN': '撤销', en: 'Undo', ja: '戻す' }) }}</span>
        <span class="review-session__hint-item"><kbd>Esc</kbd> {{ t({ 'zh-CN': '结束', en: 'Exit', ja: '終了' }) }}</span>
      </footer>
    </div>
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
  subjectName?: string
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

const progressPercent = computed(() => {
  const total = props.passedCount + props.remainingCount
  if (total <= 0) return 0
  return Math.min(100, Math.round((props.passedCount / total) * 100))
})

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
  width: 100%;
  min-height: 100%;
  display: flex;
  flex-direction: column;
}

.review-session__progress-rail {
  width: 100%;
  height: 2px;
  background: var(--hairline-divider);
  flex-shrink: 0;
}

.review-session__progress-fill {
  height: 100%;
  background: var(--olive-accent);
  transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-session__inner {
  max-width: 780px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 28px 44px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
}

.review-session__topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.review-session__breadcrumb {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-session__subject {
  color: var(--ink-secondary);
  font-weight: 500;
}

.review-session__sep {
  opacity: 0.45;
}

.review-session__top-actions {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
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
  transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;
}

.review-session__top-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
  color: var(--ink-primary);
}

.review-session__top-btn--finish {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  border-color: transparent;
}

.review-session__top-btn--finish:hover:not(:disabled) {
  border-color: var(--olive-accent);
}

.review-session__top-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.review-session__milestone,
.review-session__error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 12px;
  font-size: 12.5px;
  line-height: 1.45;
}

.review-session__milestone {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-session__error {
  border: 1px solid var(--tone-again);
  background: var(--tone-again-bg);
  color: var(--tone-again);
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

/* Elevated Paper Card */
.review-session__card {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 34px 38px 30px;
  border-radius: 20px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--shadow-paper);
  min-height: 390px;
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
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--surface-subtle);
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
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
}

.review-session__tag--new,
.review-session__tag--practice {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-session__tag--retry {
  color: var(--due-accent);
  background: var(--due-tint);
}

.review-session__card-title {
  margin: 4px 0 0;
  font-size: 24px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink-primary);
  line-height: 1.38;
}

.review-session__front-stage {
  margin-top: auto;
  padding-top: 48px;
  display: flex;
  justify-content: center;
}

.review-session__reveal-btn {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 46px;
  padding: 0 32px;
  border-radius: 13px;
  border: none;
  background: var(--olive-accent);
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  box-shadow: 0 4px 16px -2px rgba(107, 123, 92, 0.4);
  transition: background-color 0.16s ease, transform 0.12s ease, box-shadow 0.16s ease;
}

.review-session__reveal-btn:hover:not(:disabled) {
  background: var(--olive-accent-hover);
  transform: translateY(-1px);
}

.review-session__reveal-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.review-session__reveal-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.review-session__divider {
  height: 1px;
  background: var(--hairline-divider);
}

.review-session__content {
  font-size: 15px;
  line-height: 1.78;
  color: var(--ink-primary);
  word-break: break-word;
}

.review-session__content :deep(p:first-child) {
  margin-top: 0;
}

.review-session__content :deep(p:last-child) {
  margin-bottom: 0;
}

.review-session__content :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--surface-subtle);
  font-size: 0.9em;
}

.review-session__content :deep(pre) {
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--surface-subtle);
  overflow-x: auto;
}

.review-session__content :deep(blockquote) {
  margin: 10px 0;
  padding: 6px 14px;
  border-left: 3px solid var(--olive-accent);
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  border-radius: 0 8px 8px 0;
}

/* Tactile FSRS Rating Dock */
.review-session__ratings {
  margin-top: auto;
  padding-top: 18px;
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
  padding: 14px 10px 12px;
  border-radius: 13px;
  border: 1px solid transparent;
  font-family: inherit;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.15s ease, box-shadow 0.15s ease;
}

.review-session__rate-btn:hover:not(:disabled) {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(0, 0, 0, 0.06);
}

.review-session__rate-btn:active:not(:disabled) {
  transform: scale(0.97);
}

.review-session__rate-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.review-session__rate-btn--again {
  background: var(--tone-again-bg);
  color: var(--tone-again);
}

.review-session__rate-btn--again:hover:not(:disabled) {
  border-color: var(--tone-again);
}

.review-session__rate-btn--hard {
  background: var(--tone-hard-bg);
  color: var(--tone-hard);
}

.review-session__rate-btn--hard:hover:not(:disabled) {
  border-color: var(--tone-hard);
}

.review-session__rate-btn--good {
  background: var(--tone-good-bg);
  color: var(--tone-good);
}

.review-session__rate-btn--good:hover:not(:disabled) {
  border-color: var(--tone-good);
}

.review-session__rate-btn--easy {
  background: var(--tone-easy-bg);
  color: var(--tone-easy);
}

.review-session__rate-btn--easy:hover:not(:disabled) {
  border-color: var(--tone-easy);
}

.review-session__rate-key {
  position: absolute;
  top: 7px;
  left: 9px;
  font-size: 10px;
  font-family: var(--font-family-mono, monospace);
  opacity: 0.65;
  padding: 0 4px;
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.45);
}

:global(html.dark) .review-session__rate-key {
  background: rgba(0, 0, 0, 0.28);
}

.review-session__rate-label {
  font-size: 14.5px;
  font-weight: 600;
}

.review-session__rate-interval {
  font-size: 11.5px;
  opacity: 0.82;
  font-variant-numeric: tabular-nums;
}

/* Shortcuts Footer */
.review-session__hint {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 11.5px;
  color: var(--ink-muted);
  padding-top: 2px;
}

.review-session__hint-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.review-session__hint kbd {
  font-family: var(--font-family-mono, monospace);
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 5px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
}

@media (max-width: 640px) {
  .review-session__inner {
    padding: 16px 16px 32px;
  }

  .review-session__card {
    padding: 24px 20px 22px;
  }

  .review-session__ratings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
