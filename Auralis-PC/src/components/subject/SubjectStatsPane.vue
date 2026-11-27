<template>
  <section
    class="subject-stats"
    :class="{ 'is-embedded': props.embedded }"
    :data-again-count="stats?.ratingCounts.againCount"
  >
    <div class="subject-stats__container">
      <!-- 独立顶栏（在工作区独立视图展示，在学科大厅嵌入态隐藏） -->
      <header v-if="!props.embedded" class="subject-stats__header" :data-range="days">
        <div class="subject-stats__title-wrap">
          <div class="subject-stats__title-row">
            <h2>学科统计</h2>
            <span class="subject-stats__range-badge">近 {{ days }} 天</span>
          </div>
          <p class="subject-stats__subtitle">追踪学科学习进展、记忆保持与持续学习轨迹</p>
        </div>
      </header>

      <!-- 状态与异常提示 -->
      <div v-if="isSubjectStatsLoading && !stats" class="subject-stats__notice" role="status">
        <div class="subject-stats__spinner"></div>
        <span>正在加载学科统计…</span>
      </div>
      <div v-else-if="subjectStatsError && !stats" class="subject-stats__notice subject-stats__notice--error" role="alert">
        <span>{{ subjectStatsError }}</span>
        <button type="button" @click="reload">重试</button>
      </div>
      <template v-else-if="stats">
        <div v-if="reviewSyncError" class="subject-stats__notice" role="status">{{ reviewSyncError }}</div>
        <div v-if="stats?.historyCoverage === 'INCOMPLETE'" class="subject-stats__notice subject-stats__notice--hidden" role="status">
          当前设备历史复习记录未完全同步，趋势图仅统计当前已有记录。
        </div>
        <div v-if="(stats?.pendingReviewCommandCount ?? 0) > 0" class="subject-stats__notice subject-stats__notice--hidden" role="status">
          {{ stats?.pendingReviewCommandCount ?? 0 }} 条复习记录已保存在本地，等待联网同步。
        </div>
        <div v-if="subjectStatsError" class="subject-stats__notice subject-stats__notice--error" role="alert">
          <span>统计刷新失败，当前显示上次成功的数据：{{ subjectStatsError }}</span>
          <button type="button" @click="reload">重试</button>
        </div>

        <!-- 第一级：核心看板 (Hero) —— 掌握度与当下行动 -->
        <section class="subject-stats__section subject-stats__section--hero" aria-label="掌握度与当前行动">
          <div class="subject-stats__hero-card">
            <!-- 左侧：掌握度总览 -->
            <div class="subject-stats__hero-mastery">
              <div v-if="!props.embedded" class="subject-stats__subject-header">
                <div class="subject-stats__subject-icon-box">
                  <IconBook :size="18" :stroke-width="1.8" />
                </div>
                <div class="subject-stats__subject-info">
                  <strong
                    class="subject-stats__subject-name"
                    @mouseenter="showZenTooltip($event, 'subject-name', currentSubjectName)"
                    @mouseleave="hideZenTooltip"
                  >
                    {{ currentSubjectName }}
                  </strong>
                  <span class="subject-stats__subject-meta">知识库 {{ stats.overview.activeKnowledgeBlockCount }} 个知识块 · 资料 {{ sourceTotal }} 份</span>
                </div>
              </div>

              <div class="subject-stats__mastery-display">
                <div class="subject-stats__mastery-num-group">
                  <span class="subject-stats__mastery-val">{{ masteredPercent }}<small>%</small></span>
                  <div class="subject-stats__mastery-text-group">
                    <span class="subject-stats__mastery-title">学科掌握度</span>
                    <span class="subject-stats__mastery-fraction">
                      已掌握 <strong>{{ stats.overview.masteredCount }}</strong> / {{ stats.overview.activeKnowledgeBlockCount }} 知识块
                    </span>
                  </div>
                </div>
              </div>

              <div v-if="masteryProportions.total > 0" class="subject-stats__mastery-bar-wrap">
                <div
                  class="subject-stats__bar-track"
                  tabindex="0"
                  @mouseenter="showZenTooltip($event, 'mastery-bar', masteryBarTooltipText)"
                  @mouseleave="hideZenTooltip"
                  @focus="showZenTooltip($event, 'mastery-bar', masteryBarTooltipText)"
                  @blur="hideZenTooltip"
                >
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--new" :style="{ width: `${masteryProportions.pendingPct}%` }"></div>
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--due" :style="{ width: `${masteryProportions.reviewingPct}%` }"></div>
                  <div class="subject-stats__bar-seg subject-stats__bar-seg--mastered" :style="{ width: `${masteryProportions.masteredPct}%` }"></div>
                </div>
                <div class="subject-stats__bar-legend">
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--new"></i>
                    待学习 {{ stats.overview.pendingLearningCount }} ({{ masteryProportions.pendingPct }}%)
                  </span>
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--due"></i>
                    待复习 {{ stats.overview.reviewingCount }} ({{ masteryProportions.reviewingPct }}%)
                  </span>
                  <span class="subject-stats__legend-item">
                    <i class="subject-stats__legend-dot subject-stats__legend-dot--mastered"></i>
                    已掌握 {{ stats.overview.masteredCount }} ({{ masteryProportions.masteredPct }}%)
                  </span>
                </div>
              </div>
              <div v-else class="subject-stats__mastery-empty-hint">
                暂无可评估掌握度的知识块
              </div>
            </div>

            <!-- 右侧：三态扁平发丝线行动行 -->
            <div class="subject-stats__hero-actions">
              <div class="subject-stats__actions-label">当前行动</div>

              <div class="subject-stats__action-list">
                <!-- 待复习 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--review"
                  :class="{ 'subject-stats__action-card--urgent': stats.overview.dueReviewCount > 0 }"
                  @click="openReviews('reviewing')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--review">
                      <IconClock :size="16" :stroke-width="1.8" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <div class="subject-stats__action-title-row">
                        <span class="subject-stats__action-title">待复习</span>
                        <span v-if="stats.overview.dueReviewCount > 0" class="subject-stats__action-tag subject-stats__action-tag--urgent">
                          今日到期 {{ stats.overview.dueReviewCount }}
                        </span>
                        <span v-else class="subject-stats__action-tag">暂无今日到期</span>
                      </div>
                      <span class="subject-stats__action-desc">巩固并保持记忆提取节奏</span>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.reviewingCount }}</span>
                    <span class="subject-stats__action-cta">
                      <span>进入复习</span>
                      <IconArrowRight :size="12" :stroke-width="2" />
                    </span>
                  </div>
                </button>

                <!-- 待学习 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--learn"
                  @click="openReviews('pending-learning')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--learn">
                      <IconBrain :size="16" :stroke-width="1.8" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <span class="subject-stats__action-title">待学习</span>
                      <span class="subject-stats__action-desc">初次理解与吸收新概念</span>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.pendingLearningCount }}</span>
                    <span class="subject-stats__action-cta">
                      <span>进入学习</span>
                      <IconArrowRight :size="12" :stroke-width="2" />
                    </span>
                  </div>
                </button>

                <!-- 已掌握 -->
                <button
                  type="button"
                  class="subject-stats__action-card subject-stats__action-card--mastered"
                  @click="openReviews('mastered')"
                >
                  <div class="subject-stats__action-left">
                    <div class="subject-stats__action-icon subject-stats__action-icon--mastered">
                      <IconCircleCheck :size="16" :stroke-width="1.8" />
                    </div>
                    <div class="subject-stats__action-meta">
                      <span class="subject-stats__action-title">已掌握</span>
                      <span class="subject-stats__action-desc">随时可发起抽查自测</span>
                    </div>
                  </div>
                  <div class="subject-stats__action-right">
                    <span class="subject-stats__action-count">{{ stats.overview.masteredCount }}</span>
                    <span class="subject-stats__action-cta">
                      <span>抽查自测</span>
                      <IconArrowRight :size="12" :stroke-width="2" />
                    </span>
                  </div>
                </button>
              </div>
            </div>
          </div>
        </section>

        <!-- 第二级：学习活力与走势 (支持近 7 天 / 近 30 天切换) -->
        <section class="subject-stats__section" aria-labelledby="subject-stats-trend">
          <div class="subject-stats__section-header">
            <div class="subject-stats__section-title-wrap">
              <h3 id="subject-stats-trend">学习活力与走势</h3>
              <p class="subject-stats__section-caption">近 {{ displayedDaysCount }} 天每日有效复习次数与学习完成频次</p>
            </div>
            <div class="subject-stats__range-toggle" role="group" aria-label="统计时间范围">
              <button
                type="button"
                class="subject-stats__range-btn"
                :class="{ 'is-active': days === 7 }"
                :aria-pressed="days === 7"
                @click="days = 7"
              >
                近 7 天
              </button>
              <button
                type="button"
                class="subject-stats__range-btn"
                :class="{ 'is-active': days === 30 }"
                :aria-pressed="days === 30"
                @click="days = 30"
              >
                近 30 天
              </button>
            </div>
          </div>

          <div class="subject-stats__trend-card">
            <!-- 顶部三项核心活跃指标横向条 -->
            <div class="subject-stats__activity-ribbon">
              <div class="subject-stats__activity-cell subject-stats__activity-cell--today">
                <div class="subject-stats__activity-dot"></div>
                <div class="subject-stats__activity-text">
                  <span class="subject-stats__activity-label">今日复习</span>
                  <strong class="subject-stats__activity-val">{{ todayReviewEvents }} <small>次</small></strong>
                </div>
              </div>
              <div class="subject-stats__activity-sep"></div>
              <div class="subject-stats__activity-cell">
                <div class="subject-stats__activity-text">
                  <span class="subject-stats__activity-label">{{ displayedDaysCount }} 天累计复习</span>
                  <strong class="subject-stats__activity-val">{{ totals.events }} <small>次</small></strong>
                </div>
              </div>
              <div class="subject-stats__activity-sep"></div>
              <div class="subject-stats__activity-cell">
                <div class="subject-stats__activity-text">
                  <span class="subject-stats__activity-label">{{ displayedDaysCount }} 天完成学习</span>
                  <strong class="subject-stats__activity-val">{{ totals.learningCompletions }} <small>次</small></strong>
                </div>
              </div>
            </div>

            <!-- 每日活跃走势柱状图 -->
            <div
              class="subject-stats__chart"
              :class="{ 'is-30-days': displayedDaysCount === 30 }"
              :style="{ gridTemplateColumns: `repeat(${stats.daily.length}, minmax(0, 1fr))` }"
              role="img"
              :aria-label="`近 ${displayedDaysCount} 天每日学习趋势`"
            >
              <div
                v-for="(day, index) in stats.daily"
                :key="day.date"
                class="subject-stats__chart-col"
                :class="{ 'subject-stats__chart-col--today': isDateToday(day.date) }"
                tabindex="0"
                @mouseenter="showZenTooltip($event, `day-${day.date}`, formatDayTooltip(day))"
                @mouseleave="hideZenTooltip"
                @focus="showZenTooltip($event, `day-${day.date}`, formatDayTooltip(day))"
                @blur="hideZenTooltip"
              >
                <span v-if="displayedDaysCount <= 7" class="subject-stats__chart-val">{{ dayActivityCount(day) }}</span>
                <div class="subject-stats__chart-groove">
                  <span class="subject-stats__chart-bar" :style="{ height: `${barHeight(dayActivityCount(day))}%` }"></span>
                </div>
                <span class="subject-stats__chart-date-slot">
                  <span v-if="shouldShowDateLabel(index, stats.daily.length)" class="subject-stats__chart-date">
                    <span v-if="isDateToday(day.date)" class="subject-stats__today-tag">今</span>
                    <small>{{ shortDate(day.date) }}</small>
                  </span>
                </span>
              </div>
            </div>
          </div>
        </section>

        <!-- 第三级：学科底座与协同任务 -->
        <section class="subject-stats__section" aria-labelledby="subject-stats-support">
          <div class="subject-stats__section-header">
            <div class="subject-stats__section-title-wrap">
              <h3 id="subject-stats-support">学科底座与协同</h3>
              <p class="subject-stats__section-caption">知识资产沉淀与关联任务执行概况</p>
            </div>
          </div>

          <div class="subject-stats__support-grid">
            <!-- 左侧：学科资源沉淀 -->
            <div class="subject-stats__support-card">
              <div class="subject-stats__support-card-head">
                <div class="subject-stats__support-head-left">
                  <span class="subject-stats__support-title">资源与沉淀</span>
                  <span class="subject-stats__support-sub">学科内容资产构成</span>
                </div>
                <span class="subject-stats__support-badge">共 {{ sourceTotal }} 份资料</span>
              </div>

              <div class="subject-stats__resource-list">
                <div class="subject-stats__resource-item">
                  <span class="subject-stats__resource-label">知识块</span>
                  <strong class="subject-stats__resource-val">{{ stats.overview.activeKnowledgeBlockCount }} <small>个</small></strong>
                </div>
                <div class="subject-stats__resource-item">
                  <span class="subject-stats__resource-label">学习文件</span>
                  <strong class="subject-stats__resource-val">{{ stats.overview.fileSourceCount }} <small>份</small></strong>
                </div>
                <div class="subject-stats__resource-item">
                  <span class="subject-stats__resource-label">资料总数</span>
                  <strong class="subject-stats__resource-val">{{ sourceTotal }} <small>份</small></strong>
                </div>
              </div>
            </div>

            <!-- 右侧：任务协同状态 -->
            <div class="subject-stats__support-card">
              <div class="subject-stats__support-card-head">
                <div class="subject-stats__support-head-left">
                  <span class="subject-stats__support-title">任务协同</span>
                  <span class="subject-stats__support-sub">共 {{ totalTasks }} 项关联任务</span>
                </div>
                <span class="subject-stats__support-badge">完成率 {{ taskCompletionRate }}%</span>
              </div>

              <div class="subject-stats__task-grid">
                <div class="subject-stats__task-chip subject-stats__task-chip--todo">
                  <span class="subject-stats__task-label">待办</span>
                  <strong class="subject-stats__task-num">{{ stats.overview.todoTaskCount }}</strong>
                </div>
                <div class="subject-stats__task-chip subject-stats__task-chip--progress">
                  <span class="subject-stats__task-label">进行中</span>
                  <strong class="subject-stats__task-num">{{ stats.overview.inProgressTaskCount }}</strong>
                </div>
                <div class="subject-stats__task-chip subject-stats__task-chip--done">
                  <span class="subject-stats__task-label">已完成</span>
                  <strong class="subject-stats__task-num">{{ stats.overview.doneTaskCount }}</strong>
                </div>
                <div class="subject-stats__task-chip subject-stats__task-chip--cancel">
                  <span class="subject-stats__task-label">已取消</span>
                  <strong class="subject-stats__task-num">{{ stats.overview.cancelledTaskCount }}</strong>
                </div>
              </div>
            </div>
          </div>
        </section>
      </template>
    </div>

    <div
      v-if="zenTooltip"
      role="tooltip"
      class="zen-light-tooltip"
      :class="`is-${zenTooltip.placement}`"
      :style="zenTooltipStyle"
    >
      {{ zenTooltip.text }}
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import {
  IconBook,
  IconBrain,
  IconClock,
  IconCircleCheck,
  IconArrowRight,
} from '@tabler/icons-vue'
import { useStatsStore, type SubjectStatsModel } from '@/store/useStatsStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useSyncStore } from '@/store/useSyncStore'

