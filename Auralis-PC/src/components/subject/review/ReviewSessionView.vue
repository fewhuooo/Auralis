<template>
  <div class="review-session">
    <div class="review-session__progress-rail" aria-hidden="true">
      <div class="review-session__progress-fill" :style="{ width: `${progressPercent}%` }"></div>
    </div>

    <div class="review-session__inner">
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
          <span class="review-session__sep" aria-hidden="true">·</span>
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
        <header class="review-session__card-head">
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
        </header>

        <template v-if="!revealed">
          <div
            class="review-session__frosted"
            @click="!isSubmitting && emit('reveal')"
          >
            <!-- eslint-disable-next-line vue/no-v-html -->
            <div
              v-if="hasContent"
              class="review-session__frosted-body markdown-body"
              aria-hidden="true"
              v-html="renderedContent"
            ></div>
            <div v-else class="review-session__frosted-empty">
              {{ t(reviewMessages.emptyCardContent) }}
            </div>
            <div class="review-session__frosted-veil" aria-hidden="true"></div>
          </div>

          <div class="review-session__recall-bar">
            <span class="review-session__recall-hint">
              <i class="review-session__recall-dot" aria-hidden="true"></i>
              <span>{{ t(reviewMessages.recallHint) }}</span>
            </span>

            <button
              type="button"
              class="review-session__reveal-btn"
              :disabled="isSubmitting"
              @click="emit('reveal')"
            >
              <IconEye :size="15" :stroke-width="1.9" />
              <span>{{ t(reviewMessages.revealBtn) }}</span>
            </button>
          </div>
        </template>

        <div v-else class="review-session__revealed">
          <!-- eslint-disable-next-line vue/no-v-html -->
          <div v-if="hasContent" class="review-session__content markdown-body" v-html="renderedContent"></div>
          <p v-else class="review-session__empty-body">{{ t(reviewMessages.emptyCardContent) }}</p>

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
              <span class="review-session__rate-top">
                <i class="review-session__rate-dot" aria-hidden="true"></i>
                <span class="review-session__rate-label">{{ t(option.label) }}</span>
                <kbd class="review-session__rate-key">{{ option.key }}</kbd>
              </span>
              <span class="review-session__rate-interval">{{ intervalText(option.rating) }}</span>
            </button>
          </div>
        </div>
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
  max-width: 880px;
  width: 100%;
  margin: 0 auto;
  padding: 20px 32px 32px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  flex: 1;
  box-sizing: border-box;
}

.review-session__topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 12px;
}

.review-session__left {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
}

.review-session__sep {
  color: var(--ink-muted);
  opacity: 0.5;
}

.review-session__counter {
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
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
  border-color: rgba(107, 123, 92, 0.42);
  color: var(--ink-primary);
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
  padding: 10px 16px;
  border-radius: 12px;
  font-size: 12.5px;
  line-height: 1.45;
  box-shadow: var(--card-shadow-minimal);
}

.review-session__milestone {
  border: 1px solid rgba(107, 123, 92, 0.25);
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.review-session__error {
  border: 1px solid rgba(200, 85, 80, 0.35);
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

/* 宣纸闪卡主体 */
.review-session__card {
  display: flex;
  flex-direction: column;
  gap: 22px;
  padding: 36px 44px 30px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: var(--card-shadow-minimal), 0 6px 24px -12px rgba(0, 0, 0, 0.06);
  min-height: 440px;
  flex: 1;
}

:global(html.dark) .review-session__card {
  box-shadow: var(--card-shadow-minimal), 0 10px 28px rgba(0, 0, 0, 0.34);
}

.review-session__card-head {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 20px;
  border-bottom: 1px solid var(--hairline-divider);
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
  padding: 2px 9px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-secondary);
  background: var(--surface-subtle);
  font-variant-numeric: tabular-nums;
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
  margin: 0;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.015em;
  color: var(--ink-primary);
  line-height: 1.38;
}

/* 正面：毛玻璃防剧透宣纸区 */
.review-session__frosted {
  position: relative;
  flex: 1;
  min-height: 220px;
  max-height: 340px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-paper);
  overflow: hidden;
  cursor: pointer;
  user-select: none;
  display: flex;
  flex-direction: column;
}

