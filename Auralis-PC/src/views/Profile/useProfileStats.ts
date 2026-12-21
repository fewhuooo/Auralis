import { onUnmounted, ref, watch } from 'vue'
import {
  IconChecklist,
  IconClock,
  IconFlame,
  IconNotes,
  IconTrendingUp,
  type Icon,
} from '@tabler/icons-vue'
import { SyncScopeChangedError } from '@/api/request'
import { t, type Message } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useStatsStore } from '@/store/useStatsStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { extractErrorDetail } from './profileErrors'
import { profileMessages } from './profileMessages'

export interface SubjectDistributionItem {
  id: string
  name: string
  color: string
  count: number
  pct: number
}

export interface CoreStatItem {
  id: string
  label: Message
  value: string
  accent: boolean
  icon: Icon
}

export function useProfileStats() {
  const authStore = useAuthStore()
  const knowledgeStore = useKnowledgeStore()
  const statsStore = useStatsStore()
  const subjectStore = useSubjectStore()
  const pomodoroStore = usePomodoroStore()

  const continuousStudyDays = ref(0)
  const statsError = ref<string | null>(null)
  const coreStats = ref<CoreStatItem[]>([
    { id: 'blocks', label: profileMessages.knowledgeBlocks, value: '0', accent: false, icon: IconNotes },
    { id: 'tasks', label: profileMessages.activeTasks, value: '0', accent: false, icon: IconChecklist },
    { id: 'focus', label: profileMessages.totalFocus, value: '0h', accent: true, icon: IconClock },
    { id: 'pomodoros', label: profileMessages.completedPomodoros, value: '0', accent: false, icon: IconFlame },
    { id: 'weekly_new', label: profileMessages.newThisWeek, value: '0', accent: false, icon: IconTrendingUp },
  ])
  const subjects = ref<SubjectDistributionItem[]>([])
  const hasLoadedDashboardStats = ref(false)
  let statsLoadGeneration = 0
  let isMounted = true

  const resetCoreStats = () => {
    hasLoadedDashboardStats.value = false
    continuousStudyDays.value = 0
    statsError.value = null
    coreStats.value[0].value = '0'
    coreStats.value[1].value = '0'
    coreStats.value[2].value = '0h'
    coreStats.value[3].value = '0'
    coreStats.value[4].value = '0'
    subjects.value = []
  }

  const applyDashboardCoreStats = () => {
    const overview = statsStore.overview
    const weekly = statsStore.weekly
    const activeDayKeys = new Set(weekly.days.filter((day) => day.focusSeconds > 0).map((day) => day.date))

    continuousStudyDays.value = activeDayKeys.size
    coreStats.value[0].value = String(overview.activeKnowledgeBlocks ?? 0)
    coreStats.value[1].value = String(overview.activeTasks ?? 0)
    coreStats.value[2].value = `${((overview.focusSeconds ?? 0) / 3600).toFixed(1)}h`
    coreStats.value[3].value = String(overview.focusCompletedCount ?? 0)
    coreStats.value[4].value = String(weekly.days.reduce((sum, day) => sum + day.createdKnowledgeCount, 0))
  }

  const loadLocalSubjectDistribution = async (generation: symbol, requestGen: number) => {
    try {
      await knowledgeStore.loadLocalBlocks()
    } catch {
      // Keep going so subject headers still appear if blocks cache is empty.
    }
    if (subjectStore.subjects.length === 0) {
      try {
        await subjectStore.loadSubjects()
      } catch {
        // Ignore offline subject list refresh errors.
      }
    }
    if (generation !== authStore.loginGeneration || requestGen !== statsLoadGeneration) return

    const blocks = knowledgeStore.recentBlocks || []
    const blockCountBySubject = new Map<string, number>()
    for (const b of blocks) {
      if (b.deletedAt) continue
      if (b.subjectId) {
        blockCountBySubject.set(b.subjectId, (blockCountBySubject.get(b.subjectId) || 0) + 1)
      } else if (b.subject) {
        blockCountBySubject.set(b.subject, (blockCountBySubject.get(b.subject) || 0) + 1)
      }
    }

    if (subjectStore.subjects.length === 0) {
      subjects.value = []
      return
    }

    const colors = ['#6B7B5C', '#C49A6C', '#6B8290', '#8A7B96', '#94A684']
    const subjectList = subjectStore.subjects
      .map((subj) => ({
        id: subj.id,
        name: subj.name,
        count: blockCountBySubject.get(subj.id) ?? blockCountBySubject.get(subj.name) ?? 0,
      }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
    const maxCount = Math.max(...subjectList.map((s) => s.count), 1)

    subjects.value = subjectList.map((subj, idx) => ({
      id: subj.id,
      name: subj.name,
      color: colors[idx % colors.length],
      count: subj.count,
      pct: subj.count > 0 ? Math.max(10, Math.round((subj.count * 100) / maxCount)) : 0,
    }))
  }

  const loadStats = async () => {
    const generation = authStore.loginGeneration
    const requestGen = ++statsLoadGeneration
    statsError.value = null

    const localDistributionPromise = loadLocalSubjectDistribution(generation, requestGen)
    try {
      await statsStore.loadDashboard()
      if (generation !== authStore.loginGeneration || requestGen !== statsLoadGeneration) return
      hasLoadedDashboardStats.value = true
      applyDashboardCoreStats()
    } catch (error: unknown) {
      if (
        generation !== authStore.loginGeneration
        || requestGen !== statsLoadGeneration
        || error instanceof SyncScopeChangedError
      ) {
        return
      }
      statsError.value = extractErrorDetail(error, t(profileMessages.statsLoadFailed))
      applyDashboardCoreStats()
    }
    await localDistributionPromise
  }

  watch(() => authStore.loginGeneration, () => {
    statsLoadGeneration += 1
    resetCoreStats()
  }, { flush: 'sync' })

  watch(() => authStore.loginGeneration, () => {
    if (!isMounted || !authStore.token) return
    void loadStats()
  })

  watch(() => pomodoroStore.syncRevision, (revision, previous) => {
    if (revision > previous) void loadStats()
  })

  watch(
    [
      () => statsStore.overview.focusSeconds,
      () => statsStore.overview.focusCompletedCount,
      () => statsStore.weekly.days,
    ],
    () => {
      if (!hasLoadedDashboardStats.value) {
        return
      }
      applyDashboardCoreStats()
    },
  )

  watch(() => pomodoroStore.localSessions?.length ?? 0, () => {
    if (hasLoadedDashboardStats.value) void loadStats()
  })

  onUnmounted(() => {
    isMounted = false
  })

  return {
    coreStats,
    subjects,
    continuousStudyDays,
    statsError,
    loadStats,
  }
}