const props = withDefaults(defineProps<{
  subjectId: string
  embedded?: boolean
}>(), {
  embedded: false,
})

const router = useRouter()
const statsStore = useStatsStore()
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const syncStore = useSyncStore()

const { subjectStats, subjectStatsError, isSubjectStatsLoading } = storeToRefs(statsStore)
const { isSyncing, reviewSyncError } = storeToRefs(syncStore)

const days = ref<7 | 30>(7)
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'

const currentSubject = computed(() => subjectStore.subjects.find((s) => s.id === props.subjectId))
const currentSubjectName = computed(() => currentSubject.value?.name || '当前学科')

const lastValidStats = ref<SubjectStatsModel | null>(null)

const freshStats = computed(() => subjectStats.value?.subjectId === props.subjectId
  && subjectStats.value.timeZone === timeZone
  && subjectStats.value.daily.length === days.value
  ? subjectStats.value
  : null)

watch(
  freshStats,
  (next) => {
    if (next) {
      lastValidStats.value = next
    }
  },
  { immediate: true, flush: 'sync' },
)

const stats = computed(() => {
  if (freshStats.value) return freshStats.value
  if (lastValidStats.value?.subjectId === props.subjectId && lastValidStats.value?.timeZone === timeZone) {
    return lastValidStats.value
  }
  return null
})