.review-session__frosted-body {
  padding: 24px 28px;
  font-size: 15px;
  line-height: 1.85;
  color: var(--ink-secondary);
  filter: blur(7px);
  opacity: 0.42;
  pointer-events: none;
  user-select: none;
  overflow: hidden;
}

.review-session__frosted-empty {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13px;
  color: var(--ink-muted);
}

.review-session__frosted-veil {
  position: absolute;
  inset: 0;
  backdrop-filter: blur(6px);
  -webkit-backdrop-filter: blur(6px);
  background: rgba(250, 249, 246, 0.32);
  pointer-events: none;
}

:global(html.dark) .review-session__frosted-veil {
  background: rgba(34, 33, 31, 0.38);
}

.review-session__recall-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding-top: 4px;
}

.review-session__recall-hint {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-muted);
  line-height: 1.5;
}

.review-session__recall-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--ink-muted);
  opacity: 0.5;
  flex-shrink: 0;
}

.review-session__reveal-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  height: 42px;
  padding: 0 24px;
  border-radius: 10px;
  border: none;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-size: 13.5px;
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.review-session__reveal-btn:hover:not(:disabled) {
  background: var(--olive-solid-hover);
}

.review-session__reveal-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

/* 背面：编辑式阅读正文 + 宣纸圆点评分栏 */
.review-session__revealed {
  display: flex;
  flex-direction: column;
  flex: 1;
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

.review-session__content {
  font-size: 15.5px;
  line-height: 1.85;
  color: var(--ink-primary);
  word-break: break-word;
  flex: 1;
  overflow-y: auto;
  max-height: 52vh;
}

.review-session__content :deep(p:first-child) {
  margin-top: 0;
}

.review-session__content :deep(p:last-child) {
  margin-bottom: 0;
}

.review-session__content :deep(p) {
  margin-bottom: 0.9em;
}

.review-session__content :deep(ul),
.review-session__content :deep(ol) {
  margin: 0.6em 0 0.9em;
  padding-left: 1.4em;
}

.review-session__content :deep(li) {
  margin-bottom: 0.35em;
}

.review-session__content :deep(h1),
.review-session__content :deep(h2),
.review-session__content :deep(h3),
.review-session__content :deep(h4) {
  margin: 1.1em 0 0.5em;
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
  background: var(--surface-subtle);
  border: 1px solid var(--card-border-subtle);
  overflow-x: auto;
}

.review-session__content :deep(blockquote) {
  margin: 10px 0;
  padding: 6px 14px;
  border-left: 3px solid var(--olive-accent);
  color: var(--ink-secondary);
  background: var(--surface-paper);
  border-radius: 0 8px 8px 0;
}

.review-session__content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 12px 0;
  font-size: 14px;
}

.review-session__content :deep(th),
.review-session__content :deep(td) {
  padding: 7px 10px;
  border: 1px solid var(--card-border-subtle);
  text-align: left;
}

.review-session__content :deep(th) {
  background: var(--surface-paper);
  font-weight: 600;
}

.review-session__empty-body {
  margin: 0;
  flex: 1;
  font-size: 14px;
  color: var(--ink-muted);
}

/* 白底/深底语义圆点微卡片评分栏 */
.review-session__ratings {
  margin-top: auto;
  padding-top: 18px;
  border-top: 1px solid var(--hairline-divider);
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.review-session__rate-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  padding: 12px 14px;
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

.review-session__rate-btn--good .review-session__rate-dot {
  background: var(--tone-good);
}

.review-session__rate-btn--good:hover:not(:disabled) {
  border-color: var(--tone-good);
  background: var(--tone-good-tint);
}

.review-session__rate-btn--good:hover:not(:disabled) .review-session__rate-interval {
  color: var(--tone-good);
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

/* 快捷键提示栏 */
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
  .review-session__inner {
    padding: 16px 16px 28px;
  }

  .review-session__card {
    padding: 24px 20px 22px;
  }

  .review-session__card-title {
    font-size: 22px;
  }

  .review-session__ratings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
