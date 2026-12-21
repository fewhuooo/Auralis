<template>
  <section class="zen-continue-section">
    <h2 class="zen-section-label">{{ t({ 'zh-CN': '继续学习', en: 'Continue studying', ja: '学習を続ける' }) }}</h2>

    <div v-if="isInitialLoading && !hasSubjects" class="continue-loading-line" role="status">
      {{ t({ 'zh-CN': '正在加载学习动态…', en: 'Loading recent study activity…', ja: '学習履歴を読み込み中…' }) }}
    </div>
    <div v-else-if="!hasSubjects" class="onboarding-guide">
      <p class="onboarding-lead">{{ t({ 'zh-CN': '三步开启你的今日学习空间：', en: 'Get started in three simple steps:', ja: '3ステップで学習スペースを始めましょう：' }) }}</p>
      <div class="onboarding-steps">
        <button type="button" class="onboarding-step" @click="emit('navigate', '/subjects')">
          <span class="step-index">01</span>
          <div class="step-copy">
            <strong>{{ t({ 'zh-CN': '创建第一门学科', en: 'Create your first subject', ja: '最初の科目を作成' }) }}</strong>
            <span>{{ t({ 'zh-CN': '按课程或备考目标整理资料与知识块', en: 'Organize materials and notes by course', ja: 'コース別に資料と知識を整理' }) }}</span>
          </div>
        </button>
        <button type="button" class="onboarding-step" @click="emit('navigate', '/subjects')">
          <span class="step-index">02</span>
          <div class="step-copy">
            <strong>{{ t({ 'zh-CN': '导入学习资料', en: 'Import study materials', ja: '学習資料を取り込む' }) }}</strong>
            <span>{{ t({ 'zh-CN': '拖入 PDF、PPT 或 Word 开启 AI 伴读', en: 'Drop PDF, PPT, or Word files to study with AI', ja: 'PDF・PPT・Word で AI 伴読を開始' }) }}</span>
          </div>
        </button>
        <button type="button" class="onboarding-step" @click="emit('openCreateTask', $event)">
          <span class="step-index">03</span>
          <div class="step-copy">
            <strong>{{ t({ 'zh-CN': '记录第一项任务', en: 'Add your first study task', ja: '最初のタスクを記録' }) }}</strong>
            <span>{{ t({ 'zh-CN': '加入下方今日待办，随时拖入时间线或开启专注', en: 'Keep your next focus block visible right here', ja: '下のリストから予定や集中タイマーへ連携' }) }}</span>
          </div>
        </button>
      </div>
    </div>
    <div v-else-if="continueItems.length > 0" class="continue-grid">
      <button
        v-for="item in continueItems"
        :key="item.key"
        type="button"
        class="continue-card"
        :aria-describedby="activeTooltipKey === `continue:${item.key}` ? 'dashboard-zen-tooltip' : undefined"
        @click="emit('openItem', item)"
        @mouseenter="splitContinueItemTitle(item.title, item.kind).baseTitle.length > 24 && emit('showTooltip', $event, `continue:${item.key}`, splitContinueItemTitle(item.title, item.kind).baseTitle)"
        @mouseleave="emit('hideTooltip')"
        @focus="splitContinueItemTitle(item.title, item.kind).baseTitle.length > 24 && emit('showTooltip', $event, `continue:${item.key}`, splitContinueItemTitle(item.title, item.kind).baseTitle)"
        @blur="emit('hideTooltip')"
      >
        <div class="continue-card-top">
          <span class="continue-card-category">
            {{ item.kind === 'file' ? item.subjectName : splitContinueItemTitle(item.title, item.kind).badgeText }}
          </span>
          <span v-if="item.timestampMs > 0" class="continue-card-time">{{ formatRelativeMs(item.timestampMs) }}</span>
        </div>
        <div class="continue-card-title">{{ splitContinueItemTitle(item.title, item.kind).baseTitle }}</div>
        <div class="continue-card-footer">
          <span class="continue-card-sub">
            <template v-if="item.kind === 'file'">
              {{ splitContinueItemTitle(item.title, item.kind).badgeText }}
            </template>
            <template v-else>
              {{ t({ 'zh-CN': '{files} 份资料 · {blocks} 知识块', en: '{files} files · {blocks} blocks', ja: '資料 {files}件 · 知識 {blocks}件' }, { files: item.fileCount ?? 0, blocks: item.blockCount ?? 0 }) }}
            </template>
          </span>
          <div v-if="item.kind === 'subject'" class="continue-card-bar" aria-hidden="true"></div>
        </div>
      </button>
    </div>
    <div v-else class="continue-empty-line">
      <span>{{ t({ 'zh-CN': '打开任意学科资料后，这里会自动展示你的最近学习现场', en: 'Open any subject or file to resume quickly from here', ja: '科目や資料を開くと、ここに再開カードが表示されます' }) }}</span>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { ZenTooltipPlacement } from '@/composables/useZenTooltip'