const displayedDaysCount = computed(() => stats.value?.daily.length ?? days.value)

const sourceTotal = computed(() => {
  if (!stats.value) return 0
  const { fileSourceCount, textSourceCount, urlSourceCount } = stats.value.overview
  return fileSourceCount + textSourceCount + urlSourceCount
})

const masteredPercent = computed(() => {
  if (!stats.value || stats.value.overview.activeKnowledgeBlockCount === 0) return 0
  return Math.round((stats.value.overview.masteredCount / stats.value.overview.activeKnowledgeBlockCount) * 100)
})

const masteryProportions = computed(() => {
  if (!stats.value) return { pendingPct: 0, reviewingPct: 0, masteredPct: 0, total: 0 }
  const { pendingLearningCount, reviewingCount, activeKnowledgeBlockCount } = stats.value.overview
  const total = activeKnowledgeBlockCount
  if (total === 0) return { pendingPct: 0, reviewingPct: 0, masteredPct: 0, total: 0 }
  const pendingPct = Math.round((pendingLearningCount / total) * 100)
  const reviewingPct = Math.round(((pendingLearningCount + reviewingCount) / total) * 100) - pendingPct
  return {
    pendingPct,
    reviewingPct,
    masteredPct: Math.max(0, 100 - pendingPct - reviewingPct),
    total,
  }
})

