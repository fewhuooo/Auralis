import { computed, ref, watch, type ComputedRef } from 'vue'
import { ElNotification } from 'element-plus'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import { sourcePhaseLabel } from '@/utils/documentProcessingStatus'
import { extractErrorMessage } from './assetFormatters'
import type { SourceFileModel } from './assetTypes'

interface UseAssetProcessingQueueOptions {
  activeSources: ComputedRef<SourceFileModel[]>
  sourceById: ComputedRef<Map<string, SourceFileModel>>
  getLocalResetEpoch: () => number
  isScopeActive: (generation: unknown, resetEpoch: number) => boolean
  closeContextMenu: () => void
  closeSortMenu: () => void
}

export function useAssetProcessingQueue(options: UseAssetProcessingQueueOptions) {
  const authStore = useAuthStore()
  const sourceStore = useSourceStore()
  const docStore = useDocumentProcessingStore()

  const isQueueDrawerOpen = ref(false)
  const isRefreshingQueue = ref(false)
  const reparsingSourceIds = ref<Set<string>>(new Set())
  const queueDrawerRef = ref<HTMLElement | null>(null)
  const queueTriggerRef = ref<HTMLElement | null>(null)
  const assetDotKey = Symbol('asset-processing-dot')

  const pausedDraftIdSet = computed(() => {
    const ids = new Set<string>()
    for (const sourceId of docStore.pausedDraftSourceIds) {
      const source = options.sourceById.value.get(sourceId)
      if (source && source.ingestionStatus !== 'READY') {
        ids.add(sourceId)
      }
    }
    return ids
  })

  const sourceRevisionMap = computed(() => {
    const map = new Map<string, string | undefined>()
    for (const source of options.activeSources.value) {
      map.set(source.id, source.ingestionRevision)
    }
    return map
  })

  const relevantProcessingJobs = computed(() => {
    return docStore.jobs.filter((job) => {
      if (job.phase === 'READY' || pausedDraftIdSet.value.has(job.sourceId)) return false
      const source = options.sourceById.value.get(job.sourceId)
      if (!source || source.ingestionStatus === 'READY') return false
      const revision = sourceRevisionMap.value.get(job.sourceId)
      return !revision || !job.ingestionRevision || job.ingestionRevision === revision
    })
  })

  const failedJobSourceIdSet = computed(() => {
    const ids = new Set<string>()
    for (const job of relevantProcessingJobs.value) {
      if (job.phase === 'FAILED_LOCAL' || job.phase === 'FAILED_SERVER') {
        ids.add(job.sourceId)
      }
    }
    return ids
  })

  const activeJobSourceIdSet = computed(() => {
    const ids = new Set<string>()
    for (const job of relevantProcessingJobs.value) {
      if (job.phase !== 'FAILED_LOCAL' && job.phase !== 'FAILED_SERVER') {
        ids.add(job.sourceId)
      }
    }
    return ids
  })

  const getIngestionStateKind = (file: SourceFileModel): 'processing' | 'failed' | null => {
    if (file.ingestionStatus === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) return 'failed'
    if (activeJobSourceIdSet.value.has(file.id)) return 'processing'
    if (file.ingestionStatus !== 'READY' && (
      pausedDraftIdSet.value.has(file.id) ||
      Boolean(docStore.localOcrProgressBySource[file.id]) ||
      (file.type === 'FILE' && Boolean(file.ingestionStatus))
    )) {
      return 'processing'
    }
    return null
  }

  const getIngestionTooltip = (file: SourceFileModel): string => {
    const status = file.ingestionStatus
    if (status === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) {
      return t({ 'zh-CN': '文档解析失败，右键可重试', en: 'Document processing failed. Right-click to retry.', ja: 'ドキュメント解析に失敗しました。右クリックで再試行できます' })
    }
    if (pausedDraftIdSet.value.has(file.id)) {
      return t({ 'zh-CN': '解析暂停中，可在队列或右键继续', en: 'Processing paused. Resume in the queue or right-click menu.', ja: '解析が一時停止中です。キューまたは右クリックから続行できます' })
    }
    return sourcePhaseLabel(status)
  }

  const queueStats = computed(() => {
    let active = 0
    let failed = 0
    for (const source of options.activeSources.value) {
      const state = getIngestionStateKind(source)
      if (state === 'failed') failed += 1
      else if (state === 'processing') active += 1
    }
    return {
      active,
      failed,
      total: active + failed,
    }
  })

  watch(
    [() => activeJobSourceIdSet.value.size, options.activeSources, pausedDraftIdSet, relevantProcessingJobs],
    () => {
      const hasActive = activeJobSourceIdSet.value.size > 0
        || options.activeSources.value.some((source) => getIngestionStateKind(source) === 'processing' && !pausedDraftIdSet.value.has(source.id))
      const hasServerActive = options.activeSources.value.some((source) =>
        getIngestionStateKind(source) === 'processing'
        && !pausedDraftIdSet.value.has(source.id)
        && Boolean(source.ingestionStatus)
        && source.ingestionStatus !== 'READY'
        && source.ingestionStatus !== 'FAILED')
        || relevantProcessingJobs.value.some((job) =>
          job.phase === 'UPLOADING' || job.phase === 'SERVER_VALIDATING' || job.phase === 'SERVER_INDEXING')
      docStore.setProcessingDotActive(assetDotKey, hasActive, hasServerActive)
    },
    { immediate: true },
  )

  const toggleQueueDrawer = () => {
    if (isQueueDrawerOpen.value) {
      isQueueDrawerOpen.value = false
      return
    }
    options.closeContextMenu()
    options.closeSortMenu()
    isQueueDrawerOpen.value = true
  }

  const closeQueueDrawer = () => {
    isQueueDrawerOpen.value = false
  }

  const refreshQueueDrawer = async () => {
    if (isRefreshingQueue.value) return
    const refreshGeneration = authStore.loginGeneration
    const refreshResetEpoch = options.getLocalResetEpoch()
    isRefreshingQueue.value = true
    try {
      await Promise.all([
        docStore.refresh().catch(() => undefined),
        sourceStore.loadSources().catch(() => undefined),
      ])
    } finally {
      if (options.isScopeActive(refreshGeneration, refreshResetEpoch)) {
        isRefreshingQueue.value = false
      }
    }
  }

  const canReparseFile = (file: SourceFileModel): boolean => {
    return file.ingestionStatus !== 'READY'
      || pausedDraftIdSet.value.has(file.id)
      || relevantProcessingJobs.value.some((job) => job.sourceId === file.id && job.phase !== 'READY')
  }

  const runCtxReparse = async (file: SourceFileModel) => {
    options.closeContextMenu()
    if (!file || !canReparseFile(file) || reparsingSourceIds.value.has(file.id)) return
    const reparseGeneration = authStore.loginGeneration
    const reparseResetEpoch = options.getLocalResetEpoch()
    const isCurrentReparseScope = () => options.isScopeActive(reparseGeneration, reparseResetEpoch)
    reparsingSourceIds.value = new Set(reparsingSourceIds.value).add(file.id)
    try {
      let scheduleResult: unknown
      if (pausedDraftIdSet.value.has(file.id)) {
        scheduleResult = await docStore.resumePausedDraft(file.id)
      } else {
        const localJob = relevantProcessingJobs.value.find((job) => job.sourceId === file.id)
        if (localJob && (localJob.phase === 'FAILED_LOCAL' || localJob.phase === 'FAILED_SERVER' || localJob.phase === 'PAUSED_NETWORK')) {
          scheduleResult = await docStore.retry(localJob.jobId)
        } else if (file.ingestionStatus === 'AWAITING_CLIENT') {
          scheduleResult = await sourceStore.resumeDocumentProcessing(file.id)
        } else {
          await sourceStore.retrySourceProcessing(file.id)
        }
      }
      if (!isCurrentReparseScope()) return
      await docStore.refresh().catch(() => undefined)
      if (!isCurrentReparseScope()) return
      const status = scheduleResult && typeof scheduleResult === 'object'
        ? (scheduleResult as { status?: unknown }).status
        : undefined
      if (status === 'PAUSED_NETWORK') {
        ElNotification({
          title: t({ 'zh-CN': '网络暂不可用', en: 'Network unavailable', ja: 'ネットワークを利用できません' }),
          message: t({ 'zh-CN': '{name} 需联网后继续解析', en: '{name} needs an active network connection to continue', ja: '{name} の解析を続行するにはネットワーク接続が必要です' }, { name: file.name }),
          type: 'warning',
        })
        return
      }
      if (status === 'FAILED_LOCAL' || status === 'FAILED_SERVER') {
        ElNotification({
          title: t({ 'zh-CN': '重新解析失败', en: 'Reprocess failed', ja: '再解析に失敗しました' }),
          message: t({ 'zh-CN': '{name} 解析未能重新启动，请稍后重试', en: 'Could not restart processing for {name}. Please try again later.', ja: '{name} の解析を再開できませんでした。後でもう一度お試しください' }, { name: file.name }),
          type: 'error',
        })
        return
      }
      if (status === 'SKIPPED') {
        ElNotification({
          title: t({ 'zh-CN': '当前无需重新解析', en: 'Reprocessing not needed', ja: '現在再解析は不要です' }),
          message: t({ 'zh-CN': '{name} 当前状态无法重新加入解析', en: '{name} cannot be queued again in its current state', ja: '{name} は現在の状態では再解析キューに追加できません' }, { name: file.name }),
          type: 'warning',
        })
        return
      }
      ElNotification({
        title: t({ 'zh-CN': '已重新加入解析', en: 'Re-queued for processing', ja: '再解析キューに追加しました' }),
        message: t({ 'zh-CN': '{name} 正在等待解析处理', en: '{name} is waiting to be processed', ja: '{name} は解析処理を待機しています' }, { name: file.name }),
        type: 'success',
      })
    } catch (error) {
      if (!isCurrentReparseScope()) return
      ElNotification({
        title: t({ 'zh-CN': '重新解析失败', en: 'Reprocess failed', ja: '再解析に失敗しました' }),
        message: extractErrorMessage(error, t({ 'zh-CN': '无法触发重新解析，请稍后重试', en: 'Could not start reprocessing. Please try again later.', ja: '再解析を開始できませんでした。後でもう一度お試しください' })),
        type: 'error',
      })
    } finally {
      if (isCurrentReparseScope()) {
        const next = new Set(reparsingSourceIds.value)
        next.delete(file.id)
        reparsingSourceIds.value = next
      }
    }
  }

  const resetProcessingQueueState = () => {
    isQueueDrawerOpen.value = false
    isRefreshingQueue.value = false
    reparsingSourceIds.value = new Set()
  }

  const clearProcessingDot = () => {
    docStore.setProcessingDotActive(assetDotKey, false)
  }

  return {
    isQueueDrawerOpen,
    isRefreshingQueue,
    reparsingSourceIds,
    queueDrawerRef,
    queueTriggerRef,
    queueStats,
    getIngestionStateKind,
    getIngestionTooltip,
    canReparseFile,
    toggleQueueDrawer,
    closeQueueDrawer,
    refreshQueueDrawer,
    runCtxReparse,
    resetProcessingQueueState,
    clearProcessingDot,
  }
}
