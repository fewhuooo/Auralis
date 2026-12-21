<template>
  <div class="review-session">
    <header class="review-session__topbar">
      <div class="review-session__left">
        <button
          type="button"
          class="review-session__top-btn"
          :disabled="isSubmitting"
          @click="emit('finish')"
        >
          <IconArrowLeft :size="14" :stroke-width="1.9" />
          <span>{{ t(reviewMessages.endBtn) }}</span>
        </button>
        <span v-if="practiceOnly" class="review-session__mode-pill">
          {{ t(reviewMessages.modePractice) }}
        </span>
      </div>

      <div class="review-session__center">
        <span class="review-session__counter">
          {{ t(reviewMessages.progressLabel, { done: passedCount, remaining: remainingCount }) }}
        </span>
        <div class="review-session__mini-track" aria-hidden="true">
          <div class="review-session__mini-fill" :style="{ width: `${progressPercent}%` }"></div>
        </div>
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
      </div>
    </header>

    <div class="review-session__progress-rail" aria-hidden="true">
      <div class="review-session__progress-fill" :style="{ width: `${progressPercent}%` }"></div>
    </div>

    <div v-if="milestoneVisible" class="review-session__banner review-session__banner--milestone" role="status">
      <span>{{ t(reviewMessages.milestoneBanner, { count: milestoneCount }) }}</span>
      <button type="button" class="review-session__banner-btn" @click="emit('dismiss-milestone')">
        {{ t({ 'zh-CN': '知道了', en: 'Got it', ja: '閉じる' }) }}
      </button>
    </div>

    <div v-if="actionError" class="review-session__banner review-session__banner--error" role="alert">
      <span>{{ actionError }}</span>
      <button type="button" class="review-session__banner-btn" @click="emit('dismiss-error')">
        {{ t({ 'zh-CN': '关闭', en: 'Dismiss', ja: '閉じる' }) }}
      </button>
    </div>

    <main class="review-session__stage">
      <article
        v-if="!revealed"
        class="review-session__prompt"
        @click="!isSubmitting && emit('reveal')"
      >
        <div class="review-session__meta">
          <span v-if="subjectName" class="review-session__context">{{ subjectName }}</span>
          <template v-if="sourceName">
            <span v-if="subjectName" class="review-session__meta-sep" aria-hidden="true">·</span>
            <span class="review-session__context">{{ sourceName }}</span>
          </template>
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

        <h2 class="review-session__prompt-title">{{ meta.block.title }}</h2>
        <span class="review-session__prompt-rule" aria-hidden="true"></span>
        <p class="review-session__recall-hint">{{ t(reviewMessages.recallHint) }}</p>
      </article>

      <article v-else class="review-session__sheet">
        <header class="review-session__sheet-head">
          <div class="review-session__meta review-session__meta--sheet">
            <div class="review-session__meta-context">
              <span v-if="subjectName" class="review-session__context">{{ subjectName }}</span>
              <template v-if="sourceName">
                <span v-if="subjectName" class="review-session__meta-sep" aria-hidden="true">·</span>
                <span class="review-session__context">{{ sourceName }}</span>
              </template>
            </div>
            <div class="review-session__meta-tags">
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

          <h2 class="review-session__sheet-title">{{ meta.block.title }}</h2>
        </header>

        <!-- eslint-disable-next-line vue/no-v-html -->
        <div v-if="hasContent" class="review-session__content markdown-body" v-html="renderedContent"></div>
        <p v-else class="review-session__empty-body">{{ t(reviewMessages.emptyCardContent) }}</p>
      </article>
    </main>

    <footer class="review-session__dock">
      <button
        v-if="!revealed"
        type="button"
        class="review-session__reveal-btn"
        :disabled="isSubmitting"
        @click="emit('reveal')"
      >
        <IconEye :size="15" :stroke-width="1.9" />
        <span>{{ t(reviewMessages.revealBtn) }}</span>
      </button>

      <div v-else class="review-session__ratings">
        <button
          v-for="option in ratingOptions"
          :key="option.rating"
          type="button"
          class="review-session__rate-btn"
          :class="`review-session__rate-btn--${option.tone}`"
          :disabled="isSubmitting"
          @click="emit('rate', option.rating)"
        >
          <span class="review-session__rate-top">
            <i class="review-session__rate-dot" aria-hidden="true"></i>
            <span class="review-session__rate-label">{{ t(option.label) }}</span>
            <kbd class="review-session__rate-key">{{ option.key }}</kbd>
          </span>
          <span class="review-session__rate-interval">{{ intervalText(option.rating) }}</span>
        </button>
      </div>

      <div class="review-session__hint">
        <span class="review-session__hint-item"><kbd>Space</kbd> {{ t({ 'zh-CN': '翻面', en: 'Flip', ja: '表示' }) }}</span>
        <span class="review-session__hint-item"><kbd>1–4</kbd> {{ t({ 'zh-CN': '评分', en: 'Rate', ja: '評価' }) }}</span>
        <span class="review-session__hint-item"><kbd>Ctrl+Z</kbd> {{ t({ 'zh-CN': '撤销', en: 'Undo', ja: '戻す' }) }}</span>
        <span class="review-session__hint-item"><kbd>Esc</kbd> {{ t({ 'zh-CN': '结束', en: 'Exit', ja: '終了' }) }}</span>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { IconArchive, IconArrowBackUp, IconArrowLeft, IconEye, IconRotate } from '@tabler/icons-vue'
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
const hasContent = computed(() => Boolean(props.meta.block.content?.trim()))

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
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-card);
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  box-sizing: border-box;
  overflow: hidden;
}