const masteryBarTooltipText = computed(() =>
  `待学习 ${masteryProportions.value.pendingPct}% · 待复习 ${masteryProportions.value.reviewingPct}% · 已掌握 ${masteryProportions.value.masteredPct}%`,
)

const totals = computed(() => (stats.value?.daily ?? []).reduce((result, day) => ({
  events: result.events + day.nonSkipReviewEventCount,
  activity: result.activity + day.nonSkipReviewEventCount + day.learningCompletionCount,
  blocks: result.blocks + day.distinctReviewedKnowledgeBlockCount,
  first: result.first + day.firstLearningKnowledgeBlockCount,
  subsequent: result.subsequent + day.subsequentReviewKnowledgeBlockCount,
  created: result.created + day.createdKnowledgeBlockCount,
  completedTasks: result.completedTasks + day.completedTaskCount,
  learningCompletions: result.learningCompletions + day.learningCompletionCount,
  studiedBlocks: result.studiedBlocks + day.distinctStudiedKnowledgeBlockCount,
}), { events: 0, activity: 0, blocks: 0, first: 0, subsequent: 0, created: 0, completedTasks: 0, learningCompletions: 0, studiedBlocks: 0 }))

const todayReviewEvents = computed(() => {
  if (!stats.value || stats.value.daily.length === 0) return 0
  return stats.value.daily[stats.value.daily.length - 1]?.nonSkipReviewEventCount ?? 0
})

