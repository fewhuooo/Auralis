<template>
  <div class="review-session">
    <div class="review-session__shell">
      <header class="review-session__topbar">
        <div class="review-session__topbar-left">
          <button
            type="button"
            class="review-session__ghost-btn review-session__ghost-btn--lead"
            :disabled="isSubmitting"
            @click="emit('finish')"
          >
            <IconArrowLeft :size="14" :stroke-width="1.9" />
            <span>{{ t(reviewMessages.endBtn) }}</span>
          </button>
          <span v-if="subjectName" class="review-session__meta-sep" aria-hidden="true">·</span>
          <span v-if="subjectName" class="review-session__subject-name">{{ subjectName }}</span>
          <span class="review-session__mode-badge">
            {{ practiceOnly ? t(reviewMessages.modePractice) : t(reviewMessages.modeContinuous) }}
          </span>
        </div>

        <div class="review-session__topbar-right">
          <button
            type="button"
            class="review-session__ghost-btn"
            :disabled="!canUndo || isSubmitting"
            @click="emit('undo')"
          >
            <IconArrowBackUp :size="14" :stroke-width="1.9" />
            <span>{{ t(reviewMessages.undoBtn) }}</span>
          </button>

          <button
            v-if="isArchived"
            type="button"
            class="review-session__ghost-btn review-session__ghost-btn--tail"
            :disabled="isSubmitting"
            @click="emit('reopen')"
          >
            <IconRotate :size="14" :stroke-width="1.9" />
            <span>{{ t(reviewMessages.reopenBtn) }}</span>
          </button>
          <button
            v-else
            type="button"
            class="review-session__ghost-btn review-session__ghost-btn--tail"
            :disabled="isSubmitting"
            @click="emit('archive')"
          >
            <IconArchive :size="14" :stroke-width="1.9" />
            <span>{{ t(reviewMessages.archiveBtn) }}</span>
          </button>
        </div>
      </header>

      <div v-if="milestoneVisible" class="review-session__notice review-session__notice--milestone" role="status">
        <span>{{ t(reviewMessages.milestoneBanner, { count: milestoneCount }) }}</span>
        <button type="button" class="review-session__notice-btn" @click="emit('dismiss-milestone')">
          {{ t({ 'zh-CN': '知道了', en: 'Got it', ja: '閉じる' }) }}
        </button>
      </div>

      <div v-if="actionError" class="review-session__notice review-session__notice--error" role="alert">
        <span>{{ actionError }}</span>
        <button type="button" class="review-session__notice-btn" @click="emit('dismiss-error')">
          {{ t({ 'zh-CN': '关闭', en: 'Dismiss', ja: '閉じる' }) }}
        </button>
      </div>

      <div class="review-session__grid">
        <article class="review-session__card">
          <template v-if="!revealed">
            <div class="review-session__eyebrow">
              <div class="review-session__eyebrow-left">
                <span class="review-session__ordinal">#{{ currentOrdinal }}</span>
                <template v-if="sourceName">
                  <span class="review-session__meta-sep" aria-hidden="true">·</span>
                  <span class="review-session__source">{{ sourceName }}</span>
                </template>
              </div>
              <div class="review-session__eyebrow-tags">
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

            <div class="review-session__recall-stage" @click="!isSubmitting && emit('reveal')">
              <h2 class="review-session__front-title">{{ meta.block.title }}</h2>
              <span class="review-session__front-rule" aria-hidden="true"></span>
              <p class="review-session__recall-hint">{{ t(reviewMessages.recallHint) }}</p>
            </div>

            <footer class="review-session__card-footer review-session__card-footer--front">
              <span class="review-session__footer-cue">
                <kbd>Space</kbd> {{ t({ 'zh-CN': '翻面', en: 'Flip', ja: '表示' }) }}
                <span class="review-session__meta-sep" aria-hidden="true">·</span>
                <kbd>Esc</kbd> {{ t({ 'zh-CN': '结束', en: 'Exit', ja: '終了' }) }}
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
            </footer>
          </template>

          <template v-else>
            <header class="review-session__card-head">
              <div class="review-session__eyebrow review-session__eyebrow--flush">
                <div class="review-session__eyebrow-left">
                  <span class="review-session__ordinal">#{{ currentOrdinal }}</span>
                  <template v-if="sourceName">
                    <span class="review-session__meta-sep" aria-hidden="true">·</span>
                    <span class="review-session__source">{{ sourceName }}</span>
                  </template>
                </div>
                <div class="review-session__eyebrow-tags">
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
              <h2 class="review-session__back-title">{{ meta.block.title }}</h2>
            </header>

            <div class="review-session__body">
              <!-- eslint-disable-next-line vue/no-v-html -->
              <div v-if="hasContent" class="review-session__content markdown-body" v-html="renderedContent"></div>
              <p v-else class="review-session__empty-body">{{ t(reviewMessages.emptyCardContent) }}</p>
            </div>

            <footer class="review-session__card-footer review-session__card-footer--ratings">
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
            </footer>
          </template>
        </article>

        <aside class="review-session__aside">
          <section class="review-session__panel">
            <div class="review-session__panel-head">
              <h3 class="review-session__panel-title">{{ t(reviewMessages.sessionProgressTitle) }}</h3>
              <span class="review-session__panel-meta">{{ passedCount }} / {{ totalCount }}</span>
            </div>

            <div class="review-session__progress-body">
              <div class="review-session__progress-pct">
                <strong>{{ progressPercent }}</strong><small>%</small>
              </div>
              <div
                class="review-session__bar-track"
                role="progressbar"
                :aria-valuenow="passedCount"
                :aria-valuemin="0"
                :aria-valuemax="totalCount"
              >
                <div class="review-session__bar-fill" :style="{ width: `${progressPercent}%` }"></div>
              </div>
            </div>

            <div class="review-session__tally">
              <span class="review-session__tally-item">
                <i class="review-session__dot review-session__dot--again"></i>
                <span>{{ t(reviewMessages.ratingAgain) }}</span>
                <strong>{{ effectiveRatingCounts.AGAIN }}</strong>
              </span>
              <span class="review-session__tally-item">
                <i class="review-session__dot review-session__dot--hard"></i>
                <span>{{ t(reviewMessages.ratingHard) }}</span>
                <strong>{{ effectiveRatingCounts.HARD }}</strong>
              </span>
              <span class="review-session__tally-item">
                <i class="review-session__dot review-session__dot--good"></i>
                <span>{{ t(reviewMessages.ratingGood) }}</span>
                <strong>{{ effectiveRatingCounts.GOOD }}</strong>
              </span>
              <span class="review-session__tally-item">
                <i class="review-session__dot review-session__dot--easy"></i>
                <span>{{ t(reviewMessages.ratingEasy) }}</span>
                <strong>{{ effectiveRatingCounts.EASY }}</strong>
              </span>
            </div>
          </section>

          <section class="review-session__panel review-session__panel--queue">
            <div class="review-session__panel-head">
              <h3 class="review-session__panel-title">{{ t(reviewMessages.queuePreviewTitle) }}</h3>
              <span class="review-session__panel-meta">
                {{ t(reviewMessages.remainingBadge, { count: remainingCount }) }}
              </span>
            </div>

            <ul v-if="effectiveUpcomingItems.length > 0" class="review-session__queue-list">
              <li
                v-for="(item, index) in effectiveUpcomingItems"
                :key="`${item.id}-${index}`"
                class="review-session__queue-row"
              >
                <span class="review-session__queue-index">{{ String(passedCount + 2 + index).padStart(2, '0') }}</span>
                <span class="review-session__queue-title" :title="item.title">{{ item.title }}</span>
                <i v-if="item.isRetry" class="review-session__retry-dot" :title="t(reviewMessages.requeueTag)"></i>
              </li>
            </ul>
            <p v-else class="review-session__queue-empty">
              {{ t(reviewMessages.lastCardHint) }}
            </p>
          </section>

          <div class="review-session__shortcut-legend">
            <span class="review-session__legend-item"><kbd>Space</kbd> {{ t({ 'zh-CN': '翻面', en: 'Flip', ja: '表示' }) }}</span>
            <span class="review-session__legend-item"><kbd>1–4</kbd> {{ t({ 'zh-CN': '评分', en: 'Rate', ja: '評価' }) }}</span>
            <span class="review-session__legend-item"><kbd>Ctrl+Z</kbd> {{ t({ 'zh-CN': '撤销', en: 'Undo', ja: '戻す' }) }}</span>
            <span class="review-session__legend-item"><kbd>Esc</kbd> {{ t({ 'zh-CN': '结束', en: 'Exit', ja: '終了' }) }}</span>
          </div>
        </aside>
      </div>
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
  ratingCounts?: Record<ReviewRating, number>
  upcomingItems?: Array<{ id: string; title: string; isRetry: boolean }>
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
const totalCount = computed(() => props.passedCount + props.remainingCount)
const currentOrdinal = computed(() => String(props.passedCount + 1).padStart(2, '0'))