/* Zone 1: Edge-to-edge topbar */
.review-session__topbar {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: 1fr auto 1fr;
  align-items: center;
  gap: 16px;
  padding: 12px 28px;
  border-bottom: 1px solid var(--hairline-divider);
  background: var(--surface-card);
}

.review-session__left {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  justify-self: start;
}

.review-session__center {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  justify-self: center;
}

.review-session__counter {
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-session__mini-track {
  width: 88px;
  height: 3px;
  border-radius: 999px;
  background: var(--surface-subtle);
  overflow: hidden;
}

.review-session__mini-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--olive-accent);
  transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-session__top-actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  justify-self: end;
}

.review-session__top-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border-radius: 8px;
  border: none;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.review-session__top-btn:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.review-session__top-btn:disabled {
  opacity: 0.42;
  cursor: not-allowed;
}

.review-session__mode-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  white-space: nowrap;
}

.review-session__progress-rail {
  width: 100%;
  height: 2px;
  background: transparent;
  flex-shrink: 0;
  margin-top: -1px;
}

.review-session__progress-fill {
  height: 100%;
  background: var(--olive-accent);
  transition: width 0.35s cubic-bezier(0.22, 1, 0.36, 1);
}

/* Inline banners */
.review-session__banner {
  flex-shrink: 0;
  max-width: 760px;
  width: calc(100% - 48px);
  margin: 14px auto 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 16px;
  border-radius: 11px;
  font-size: 12.5px;
  line-height: 1.45;
  box-sizing: border-box;
}