const totalTasks = computed(() => {
  if (!stats.value) return 0
  const { todoTaskCount, inProgressTaskCount, doneTaskCount, cancelledTaskCount } = stats.value.overview
  return todoTaskCount + inProgressTaskCount + doneTaskCount + cancelledTaskCount
})

const taskCompletionRate = computed(() => {
  if (!totalTasks.value) return 0
  return Math.round((stats.value!.overview.doneTaskCount / totalTasks.value) * 100)
})

function dayActivityCount(day: NonNullable<typeof stats.value>['daily'][number]): number {
  return day.nonSkipReviewEventCount + day.learningCompletionCount
}

const barMaximum = computed(() => Math.max(1, ...(stats.value?.daily ?? []).map(dayActivityCount)))

function barHeight(value: number): number {
  return value === 0 ? 4 : Math.max(12, Math.round((value / barMaximum.value) * 100))
}

function shortDate(value: string): string {
  return value.slice(5)
}

function shouldShowDateLabel(index: number, total: number): boolean {
  if (total <= 7) return true
  if (index === 0 || index === total - 1) return true
  return index % 6 === 0 && total - 1 - index >= 3
}

function formatDayTooltip(day: NonNullable<typeof stats.value>['daily'][number]): string {
  return `${day.date} · 复习 ${day.nonSkipReviewEventCount} 次 · 完成学习 ${day.learningCompletionCount} 次`
}

function isDateToday(dateStr: string): boolean {
  if (!stats.value || stats.value.daily.length === 0) return false
  return dateStr === stats.value.daily[stats.value.daily.length - 1]?.date
}

interface ZenTooltipState {
  key: string
  text: string
  left: number
  top: number
  placement: 'top' | 'bottom'
}

const zenTooltip = ref<ZenTooltipState | null>(null)

function hideZenTooltip(): void {
  zenTooltip.value = null
}

function showZenTooltip(
  event: Event,
  key: string,
  text: string,
  preferredPlacement: 'top' | 'bottom' = 'top',
): void {
  const el = event.currentTarget as HTMLElement | null
  if (!el || typeof el.getBoundingClientRect !== 'function' || typeof window === 'undefined') return
  const rect = el.getBoundingClientRect()
  const maxWidth = 260
  const halfWidth = maxWidth / 2
  const viewportWidth = window.innerWidth || 1280
  const clampedCenter = Math.min(
    Math.max(rect.left + rect.width / 2, halfWidth + 12),
    Math.max(halfWidth + 12, viewportWidth - halfWidth - 12),
  )
  const placement: 'top' | 'bottom' = preferredPlacement === 'top' && rect.top < 72 ? 'bottom' : preferredPlacement
  zenTooltip.value = {
    key,
    text,
    left: clampedCenter,
    top: placement === 'bottom' ? rect.bottom + 8 : rect.top - 8,
    placement,
  }
}

const zenTooltipStyle = computed(() => {
  if (!zenTooltip.value) return undefined
  return {
    left: `${zenTooltip.value.left}px`,
    top: `${zenTooltip.value.top}px`,
  }
})

async function reload(): Promise<void> {
  await statsStore.loadSubjectStats(props.subjectId, { days: days.value, timeZone })
}

function onLocalReviewUpdated(event: Event): void {
  const detail = (event as CustomEvent<Record<string, unknown>>).detail
  if (detail?.subjectId !== props.subjectId
    || detail.userId !== authStore.user?.id
    || detail.deviceId !== authStore.serverDeviceId
    || detail.sessionId !== authStore.sessionId) return
  statsStore.invalidateSubjectStats(props.subjectId)
  void reload().catch(() => undefined)
}

function accountKey(): string {
  return JSON.stringify([authStore.user?.id ?? null, authStore.serverDeviceId ?? null, authStore.sessionId ?? null])
}

function openReviews(state: 'pending-learning' | 'reviewing' | 'mastered'): void {
  const target = {
    path: `/subject/${encodeURIComponent(props.subjectId)}`,
    query: { view: 'review', reviewState: state },
  }
  if (props.embedded) {
    void router.push(target)
    return
  }
  void router.replace(target)
}

watch([
  () => props.subjectId,
  accountKey,
], () => {
  lastValidStats.value = null
}, { flush: 'sync' })

watch([
  () => props.subjectId,
  days,
  () => authStore.user?.id,
  () => authStore.serverDeviceId,
  () => authStore.sessionId,
], () => { void reload().catch(() => undefined) }, { immediate: true })

watch([isSyncing, accountKey], ([syncing, identity], [previousSyncing, previousIdentity]) => {
  if (previousSyncing && !syncing && identity === previousIdentity) void reload().catch(() => undefined)
})

onMounted(() => window.addEventListener('auralis-review-local-updated', onLocalReviewUpdated))
onUnmounted(() => {
  hideZenTooltip()
  window.removeEventListener('auralis-review-local-updated', onLocalReviewUpdated)
})
</script>

