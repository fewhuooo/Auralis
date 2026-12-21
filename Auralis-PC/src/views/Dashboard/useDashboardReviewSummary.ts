import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import type { SubjectDueSummaryCounts } from '@/services/localReviewService'
import { useAuthStore } from '@/store/useAuthStore'
import { useReviewStore } from '@/store/useReviewStore'
import { useSubjectStore } from '@/store/useSubjectStore'

export interface SubjectReviewSummaryItem {
  subjectId: string
  subjectName: string
  subjectIcon: string
  dueCount: number
  pendingLearningCount: number
  totalCount: number
}

export function useDashboardReviewSummary(options: { isUnmounted: () => boolean }) {
  const router = useRouter()
  const authStore = useAuthStore()
  const subjectStore = useSubjectStore()
  const reviewStore = useReviewStore()

  const isLoadingDueReviews = ref(false)
  const dueSummaryBySubjectId = ref<Record<string, SubjectDueSummaryCounts>>({})
  const showZeroDueSubjects = ref(false)
  let reviewSummaryGeneration = 0

  const reviewSubjects = computed<SubjectReviewSummaryItem[]>(() => {
    const summaries: SubjectReviewSummaryItem[] = []
    for (const subject of subjectStore.subjects) {
      if (subject.deletedAt) continue
      const counts = dueSummaryBySubjectId.value[subject.id]
      if (!counts) continue
      const dueCount = counts.dueCount
      const pendingLearningCount = counts.pendingLearningCount
      const totalCount = dueCount + pendingLearningCount
      if (totalCount <= 0) continue
      summaries.push({
        subjectId: subject.id,
        subjectName: subject.name,
        subjectIcon: subject.icon,
        dueCount,
        pendingLearningCount,
        totalCount,
      })
    }
    summaries.sort((left, right) => {
      if (right.dueCount !== left.dueCount) return right.dueCount - left.dueCount
      if (right.pendingLearningCount !== left.pendingLearningCount) return right.pendingLearningCount - left.pendingLearningCount
      return left.subjectName.localeCompare(right.subjectName)
    })
    return summaries
  })

  const loadDueReviewsSummary = async (): Promise<void> => {
    const requestGen = ++reviewSummaryGeneration
    const loginGeneration = authStore.loginGeneration
    if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) {
      dueSummaryBySubjectId.value = {}
      isLoadingDueReviews.value = false
      return
    }
    if (typeof reviewStore.loadAllSubjectsDueSummary !== 'function') {
      dueSummaryBySubjectId.value = {}
      isLoadingDueReviews.value = false
      return
    }

    isLoadingDueReviews.value = true
    try {
      const summary = await reviewStore.loadAllSubjectsDueSummary()
      if (options.isUnmounted() || loginGeneration !== authStore.loginGeneration || requestGen !== reviewSummaryGeneration) return
      dueSummaryBySubjectId.value = summary
    } catch (error) {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration && requestGen === reviewSummaryGeneration) {
        console.warn('[Dashboard] Failed to load due reviews summary', error)
      }
    } finally {
      if (!options.isUnmounted() && loginGeneration === authStore.loginGeneration && requestGen === reviewSummaryGeneration) {
        isLoadingDueReviews.value = false
      }
    }
  }

  const totalDueReviewCount = computed(() => {
    return reviewSubjects.value.reduce((sum, item) => sum + item.totalCount, 0)
  })

  const dueReviewSubjects = computed(() => reviewSubjects.value.filter((item) => item.dueCount > 0))
  const zeroDueReviewSubjects = computed(() => reviewSubjects.value.filter((item) => item.dueCount === 0))
  const totalDueOnlyCount = computed(() => dueReviewSubjects.value.reduce((sum, item) => sum + item.dueCount, 0))

  const getReviewDueBarPercent = (
    item: Pick<SubjectReviewSummaryItem, 'dueCount' | 'pendingLearningCount'>,
  ): number => {
    const total = item.dueCount + item.pendingLearningCount
    if (total <= 0 || item.dueCount <= 0) return 0
    if (item.pendingLearningCount <= 0) return 100
    return Math.min(94, Math.max(6, Math.round((item.dueCount / total) * 100)))
  }

  const openSubjectReview = (item: SubjectReviewSummaryItem) => {
    const reviewState = item.dueCount > 0 ? 'due' : 'learning'
    void router.push({
      path: `/subject/${encodeURIComponent(item.subjectId)}`,
      query: { view: 'review', reviewState },
    })
  }

  const resetReviewSummary = () => {
    reviewSummaryGeneration += 1
    dueSummaryBySubjectId.value = {}
    showZeroDueSubjects.value = false
    isLoadingDueReviews.value = false
  }

  return {
    isLoadingDueReviews,
    showZeroDueSubjects,
    reviewSubjects,
    dueReviewSubjects,
    zeroDueReviewSubjects,
    totalDueOnlyCount,
    totalDueReviewCount,
    getReviewDueBarPercent,
    loadDueReviewsSummary,
    openSubjectReview,
    resetReviewSummary,
  }
}