const progressPercent = computed(() => {
  if (totalCount.value <= 0) return 0
  return Math.min(100, Math.round((props.passedCount / totalCount.value) * 100))
})

const retentionPercent = computed<number | null>(() => {
  if (props.meta.retrievability === null) return null
  return Math.max(0, Math.min(100, Math.round(props.meta.retrievability * 100)))
})

const effectiveRatingCounts = computed<Record<ReviewRating, number>>(() =>
  props.ratingCounts ?? { AGAIN: 0, HARD: 0, GOOD: 0, EASY: 0 },
)

const effectiveUpcomingItems = computed(() => props.upcomingItems ?? [])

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
  background: transparent;
  container-type: inline-size;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.review-session__shell {
  width: min(92%, 1140px);
  max-width: 1140px;
  height: 100%;
  max-height: 700px;
  margin: auto;
  padding: 20px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  box-sizing: border-box;
}

/* Unboxed top strip directly on #F7F6F3 / #181816 canvas */
.review-session__topbar {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-session__topbar-left,
.review-session__topbar-right {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.review-session__ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 8px;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  font-size: 12.5px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.review-session__ghost-btn--lead {
  margin-left: -8px;
  color: var(--ink-secondary);
}

.review-session__ghost-btn--tail {
  margin-right: -8px;
}

.review-session__ghost-btn:hover:not(:disabled) {
  background: rgba(44, 46, 43, 0.045);
  color: var(--ink-primary);
}

:global(html.dark) .review-session__ghost-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.06);
}