<style scoped>
.subject-stats {
  height: 100%;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 28px 36px 48px;
  color: var(--ink-primary);
  background: var(--canvas-bg);
  box-sizing: border-box;

  --canvas-bg: #F7F6F3;
  --color-primary-accent: #6B7B5C;
  --color-primary-accent-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --review-bar-new-bg: #E5E3DB;
  --mastery-new-fill: #CFCBC0;
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --due-accent: #A97B48;
  --due-tint: rgba(196, 154, 108, 0.14);
}

html.dark .subject-stats {
  --canvas-bg: #181816;
  --color-primary-accent: #8B9A6E;
  --color-primary-accent-hover: #9CAB80;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --review-bar-new-bg: rgba(255, 255, 255, 0.14);
  --mastery-new-fill: rgba(255, 255, 255, 0.24);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --due-accent: #D7AE7E;
  --due-tint: rgba(215, 174, 126, 0.16);
}

.subject-stats.is-embedded {
  height: auto;
  overflow: visible;
  padding: 0;
  background: transparent;
}

.subject-stats__container {
  max-width: 1120px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 24px;
}

.subject-stats.is-embedded .subject-stats__container {
  max-width: none;
  gap: 22px;
}

/* Custom Light Tooltip */
.zen-light-tooltip {
  position: fixed;
  max-width: 260px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--surface-card);
  color: var(--ink-primary);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: normal;
  word-break: break-word;
  text-align: left;
  pointer-events: none;
  z-index: 70;
}

html.dark .zen-light-tooltip {
  background: #2C2B28;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
}

.zen-light-tooltip.is-top {
  transform: translate(-50%, -100%);
}

.zen-light-tooltip.is-bottom {
  transform: translate(-50%, 0);
}

/* 顶部标题栏 (Standalone) */
.subject-stats__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding-bottom: 2px;
}