.review-session__banner--milestone {
  border: 1px solid rgba(107, 123, 92, 0.25);
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-session__banner--error {
  border: 1px solid rgba(200, 85, 80, 0.32);
  background: var(--tone-again-tint);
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

/* Zone 2: Unboxed editorial reading stage */
.review-session__stage {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 36px 32px 44px;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

.review-session__meta {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.review-session__meta--sheet {
  width: 100%;
  justify-content: space-between;
}

.review-session__meta-context {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}

.review-session__meta-tags {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.review-session__context {
  color: var(--ink-muted);
}

.review-session__meta-sep {
  color: var(--ink-muted);
  opacity: 0.48;
}

.review-session__tag {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  font-variant-numeric: tabular-nums;
}

.review-session__tag--new {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-session__tag--retry {
  color: var(--due-accent);
  background: var(--due-tint);
}

/* Front: calm optically centered prompt */
.review-session__prompt {
  width: 100%;
  max-width: 720px;
  margin: auto;
  padding: 24px 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 20px;
  cursor: pointer;
  user-select: none;
  animation: review-content-in 0.2s ease-out;
}

.review-session__prompt-title {
  margin: 0;
  font-size: clamp(28px, 3vw, 36px);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.32;
  color: var(--ink-primary);
  text-wrap: balance;
}

.review-session__prompt-rule {
  width: 44px;
  height: 2px;
  border-radius: 999px;
  background: var(--olive-accent);
  opacity: 0.5;
  transition: width 0.2s ease, opacity 0.2s ease;
}

.review-session__prompt:hover .review-session__prompt-rule {
  width: 64px;
  opacity: 0.85;
}

.review-session__recall-hint {
  margin: 0;
  max-width: 480px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-muted);
}

/* Back: unclipped editorial reading sheet */
.review-session__sheet {
  width: 100%;
  max-width: 760px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 22px;
  animation: review-content-in 0.2s ease-out;
}

@keyframes review-content-in {
  from {
    opacity: 0;
    transform: translateY(4px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

.review-session__sheet-head {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--hairline-divider);
}

.review-session__sheet-title {
  margin: 0;
  font-size: clamp(24px, 2.4vw, 30px);
  font-weight: 650;
  letter-spacing: -0.018em;
  line-height: 1.34;
  color: var(--ink-primary);
}

.review-session__content {
  font-size: 16px;
  line-height: 1.88;
  color: var(--ink-primary);
  word-break: break-word;
}

.review-session__content :deep(p:first-child) {
  margin-top: 0;
}

.review-session__content :deep(p:last-child) {
  margin-bottom: 0;
}

.review-session__content :deep(p) {
  margin-bottom: 0.95em;
}

.review-session__content :deep(ul),
.review-session__content :deep(ol) {
  margin: 0.6em 0 0.95em;
  padding-left: 1.4em;
}

.review-session__content :deep(li) {
  margin-bottom: 0.38em;
}

.review-session__content :deep(h1),
.review-session__content :deep(h2),
.review-session__content :deep(h3),
.review-session__content :deep(h4) {
  margin: 1.15em 0 0.5em;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-session__content :deep(code) {
  padding: 1px 5px;
  border-radius: 5px;
  background: var(--surface-subtle);
  font-size: 0.9em;
}

.review-session__content :deep(pre) {
  padding: 14px 16px;
  border-radius: 10px;
  background: var(--surface-paper);
  border: 1px solid var(--card-border-subtle);
  overflow-x: auto;
}

.review-session__content :deep(blockquote) {
  margin: 12px 0;
  padding: 8px 16px;
  border-left: 3px solid var(--olive-accent);
  color: var(--ink-secondary);
  background: var(--surface-paper);
  border-radius: 0 8px 8px 0;
}

.review-session__content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 14px 0;
  font-size: 14.5px;
}

.review-session__content :deep(th),
.review-session__content :deep(td) {
  padding: 8px 12px;
  border: 1px solid var(--card-border-subtle);
  text-align: left;
}

.review-session__content :deep(th) {
  background: var(--surface-paper);
  font-weight: 600;
}

.review-session__empty-body {
  margin: 0;
  font-size: 14.5px;
  color: var(--ink-muted);
}

/* Zone 3: Full-width anchored bottom dock */
.review-session__dock {
  flex-shrink: 0;
  border-top: 1px solid var(--hairline-divider);
  background: var(--surface-paper);
  padding: 16px 28px 14px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
}

.review-session__reveal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 44px;
  min-width: 240px;
  padding: 0 28px;
  border-radius: 10px;
  border: none;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-size: 14px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, opacity 0.15s ease, transform 0.12s ease;
}

.review-session__reveal-btn:hover:not(:disabled) {
  background: var(--olive-solid-hover);
}

.review-session__reveal-btn:active:not(:disabled) {
  transform: scale(0.99);
}

.review-session__reveal-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.review-session__ratings {
  width: 100%;
  max-width: 740px;
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.review-session__rate-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 11px 14px;
  border-radius: 11px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform 0.14s ease, border-color 0.15s ease, background-color 0.15s ease;
}

.review-session__rate-btn:hover:not(:disabled) {
  transform: translateY(-1px);
}

.review-session__rate-btn:active:not(:disabled) {
  transform: scale(0.985);
}

.review-session__rate-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.review-session__rate-top {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
}

.review-session__rate-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-session__rate-label {
  font-size: 14px;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-session__rate-key {
  margin-left: auto;
  font-family: var(--font-family-mono, monospace);
  font-size: 10.5px;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-paper);
  color: var(--ink-muted);
}

.review-session__rate-interval {
  padding-left: 14px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  transition: color 0.15s ease;
}

.review-session__rate-btn--again .review-session__rate-dot {
  background: var(--tone-again);
}

.review-session__rate-btn--again:hover:not(:disabled) {
  border-color: var(--tone-again);
  background: var(--tone-again-tint);
}

.review-session__rate-btn--again:hover:not(:disabled) .review-session__rate-interval {
  color: var(--tone-again);
}

.review-session__rate-btn--hard .review-session__rate-dot {
  background: var(--tone-hard);
}

.review-session__rate-btn--hard:hover:not(:disabled) {
  border-color: var(--tone-hard);
  background: var(--tone-hard-tint);
}

.review-session__rate-btn--hard:hover:not(:disabled) .review-session__rate-interval {
  color: var(--tone-hard);
}

.review-session__rate-btn--good {
  border-color: rgba(107, 123, 92, 0.34);
  background: linear-gradient(180deg, var(--surface-card) 0%, var(--tone-good-tint) 100%);
}

:global(html.dark) .review-session__rate-btn--good {
  border-color: rgba(139, 154, 110, 0.38);
}

.review-session__rate-btn--good .review-session__rate-dot {
  background: var(--tone-good);
}

.review-session__rate-btn--good .review-session__rate-interval {
  color: var(--accent-text-emphasis);
}

.review-session__rate-btn--good:hover:not(:disabled) {
  border-color: var(--tone-good);
  background: var(--tone-good-tint);
}

.review-session__rate-btn--easy .review-session__rate-dot {
  background: var(--tone-easy);
}

.review-session__rate-btn--easy:hover:not(:disabled) {
  border-color: var(--tone-easy);
  background: var(--tone-easy-tint);
}

.review-session__rate-btn--easy:hover:not(:disabled) .review-session__rate-interval {
  color: var(--tone-easy);
}

.review-session__hint {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 11.5px;
  color: var(--ink-muted);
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

@media (max-width: 720px) {
  .review-session__topbar {
    grid-template-columns: 1fr auto;
    padding: 10px 16px;
    gap: 10px;
  }

  .review-session__center {
    grid-column: 1 / -1;
    order: 3;
    justify-self: start;
  }

  .review-session__banner {
    width: calc(100% - 32px);
  }

  .review-session__stage {
    padding: 28px 20px 36px;
  }

  .review-session__dock {
    padding: 14px 16px 12px;
  }

  .review-session__reveal-btn {
    width: 100%;
    min-width: 0;
  }

  .review-session__ratings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
