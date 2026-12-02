import { defineStore } from 'pinia'
import type { DocumentProcessingJob } from '@/types/documentProcessing'
import type { DocumentJobRunner } from '@/services/documentProcessing/DocumentJobRunner'

interface DocumentSourceScheduler {
  schedule(sourceId: string): Promise<unknown>
  resume(sourceIds: string[]): Promise<unknown>
  retry(jobId: string): Promise<unknown>
  resumePausedDraft(sourceId: string): Promise<unknown>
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

interface DotPollingState {
  activeDotSources: Map<symbol, boolean>
  timer: ReturnType<typeof setInterval> | null
  ticks: number
  inFlight: boolean
}

interface DotPollingStore {
  runner: unknown
  refresh: () => Promise<void>
}

const dotPollingByStore = new WeakMap<object, DotPollingState>()

function getDotPollingState(store: object): DotPollingState {
  let state = dotPollingByStore.get(store)
  if (!state) {
    state = {
      activeDotSources: new Map(),
      timer: null,
      ticks: 0,
      inFlight: false,
    }
    dotPollingByStore.set(store, state)
  }
  return state
}

function stopDotPolling(store: object, clearSources: boolean): void {
  const polling = dotPollingByStore.get(store)
  if (!polling) return
  if (polling.timer !== null) {
    clearInterval(polling.timer)
    polling.timer = null
  }
  polling.ticks = 0
  polling.inFlight = false
  if (clearSources) {
    polling.activeDotSources.clear()
  }
}

function ensureDotPolling(store: DotPollingStore): void {
  const polling = getDotPollingState(store)
  if (!store.runner || polling.activeDotSources.size === 0 || polling.timer !== null) {
    return
  }
  polling.timer = setInterval(async () => {
    if (!store.runner || polling.activeDotSources.size === 0) {
      stopDotPolling(store, false)
      return
    }
    if (polling.inFlight) return
    polling.inFlight = true
    try {
      polling.ticks += 1
      await store.refresh().catch(() => undefined)
      if (!store.runner || polling.activeDotSources.size === 0) return
      const hasServerActive = Array.from(polling.activeDotSources.values()).some(Boolean)
      if (hasServerActive && polling.ticks % 2 === 0) {
        const { useSourceStore } = await import('@/store/useSourceStore')
        if (!store.runner || polling.activeDotSources.size === 0) return
        await useSourceStore().loadSources().catch(() => undefined)
      }
    } finally {
      polling.inFlight = false
    }
  }, 2500)
}

export const useDocumentProcessingStore = defineStore('document-processing', {
  state: () => ({
    jobs: [] as DocumentProcessingJob[],
    runner: null as DocumentJobRunner | null,
    scheduler: null as DocumentSourceScheduler | null,
    localOcrProgressReader: null as LocalOcrProgressReader | null,
    localOcrReaderGeneration: 0,
    localOcrRefreshSequence: 0,
    localOcrProgressBySource: {} as Record<string, LocalOcrPageProgress>,
    localOcrProgressIdentityBySource: {} as Record<string, LocalOcrProgressIdentity>,
    pausedDraftSourceIds: [] as string[],
    loading: false,
    lastError: null as string | null,
  }),
  getters: {
    isRuntimeAvailable: (state) => Boolean(state.runner),
    activeJobs: (state) => state.jobs.filter((job) => !['READY', 'FAILED_LOCAL', 'FAILED_SERVER'].includes(job.phase)),
    hasPendingJobs: (state) => state.jobs.some((job) => !['READY', 'FAILED_LOCAL', 'FAILED_SERVER'].includes(job.phase)),
  },
  actions: {
    attachRunner(runner: DocumentJobRunner | null): void {
      this.runner = runner
      if (!runner) {
        stopDotPolling(this, true)
        this.resetLocalState()
        return
      }
      ensureDotPolling(this)
    },
    resetLocalState(): void {
      this.localOcrRefreshSequence += 1
      this.jobs = []
      this.loading = false
      this.lastError = null
      this.localOcrProgressBySource = {}
      this.localOcrProgressIdentityBySource = {}
      this.pausedDraftSourceIds = []
    },
    attachScheduler(scheduler: DocumentSourceScheduler | null): void {
      this.scheduler = scheduler
    },
    attachLocalOcrProgressReader(reader: LocalOcrProgressReader | null): void {
      this.localOcrProgressReader = reader
      this.localOcrReaderGeneration += 1
      this.localOcrRefreshSequence += 1
      this.localOcrProgressBySource = {}
      this.localOcrProgressIdentityBySource = {}
      this.pausedDraftSourceIds = []
    },
    setJobs(jobs: DocumentProcessingJob[]): void {
      this.jobs = jobs
    },
    async refresh(): Promise<void> {
      const refreshSequence = this.localOcrRefreshSequence + 1
      this.localOcrRefreshSequence = refreshSequence
      const runner = this.runner
      if (!runner) return
      const jobs = await runner.list()
      if (refreshSequence !== this.localOcrRefreshSequence || this.runner !== runner) return
      this.jobs = jobs
      const reader = this.localOcrProgressReader
      const readerGeneration = this.localOcrReaderGeneration
      if (!reader) return
      const isCurrent = (): boolean => (
        refreshSequence === this.localOcrRefreshSequence
        && this.localOcrProgressReader === reader
        && this.localOcrReaderGeneration === readerGeneration
        && this.runner === runner
      )

      try {
        const projection: Record<string, LocalOcrPageProgress> = {}
        const identityProjection: Record<string, LocalOcrProgressIdentity> = {}
        const previousProjection = this.localOcrProgressIdentityBySource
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
        this.localOcrProgressIdentityBySource = identityProjection
        this.localOcrProgressBySource = projection
        this.pausedDraftSourceIds = [...new Set(records.filter((record) => record.pausedDraft).map((record) => record.localSourceId))]
      } catch {
        // A local reader failure must not prevent the durable Job refresh.
        if (!isCurrent()) return
        this.localOcrProgressIdentityBySource = {}
        this.localOcrProgressBySource = {}
        this.pausedDraftSourceIds = []
      }
    },
    async start(jobId: string): Promise<void> {
      if (!this.runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
      if (!this.scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
      this.loading = true
      this.lastError = null
      try {
        const job = (await this.runner.list()).find((item) => item.jobId === jobId)
        if (!job) throw new Error('DOCUMENT_JOB_NOT_FOUND')
        await this.scheduler.schedule(job.sourceId)
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
        throw error
      } finally {
        this.loading = false
      }
    },
    async resumePending(): Promise<void> {
      if (!this.runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
      if (!this.scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
      const resumablePhases = new Set(['QUEUED', 'EXTRACTING', 'OCR_RUNNING'])
      const jobs = await this.runner.list()
      const sourceIds = [...new Set(jobs
        .filter((job) => resumablePhases.has(job.phase))
        .map((job) => job.sourceId))]
      await this.scheduler.resume(sourceIds)
    },
    async pauseForNetwork(jobId: string): Promise<void> {
      if (!this.runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
      await this.runner.pauseForNetwork(jobId)
    },
    async retry(jobId: string): Promise<unknown> {
      if (!this.scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
      return this.scheduler.retry(jobId)
    },
    async resumePausedDraft(sourceId: string): Promise<unknown> {
      if (!this.scheduler) throw new Error('DOCUMENT_JOB_SCHEDULER_UNAVAILABLE')
      return this.scheduler.resumePausedDraft(sourceId)
    },
    async cancel(jobId: string): Promise<void> {
      if (!this.runner) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
      await this.runner.cancel(jobId)
    },
    setProcessingDotActive(dotKey: symbol, active: boolean, needsSourceReload = false): void {
      const polling = getDotPollingState(this)
      if (active) {
        polling.activeDotSources.set(dotKey, needsSourceReload)
        ensureDotPolling(this)
        return
      }
      polling.activeDotSources.delete(dotKey)
      if (polling.activeDotSources.size === 0) {
        stopDotPolling(this, false)
      }
    },
  },
})