.subject-stats__title-wrap {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.subject-stats__title-row {
  display: flex;
  align-items: baseline;
  gap: 12px;
}

.subject-stats__title-row h2 {
  margin: 0;
  font-size: calc(24px + var(--ui-font-size-adjustment));
  font-weight: 600;
  letter-spacing: 0.015em;
  line-height: 1.25;
  color: var(--ink-primary);
}

.subject-stats__subtitle {
  margin: 0;
  font-size: 13px;
  font-weight: 400;
  line-height: 1.45;
  color: var(--ink-muted);
}

.subject-stats__range-badge {
  font-size: 12px;
  font-weight: 500;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  padding: 2px 9px;
  border-radius: 6px;
}

/* 状态与通知 */
.subject-stats__notice {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  font-size: 13px;
  color: var(--ink-secondary);
}

.subject-stats__notice--hidden {
  display: none !important;
}

.subject-stats__notice--error {
  border-color: rgba(209, 67, 67, 0.35);
  color: #B93838;
  background: var(--surface-card);
}

html.dark .subject-stats__notice--error {
  border-color: rgba(248, 113, 113, 0.32);
  color: #FCA5A5;
}

.subject-stats__notice--error button {
  margin-left: auto;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid currentColor;
  background: transparent;
  color: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
}

.subject-stats__spinner {
  width: 15px;
  height: 15px;
  border: 2px solid var(--card-border-subtle);
  border-top-color: var(--olive-accent);
  border-radius: 50%;
  animation: stats-spin 0.8s linear infinite;
}

@keyframes stats-spin {
  to { transform: rotate(360deg); }
}

/* 通用分段 */
.subject-stats__section {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.subject-stats__section-header {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 16px;
  padding: 0 2px;
}

.subject-stats__section-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.subject-stats__section-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__section-caption {
  margin: 0;
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
}

/* 无边框下划线时间范围切换 */
.subject-stats__range-toggle {
  display: inline-flex;
  align-items: center;
  gap: 12px;
  flex-shrink: 0;
}

.subject-stats__range-btn {
  background: none;
  border: none;
  border-bottom: 1.5px solid transparent;
  color: var(--ink-muted);
  font-size: 12.5px;
  font-weight: 500;
  padding: 3px 2px;
  cursor: pointer;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease;
  line-height: 1.3;
}

.subject-stats__range-btn:hover {
  color: var(--ink-primary);
}

.subject-stats__range-btn.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

/* 第一级：核心看板 Hero Card */
.subject-stats__hero-card {
  display: grid;
  grid-template-columns: 1.08fr 0.92fr;
  gap: 28px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 22px 24px;
  box-shadow: var(--card-shadow-minimal);
}

@media (max-width: 960px) {
  .subject-stats__hero-card {
    grid-template-columns: 1fr;
    gap: 22px;
    padding: 20px;
  }
}

.subject-stats__hero-mastery {
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  gap: 20px;
  padding-right: 24px;
  border-right: 1px solid var(--hairline-divider);
}

@media (max-width: 960px) {
  .subject-stats__hero-mastery {
    padding-right: 0;
    border-right: none;
    border-bottom: 1px solid var(--hairline-divider);
    padding-bottom: 20px;
  }
}

.subject-stats__subject-header {
  display: flex;
  align-items: center;
  gap: 12px;
}

.subject-stats__subject-icon-box {
  width: 38px;
  height: 38px;
  border-radius: 10px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  flex-shrink: 0;
}

.subject-stats__subject-info {
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow: hidden;
}

.subject-stats__subject-name {
  font-size: 16px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-stats__subject-meta {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
}

.subject-stats__mastery-display {
  display: flex;
  align-items: center;
  padding: 4px 0;
}

.subject-stats__mastery-num-group {
  display: flex;
  align-items: baseline;
  gap: 16px;
}

.subject-stats__mastery-val {
  font-size: 44px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.025em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
}

.subject-stats__mastery-val small {
  font-size: 18px;
  font-weight: 500;
  color: var(--ink-muted);
  margin-left: 2px;
}

.subject-stats__mastery-text-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.subject-stats__mastery-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__mastery-fraction {
  font-size: 12.5px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__mastery-fraction strong {
  font-size: 13px;
  font-weight: 600;
  color: var(--accent-text-emphasis);
}

.subject-stats__mastery-empty-hint {
  font-size: 12.5px;
  color: var(--ink-muted);
}

/* 三态细轨进度条 */
.subject-stats__mastery-bar-wrap {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.subject-stats__bar-track {
  display: flex;
  height: 6px;
  width: 100%;
  border-radius: 999px;
  overflow: hidden;
  background: var(--hairline-divider);
  outline: none;
}

.subject-stats__bar-seg {
  height: 100%;
  transition: width 0.35s cubic-bezier(0.16, 1, 0.3, 1);
}

.subject-stats__bar-seg--new { background: var(--mastery-new-fill); }
.subject-stats__bar-seg--due { background: #C49A6C; }
.subject-stats__bar-seg--mastered { background: var(--olive-accent); }

.subject-stats__bar-legend {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 16px;
  font-size: 12px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__legend-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.subject-stats__legend-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  border-radius: 999px;
}

.subject-stats__legend-dot--new { background: var(--mastery-new-fill); }
.subject-stats__legend-dot--due { background: #C49A6C; }
.subject-stats__legend-dot--mastered { background: var(--olive-accent); }

/* 右侧：三态扁平发丝线行动行 */
.subject-stats__hero-actions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  justify-content: center;
  min-width: 0;
}

.subject-stats__actions-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  padding: 0 6px;
}

.subject-stats__action-list {
  display: flex;
  flex-direction: column;
}

.subject-stats__action-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 14px;
  width: 100%;
  padding: 12px 8px;
  border: none;
  border-bottom: 1px solid var(--hairline-divider);
  border-radius: 8px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  text-align: left;
  font-family: inherit;
  transition: background-color 0.15s ease;
}

.subject-stats__action-card:last-child {
  border-bottom: none;
}

.subject-stats__action-card:hover {
  background: rgba(0, 0, 0, 0.025);
}

html.dark .subject-stats__action-card:hover {
  background: rgba(255, 255, 255, 0.035);
}

.subject-stats__action-left {
  display: flex;
  align-items: center;
  gap: 11px;
  min-width: 0;
}

.subject-stats__action-icon {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  background: var(--surface-subtle);
  color: var(--ink-secondary);
}

.subject-stats__action-icon--review {
  background: var(--due-tint);
  color: var(--due-accent);
}

.subject-stats__action-icon--mastered {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.subject-stats__action-meta {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.subject-stats__action-title-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.subject-stats__action-title {
  font-size: 13.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__action-tag {
  font-size: 11px;
  font-weight: 500;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-stats__action-tag--urgent {
  background: var(--due-tint);
  color: var(--due-accent);
  font-weight: 600;
}

.subject-stats__action-desc {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
}

.subject-stats__action-right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 3px;
  flex-shrink: 0;
}

.subject-stats__action-count {
  font-size: 20px;
  font-weight: 600;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__action-cta {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  transition: color 0.15s ease;
}

.subject-stats__action-card:hover .subject-stats__action-cta {
  color: var(--accent-text-emphasis);
}

.subject-stats__action-card--urgent:hover .subject-stats__action-cta {
  color: var(--due-accent);
}

/* 第二级：学习活力与走势 */
.subject-stats__trend-card {
  display: flex;
  flex-direction: column;
  gap: 20px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 20px 24px 22px;
  box-shadow: var(--card-shadow-minimal);
}

.subject-stats__activity-ribbon {
  display: flex;
  align-items: center;
  gap: 32px;
  padding-bottom: 18px;
  border-bottom: 1px solid var(--hairline-divider);
}

@media (max-width: 680px) {
  .subject-stats__activity-ribbon {
    flex-direction: column;
    align-items: flex-start;
    gap: 14px;
  }
}

.subject-stats__activity-cell {
  display: flex;
  align-items: center;
  gap: 10px;
}

.subject-stats__activity-cell--today .subject-stats__activity-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--olive-accent);
}

.subject-stats__activity-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.subject-stats__activity-label {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.3;
  color: var(--ink-muted);
}

.subject-stats__activity-val {
  font-size: 24px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__activity-val small {
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  margin-left: 2px;
}

.subject-stats__activity-sep {
  width: 1px;
  height: 30px;
  background: var(--hairline-divider);
}

@media (max-width: 680px) {
  .subject-stats__activity-sep {
    display: none;
  }
}

/* 每日活跃走势柱状图 */
.subject-stats__chart {
  display: grid;
  gap: 12px;
  height: 138px;
  align-items: stretch;
  padding-top: 4px;
}

.subject-stats__chart.is-30-days {
  gap: 4px;
}

.subject-stats__chart-col {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-end;
  gap: 6px;
  height: 100%;
  min-width: 0;
  outline: none;
}

.subject-stats__chart-val {
  font-size: 11.5px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  transition: color 0.15s ease;
}

.subject-stats__chart-col:hover .subject-stats__chart-val,
.subject-stats__chart-col:focus-visible .subject-stats__chart-val {
  color: var(--accent-text-emphasis);
}

.subject-stats__chart-groove {
  position: relative;
  width: 14px;
  flex: 1;
  background: var(--surface-subtle);
  border-radius: 999px;
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  overflow: hidden;
}

.subject-stats__chart.is-30-days .subject-stats__chart-groove {
  width: 7px;
}

.subject-stats__chart-bar {
  width: 100%;
  border-radius: 999px;
  background: rgba(107, 123, 92, 0.62);
  transition: height 0.3s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.15s ease;
}

html.dark .subject-stats__chart-bar {
  background: rgba(139, 154, 110, 0.65);
}

.subject-stats__chart-col:hover .subject-stats__chart-bar,
.subject-stats__chart-col:focus-visible .subject-stats__chart-bar {
  background: var(--olive-accent);
}

.subject-stats__chart-col--today .subject-stats__chart-bar {
  background: var(--olive-accent);
}

.subject-stats__chart-col--today .subject-stats__chart-val {
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.subject-stats__chart-date-slot {
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.subject-stats__chart-date {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 11px;
  font-weight: 400;
  color: var(--ink-muted);
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.subject-stats__chart-col--today .subject-stats__chart-date {
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

.subject-stats__today-tag {
  display: inline-block;
  padding: 0 4px;
  border-radius: 4px;
  font-size: 10px;
  font-weight: 600;
  color: #FFFFFF;
  background: var(--olive-solid-bg);
  line-height: 14px;
}

/* 第三级：学科底座与协同任务 */
.subject-stats__support-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

@media (max-width: 860px) {
  .subject-stats__support-grid {
    grid-template-columns: 1fr;
  }
}

.subject-stats__support-card {
  display: flex;
  flex-direction: column;
  gap: 16px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  padding: 20px 22px;
  box-shadow: var(--card-shadow-minimal);
}

.subject-stats__support-card-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--hairline-divider);
}

.subject-stats__support-head-left {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.subject-stats__support-title {
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink-primary);
}

.subject-stats__support-sub {
  font-size: 12px;
  font-weight: 400;
  line-height: 1.4;
  color: var(--ink-muted);
}

.subject-stats__support-badge {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* 资源列表（发丝线扁平分隔） */
.subject-stats__resource-list {
  display: flex;
  flex-direction: column;
}

.subject-stats__resource-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 11px 4px;
  border-bottom: 1px solid var(--hairline-divider);
}

.subject-stats__resource-item:last-child {
  border-bottom: none;
}

.subject-stats__resource-label {
  font-size: 13px;
  font-weight: 500;
  line-height: 1.3;
  color: var(--ink-secondary);
}

.subject-stats__resource-val {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__resource-val small {
  font-size: 12px;
  font-weight: 400;
  color: var(--ink-muted);
  margin-left: 2px;
}

/* 任务状态无框平铺块 */
.subject-stats__task-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
}

@media (max-width: 540px) {
  .subject-stats__task-grid {
    grid-template-columns: repeat(2, 1fr);
  }
}

.subject-stats__task-chip {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 16px 8px;
  border-radius: 10px;
  background: var(--surface-subtle);
}

.subject-stats__task-label {
  font-size: 12px;
  font-weight: 500;
  color: var(--ink-muted);
}

.subject-stats__task-num {
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  line-height: 1;
}

.subject-stats__task-chip--progress .subject-stats__task-label {
  color: var(--due-accent);
}

.subject-stats__task-chip--done .subject-stats__task-label {
  color: var(--accent-text-emphasis);
}

.subject-stats__task-chip--cancel .subject-stats__task-label {
  color: var(--ink-muted);
  opacity: 0.75;
}
</style>