.review-session__ghost-btn:disabled {
  opacity: 0.42;
  cursor: default;
}

.review-session__subject-name {
  font-size: calc(13.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-session__meta-sep {
  color: var(--ink-muted);
  opacity: 0.45;
  flex-shrink: 0;
}

.review-session__mode-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  white-space: nowrap;
  flex-shrink: 0;
}

/* Inline flat notices matching ReviewDashboard */
.review-session__notice {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 11px 16px;
  border-radius: 12px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  font-size: 12.5px;
  line-height: 1.45;
}

.review-session__notice--milestone {
  border-color: rgba(107, 123, 92, 0.32);
  color: var(--accent-text-emphasis);
}

.review-session__notice--error {
  border-color: rgba(200, 85, 80, 0.35);
  color: var(--tone-again);
}

.review-session__notice-btn {
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  border-radius: 7px;
  padding: 3px 10px;
  font-size: 12px;
  font-weight: 500;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

/* Balanced 2-column studio grid */
.review-session__grid {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) 288px;
  gap: 20px;
}

/* Left: Primary pure-white flat flashcard panel */
.review-session__card {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  overflow: hidden;
}

.review-session__eyebrow {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  padding: 20px 30px 0;
}

.review-session__eyebrow--flush {
  padding: 0;
}

.review-session__eyebrow-left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.review-session__ordinal {
  font-weight: 600;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-session__source {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.review-session__eyebrow-tags {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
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
  white-space: nowrap;
}

.review-session__tag--new {
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.review-session__tag--retry {
  color: var(--due-accent);
  background: var(--due-tint);
}

/* Front recall stage */
.review-session__recall-stage {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: flex-start;
  padding: 24px 30px 32px;
  gap: 16px;
  cursor: pointer;
  user-select: none;
  animation: review-card-fade 0.18s ease-out;
}

.review-session__front-title {
  margin: 0;
  font-size: clamp(24px, 2.4vw, 30px);
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.35;
  color: var(--ink-primary);
  text-wrap: balance;
}

.review-session__front-rule {
  width: 36px;
  height: 2px;
  border-radius: 999px;
  background: var(--olive-accent);
  opacity: 0.55;
  transition: width 0.2s ease, opacity 0.2s ease;
}

.review-session__recall-stage:hover .review-session__front-rule {
  width: 54px;
  opacity: 0.88;
}

.review-session__recall-hint {
  margin: 0;
  max-width: 480px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink-muted);
}

/* Back answer stage */
.review-session__card-head {
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 20px 30px 18px;
  border-bottom: 1px solid var(--hairline-divider);
}

.review-session__back-title {
  margin: 0;
  font-size: clamp(20px, 2vw, 24px);
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 1.35;
  color: var(--ink-primary);
}

.review-session__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 24px 30px;
  animation: review-card-fade 0.18s ease-out;
}

@keyframes review-card-fade {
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
}

.review-session__content :deep(p:first-child) {
  margin-top: 0;
}

.review-session__content :deep(p:last-child) {
  margin-bottom: 0;
}

.review-session__content :deep(p) {
  margin-bottom: 0.92em;
}

.review-session__content :deep(ul),
.review-session__content :deep(ol) {
  margin: 0.6em 0 0.92em;
  padding-left: 1.4em;
}

.review-session__content :deep(li) {
  margin-bottom: 0.36em;
}

.review-session__content :deep(h1),
.review-session__content :deep(h2),
.review-session__content :deep(h3),
.review-session__content :deep(h4) {
  margin: 1.12em 0 0.48em;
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
  font-size: 14px;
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
  font-size: 14px;
  color: var(--ink-muted);
}

/* Integrated card footer */
.review-session__card-footer {
  flex-shrink: 0;
  border-top: 1px solid var(--hairline-divider);
  background: var(--surface-paper);
}

.review-session__card-footer--front {
  padding: 14px 30px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.review-session__card-footer--ratings {
  padding: 14px 22px 16px;
}

.review-session__footer-cue {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  color: var(--ink-muted);
  white-space: nowrap;
}

.review-session__footer-cue kbd,
.review-session__legend-item kbd {
  font-family: var(--font-family-mono, monospace);
  font-size: 10.5px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
}

.review-session__reveal-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  height: 40px;
  padding: 0 22px;
  border-radius: 9px;
  border: none;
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

.review-session__reveal-btn:hover:not(:disabled) {
  background: var(--olive-solid-hover);
}

.review-session__reveal-btn:disabled {
  opacity: 0.48;
  cursor: not-allowed;
}

.review-session__ratings {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.review-session__rate-btn {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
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
  gap: 6px;
}

.review-session__rate-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-session__rate-label {
  font-size: 13.5px;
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
  padding-left: 13px;
  font-size: 11.5px;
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

/* Right: Calm context rail */
.review-session__aside {
  display: flex;
  flex-direction: column;
  gap: 16px;
  min-width: 0;
  min-height: 0;
}

.review-session__panel {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  padding: 18px 20px;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.review-session__panel--queue {
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.review-session__panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
  flex-shrink: 0;
}

.review-session__panel-title {
  margin: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.review-session__panel-meta {
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.review-session__progress-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.review-session__progress-pct {
  display: inline-flex;
  align-items: baseline;
  gap: 2px;
  font-variant-numeric: tabular-nums;
}

.review-session__progress-pct strong {
  font-size: 36px;
  font-weight: 300;
  line-height: 1;
  letter-spacing: -0.03em;
  color: var(--ink-primary);
}

.review-session__progress-pct small {
  font-size: 14px;
  font-weight: 400;
  color: var(--ink-muted);
}

.review-session__bar-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: var(--surface-subtle);
  overflow: hidden;
}

.review-session__bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--olive-accent);
  transition: width 0.3s cubic-bezier(0.22, 1, 0.36, 1);
}

.review-session__tally {
  margin-top: 16px;
  padding-top: 14px;
  border-top: 1px solid var(--hairline-divider);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 14px;
}

.review-session__tally-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.review-session__tally-item strong {
  margin-left: auto;
  font-weight: 600;
  color: var(--ink-primary);
}

.review-session__dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  flex-shrink: 0;
}

.review-session__dot--again { background: var(--tone-again); }
.review-session__dot--hard { background: var(--tone-hard); }
.review-session__dot--good { background: var(--tone-good); }
.review-session__dot--easy { background: var(--tone-easy); }

.review-session__queue-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  overflow-y: auto;
  min-height: 0;
}

.review-session__queue-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-top: 1px solid var(--hairline-divider);
  font-size: 13px;
  color: var(--ink-secondary);
}

.review-session__queue-row:first-child {
  border-top: none;
  padding-top: 2px;
}

.review-session__queue-index {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.review-session__queue-title {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--ink-primary);
}

.review-session__retry-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--due-accent);
  flex-shrink: 0;
}

