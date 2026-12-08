import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { defineStore } from 'pinia'
import type { DocumentProcessingJob } from '@/types/documentProcessing'
import type { DocumentJobRunner } from '@/services/documentProcessing/DocumentJobRunner'

interface DocumentSourceScheduler {
  schedule(sourceId: string): Promise<unknown>
  resume(sourceIds: string[]): Promise<unknown>
  retry(jobId: string): Promise<unknown>
  resumePausedDraft(sourceId: string): Promise<unknown>
  cancel?(jobId: string): Promise<void>
}

export interface LocalOcrPageProgress {
  currentPage: number
  totalPages: number
}

interface LocalOcrProgressReader {
  list(): Promise<Array<{
    localSourceId: string
    attempt: number
    localContentRevision: string
    checkpointJson: string | null
    pausedDraft: boolean
  }>>
}

interface LocalOcrProgressIdentity {
  attempt: number
  localContentRevision: string
  progress: LocalOcrPageProgress
}

export const useDocumentProcessingStore = defineStore('document-processing', () => {
  const jobs = ref<DocumentProcessingJob[]>([])
  const runnerRef = shallowRef<DocumentJobRunner | null>(null)
  const schedulerRef = shallowRef<DocumentSourceScheduler | null>(null)
  const localOcrProgressReaderRef = shallowRef<LocalOcrProgressReader | null>(null)
  const localOcrReaderGeneration = ref(0)
  const localOcrRefreshSequence = ref(0)
  const localOcrProgressBySource = ref<Record<string, LocalOcrPageProgress>>({})
  const localOcrProgressIdentityBySource = ref<Record<string, LocalOcrProgressIdentity>>({})
  const pausedDraftSourceIds = ref<string[]>([])
  const loading = ref(false)
  const lastError = ref<string | null>(null)

  const isRuntimeAvailable = computed(() => Boolean(runnerRef.value))
  const activeJobs = computed(() => jobs.value.filter((job) => !['READY', 'FAILED_LOCAL', 'FAILED_SERVER'].includes(job.phase)))
  const hasPendingJobs = computed(() => jobs.value.some((job) => !['READY', 'FAILED_LOCAL', 'FAILED_SERVER'].includes(job.phase)))

  // Polling state stays closure-scoped to this Setup Store instance so dev-mode
  // Pinia action Proxy wrappers cannot split WeakMap identity and leak intervals.
  const activeDotSources = new Map<symbol, boolean>()
  let pollingTimer: ReturnType<typeof setInterval> | null = null
  let pollingTicks = 0
  let pollingInFlight = false

  function stopDotPolling(clearSources: boolean): void {
    if (pollingTimer !== null) {
      clearInterval(pollingTimer)
      pollingTimer = null
    }
    pollingTicks = 0
    pollingInFlight = false
    if (clearSources) {
      activeDotSources.clear()
    }
  }

  function ensureDotPolling(): void {
    if (!runnerRef.value || activeDotSources.size === 0 || pollingTimer !== null) {
      return
    }
    const timer = setInterval(async () => {
      if (pollingTimer !== timer || !runnerRef.value || activeDotSources.size === 0) {
        if (pollingTimer === timer) stopDotPolling(false)
        return
      }
      if (pollingInFlight) return
      pollingInFlight = true
      try {
        pollingTicks += 1
        await refresh().catch(() => undefined)
        if (pollingTimer !== timer || !runnerRef.value || activeDotSources.size === 0) return
        const hasServerActive = Array.from(activeDotSources.values()).some(Boolean)
        if (hasServerActive && pollingTicks % 2 === 0) {
          const { useSourceStore } = await import('@/store/useSourceStore')
          if (pollingTimer !== timer || !runnerRef.value || activeDotSources.size === 0) return
          await useSourceStore().loadSources().catch(() => undefined)
        }
      } finally {
        if (pollingTimer === timer) {
          pollingInFlight = false
        }
      }
    }, 2500)
    pollingTimer = timer
  }

  function resetLocalState(): void {
    localOcrRefreshSequence.value += 1
    jobs.value = []
    loading.value = false
    lastError.value = null
    localOcrProgressBySource.value = {}
    localOcrProgressIdentityBySource.value = {}
    pausedDraftSourceIds.value = []
  }

  function attachRunner(runner: DocumentJobRunner | null): void {
    runnerRef.value = runner
    if (!runner) {
      stopDotPolling(true)
      resetLocalState()
      return
    }
    ensureDotPolling()
  }

  function attachScheduler(scheduler: DocumentSourceScheduler | null): void {
    schedulerRef.value = scheduler
  }

  function attachLocalOcrProgressReader(reader: LocalOcrProgressReader | null): void {
    localOcrProgressReaderRef.value = reader
    localOcrReaderGeneration.value += 1
    localOcrRefreshSequence.value += 1
    localOcrProgressBySource.value = {}
    localOcrProgressIdentityBySource.value = {}
    pausedDraftSourceIds.value = []
  }

  function setJobs(nextJobs: DocumentProcessingJob[]): void {
    jobs.value = nextJobs
  }

  async function refresh(): Promise<void> {
    const refreshSequence = localOcrRefreshSequence.value + 1
    localOcrRefreshSequence.value = refreshSequence
    const runner = runnerRef.value
    if (!runner) return
    const listedJobs = await runner.list()
    if (refreshSequence !== localOcrRefreshSequence.value || runnerRef.value !== runner) return
    jobs.value = listedJobs
    const reader = localOcrProgressReaderRef.value
    const readerGeneration = localOcrReaderGeneration.value
    if (!reader) return
    const isCurrent = (): boolean => (
      refreshSequence === localOcrRefreshSequence.value
      && localOcrProgressReaderRef.value === reader
      && localOcrReaderGeneration.value === readerGeneration
      && runnerRef.value === runner
    )

    try {
      const projection: Record<string, LocalOcrPageProgress> = {}
      const identityProjection: Record<string, LocalOcrProgressIdentity> = {}
      const previousProjection = localOcrProgressIdentityBySource.value
      const records = await reader.list()
      for (const record of records) {
        if (record.pausedDraft) continue
        if (!record.checkpointJson) continue
        const hasRunIdentity = Number.isInteger(record.attempt)
          && typeof record.localContentRevision === 'string'
          && record.localContentRevision.trim().length > 0
        try {
          const parsed: unknown = JSON.parse(record.checkpointJson)
          if (!parsed || typeof parsed !== 'object') continue
          const checkpoint = parsed as {
            type?: unknown
            pageNumber?: unknown
            totalPages?: unknown
          }
          if (checkpoint.type === 'before-recognize') {
            if (
              !Number.isInteger(checkpoint.pageNumber)
              || !Number.isInteger(checkpoint.totalPages)
              || (checkpoint.pageNumber as number) < 1
              || (checkpoint.totalPages as number) < (checkpoint.pageNumber as number)
            ) continue
            const progress = {
              currentPage: checkpoint.pageNumber as number,
              totalPages: checkpoint.totalPages as number,
            }
            const previous = previousProjection[record.localSourceId]
            if (
              previous
              && hasRunIdentity
              && previous.attempt === record.attempt
              && previous.localContentRevision === record.localContentRevision
              && (
                previous.progress.totalPages !== progress.totalPages
                || progress.currentPage < previous.progress.currentPage
              )
            ) {
              projection[record.localSourceId] = previous.progress
              identityProjection[record.localSourceId] = previous
            } else {
              projection[record.localSourceId] = progress
              if (hasRunIdentity) {
                identityProjection[record.localSourceId] = {
                  attempt: record.attempt,
                  localContentRevision: record.localContentRevision,
                  progress,
                }
              }
            }
          } else if (
            ['after-recognize', 'after-normalize', 'page-result', 'empty-page'].includes(String(checkpoint.type))
            && hasRunIdentity
          ) {
            const previous = previousProjection[record.localSourceId]
            if (
              previous
              && previous.attempt === record.attempt
              && previous.localContentRevision === record.localContentRevision
              && Number.isInteger(checkpoint.pageNumber)
              && Number.isInteger(checkpoint.totalPages)
              && checkpoint.pageNumber === previous.progress.currentPage
              && checkpoint.totalPages === previous.progress.totalPages
            ) {
              projection[record.localSourceId] = previous.progress
              identityProjection[record.localSourceId] = previous
            }
          }
        } catch {
          // Malformed checkpoints are ignored; the durable Job refresh remains usable.
        }
      }
      if (!isCurrent()) return
      localOcrProgressIdentityBySource.value = identityProjection
      localOcrProgressBySource.value = projection
      pausedDraftSourceIds.value = [...new Set(records.filter((record) => record.pausedDraft).map((record) => record.localSourceId))]
    } catch {
      // A local reader failure must not prevent the durable Job refresh.
      if (!isCurrent()) return
      localOcrProgressIdentityBySource.value = {}
      localOcrProgressBySource.value = {}
      pausedDraftSourceIds.value = []
    }
  }

  async function start(jobId: string): Promise<void> {
    const runner = runnerRef.value
    const scheduler = schedulerRef.value
    if (!runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
    if (!scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
    loading.value = true
    lastError.value = null
    try {
      const job = (await runner.list()).find((item) => item.jobId === jobId)
      if (!job) throw new Error('DOCUMENT_JOB_NOT_FOUND')
      await scheduler.schedule(job.sourceId)
    } catch (error) {
      lastError.value = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      loading.value = false
    }
  }

  async function resumePending(): Promise<void> {
    const runner = runnerRef.value
    const scheduler = schedulerRef.value
    if (!runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
    if (!scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
    const resumablePhases = new Set(['QUEUED', 'EXTRACTING', 'OCR_RUNNING'])
    const listedJobs = await runner.list()
    const sourceIds = [...new Set(listedJobs
      .filter((job) => resumablePhases.has(job.phase))
      .map((job) => job.sourceId))]
    await scheduler.resume(sourceIds)
  }

  async function pauseForNetwork(jobId: string): Promise<void> {
    if (!runnerRef.value) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
    await runnerRef.value.pauseForNetwork(jobId)
  }

  async function retry(jobId: string): Promise<unknown> {
    const scheduler = schedulerRef.value
    if (!scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
    return scheduler.retry(jobId)
  }

  async function resumePausedDraft(sourceId: string): Promise<unknown> {
    const scheduler = schedulerRef.value
    if (!scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
    return scheduler.resumePausedDraft(sourceId)
  }

  async function cancel(jobId: string): Promise<void> {
    if (schedulerRef.value?.cancel) {
      await schedulerRef.value.cancel(jobId)
      return
    }
    if (!runnerRef.value) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
    await runnerRef.value.cancel(jobId)
  }

  function setProcessingDotActive(dotKey: symbol, active: boolean, needsSourceReload = false): void {
    if (active) {
      activeDotSources.set(dotKey, needsSourceReload)
      ensureDotPolling()
      return
    }
    activeDotSources.delete(dotKey)
    if (activeDotSources.size === 0) {
      stopDotPolling(false)
    }
  }

  onScopeDispose(() => {
    stopDotPolling(true)
  })

  return {
    jobs,
    runner: runnerRef,
    scheduler: schedulerRef,
    localOcrProgressReader: localOcrProgressReaderRef,
    localOcrReaderGeneration,
    localOcrRefreshSequence,
    localOcrProgressBySource,
    localOcrProgressIdentityBySource,
    pausedDraftSourceIds,
    loading,
    lastError,
    isRuntimeAvailable,
    activeJobs,
    hasPendingJobs,
    attachRunner,
    resetLocalState,
    attachScheduler,
    attachLocalOcrProgressReader,
    setJobs,
    refresh,
    start,
    resumePending,
    pauseForNetwork,
    retry,
    resumePausedDraft,
    cancel,
    setProcessingDotActive,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(() => {
    if (typeof window !== 'undefined') window.location.reload()
  })
}