import { t } from '@/i18n'
import type { ContinueLearningCard } from '@/services/recentLearningTracker'
import { formatRelativeMs, splitContinueItemTitle } from '../dashboardFormatters'

defineProps<{
  isInitialLoading: boolean
  hasSubjects: boolean
  continueItems: ContinueLearningCard[]
  activeTooltipKey: string | null
}>()

const emit = defineEmits<{
  navigate: [path: string]
  openCreateTask: [event: MouseEvent]
  openItem: [item: ContinueLearningCard]
  showTooltip: [event: Event, key: string, text: string, placement?: ZenTooltipPlacement]
  hideTooltip: []
}>()
</script>

<style scoped>
.zen-continue-section {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex-shrink: 0;
}

.zen-section-label {
  margin: 0 0 14px;
  font-size: calc(14.5px + var(--ui-font-size-adjustment));
  font-weight: 500;
  color: var(--ink-muted);
  letter-spacing: 0.04em;
}

.continue-loading-line,
.continue-empty-line {
  font-size: var(--font-size-caption, 12px);
  color: var(--ink-muted);
  padding: 6px 2px;
}

.continue-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  gap: 18px;
}

.continue-card {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 10px;
  min-height: 132px;
  padding: 18px 22px;
  border-radius: 14px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  text-align: left;
  cursor: pointer;
  min-width: 0;
  font-family: inherit;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.continue-card:hover {
  border-color: rgba(107, 123, 92, 0.36);
  box-shadow: var(--card-shadow-hover);
  transform: translateY(-1px);
}

.continue-card:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

.continue-card-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.continue-card-category {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-card-time {
  flex-shrink: 0;
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  white-space: nowrap;
}

.continue-card-title {
  font-size: calc(15.5px + var(--ui-font-size-adjustment));
  font-weight: 600;
  line-height: 1.45;
  color: var(--ink-primary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.continue-card-footer {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.continue-card-sub {
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  letter-spacing: 0.02em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.continue-card-bar {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: var(--hairline-divider);
}

/* Onboarding Steps */
.onboarding-guide {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.onboarding-lead {
  margin: 0;
  font-size: var(--font-size-body-sm, 13px);
  color: var(--ink-secondary);
  font-weight: 500;
}

.onboarding-steps {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 14px;
}

.onboarding-step {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  padding: 16px 18px;
  border-radius: 14px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 2px 10px rgba(44, 46, 43, 0.025);
  cursor: pointer;
  text-align: left;
  min-width: 0;
  font-family: inherit;
  transition: border-color 0.16s ease, box-shadow 0.16s ease, transform 0.16s ease;
}

.onboarding-step:hover {
  border-color: rgba(107, 123, 92, 0.36);
  box-shadow: var(--card-shadow-hover);
  transform: translateY(-1px);
}

.step-index {
  font-size: 12px;
  font-weight: 600;
  color: var(--olive-accent);
  font-variant-numeric: tabular-nums;
}

.step-copy {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.step-copy strong {
  font-size: var(--font-size-body-sm, 13px);
  font-weight: 600;
  color: var(--ink-primary);
  line-height: 1.35;
}

.step-copy span {
  font-size: var(--font-size-caption, 12px);
  color: var(--ink-muted);
  line-height: 1.4;
}

@media (max-width: 900px) {
  .onboarding-steps {
    grid-template-columns: 1fr;
  }
}
</style>