.review-session__queue-empty {
  margin: 0;
  padding: 12px 0 4px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.review-session__shortcut-legend {
  flex-shrink: 0;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 12px;
  padding: 2px 4px 0;
  font-size: 11.5px;
  color: var(--ink-muted);
}

.review-session__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  white-space: nowrap;
}

/* Responsive adaptation via container queries */
@media (max-height: 740px) {
  .review-session__shell {
    max-height: none;
    padding: 14px 20px 20px;
  }
}

@container (max-width: 860px) {
  .review-session__shell {
    height: auto;
    max-height: none;
  }

  .review-session__grid {
    grid-template-columns: 1fr;
  }

  .review-session__card {
    min-height: 360px;
  }

  .review-session__aside {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 14px;
  }

  .review-session__shortcut-legend {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 14px;
  }
}

@container (max-width: 600px) {
  .review-session__shell {
    padding: 14px 16px 24px;
  }

  .review-session__eyebrow {
    padding: 16px 20px 0;
  }

  .review-session__recall-stage {
    padding: 20px 20px 26px;
  }

  .review-session__card-head {
    padding: 16px 20px 14px;
  }

  .review-session__body {
    padding: 18px 20px;
  }

  .review-session__card-footer--front {
    padding: 12px 20px;
    flex-direction: column;
    align-items: stretch;
  }

  .review-session__footer-cue {
    justify-content: center;
  }

  .review-session__card-footer--ratings {
    padding: 12px 16px 14px;
  }

  .review-session__ratings {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .review-session__aside {
    grid-template-columns: 1fr;
  }
}
</style>
