<template>
  <section
    class="processing-center"
    :class="{ 'is-headless': props.hideHeader }"
    :aria-labelledby="props.hideHeader ? undefined : 'processing-center-title'"
    :aria-label="props.hideHeader ? t(messages.title) : undefined"
  >
    <div v-if="!props.hideHeader" class="processing-center-heading">
      <h3 id="processing-center-title">{{ t(messages.title) }}</h3>
      <button type="button" class="processing-refresh" :disabled="store.loading || !store.isRuntimeAvailable" @click="refresh">{{ t(messages.refresh) }}</button>
    </div>
    <div v-if="!store.isRuntimeAvailable" class="processing-empty">{{ t(messages.desktopOnly) }}</div>
    <div v-else-if="!jobs.length && !pausedDraftSourceIds.length && !serverProcessingSources.length" class="processing-empty">{{ t(messages.empty) }}</div>
    <div v-else class="processing-list">
      <article v-for="job in jobs" :key="job.jobId" class="processing-item">
        <div class="processing-item-main">
          <strong :title="sourceName(job.sourceId)">{{ sourceName(job.sourceId) }}</strong>
          <span class="processing-phase">{{ phaseLabel(job.phase) }}</span>
        </div>
        <div class="processing-item-meta">
          <span v-if="viewFor(job).errorDetail" class="processing-error">{{ viewFor(job).errorDetail }}</span>
          <span v-else>{{ viewFor(job).progressLabel || t(job.phase === 'QUEUED' ? messages.preparing : messages.processing) }}</span>
          <div class="processing-actions">
            <button v-if="isRetryable(job.phase)" type="button" :disabled="retryingJobIds.has(job.jobId) || cancellingJobIds.has(job.jobId)" @click="retry(job.jobId)">{{ t(job.phase === 'PAUSED_NETWORK' ? messages.continue : messages.retry) }}</button>
            <button v-if="isActive(job.phase)" type="button" class="danger" :disabled="cancellingJobIds.has(job.jobId) || retryingJobIds.has(job.jobId)" @click="cancel(job.jobId)">{{ t(messages.cancel) }}</button>
          </div>
        </div>
        <div v-if="viewFor(job).warning" class="processing-warning">{{ viewFor(job).warning }}</div>
        <details v-if="viewFor(job).rows.length" class="processing-diagnostics">
          <summary>{{ t(messages.diagnostics) }}</summary>
          <div v-for="group in groupedRows(viewFor(job).rows)" :key="`${job.jobId}-${group.name}`" class="diagnostic-group">
            <h4 v-if="group.name !== '其他'">{{ group.name }}</h4>
            <dl>
              <template v-for="row in group.rows" :key="`${job.jobId}-${row.label}`">
                <dt>{{ row.label }}</dt><dd>{{ row.value }}</dd>
              </template>
            </dl>
          </div>
          <button type="button" @click="copyDiagnostics(job)">{{ t(messages[copyFeedback[job.jobId] ?? 'copy']) }}</button>
        </details>
      </article>
      <article v-for="sourceId in pausedDraftSourceIds" :key="`paused-draft-${sourceId}`" class="processing-item">
        <div class="processing-item-main">
          <strong :title="sourceName(sourceId)">{{ sourceName(sourceId) }}</strong>
          <span class="processing-phase">{{ phaseLabel('PAUSED_NETWORK') }}</span>
        </div>
        <div class="processing-item-meta">
          <span>{{ t(messages.pausedNetwork) }}</span>
          <div class="processing-actions">
            <button type="button" :disabled="resumingDraftIds.has(sourceId)" @click="resumeDraft(sourceId)">{{ t(messages.continue) }}</button>
          </div>
        </div>
      </article>
      <article v-for="source in serverProcessingSources" :key="source.id" class="processing-item">
        <div class="processing-item-main">
          <strong :title="source.name">{{ source.name }}</strong>
          <span class="processing-phase">{{ sourcePhaseLabel(source.ingestionStatus) }}</span>
        </div>
        <div class="processing-item-meta">
          <span v-if="resumingSourceIds.has(source.id)">{{ resumeProgressLabel(source.id) }}</span>
          <span v-else-if="source.safeErrorDetail || sourceActionErrors[source.id]" class="processing-error">{{ source.safeErrorDetail || sourceActionError(source.id) }}</span>
          <span v-else-if="store.localOcrProgressBySource[source.id]">{{ sourceDetail(source) }}</span>
          <span v-else-if="sourceActionResults[source.id]">{{ t(sourceActionResults[source.id]) }}</span>
          <span v-else>{{ sourceDetail(source) }}</span>
          <div class="processing-actions">
            <button
              v-if="source.ingestionStatus === 'AWAITING_CLIENT'"
              type="button"
              :disabled="resumingSourceIds.has(source.id)"
              @click="resumeSource(source.id)"
            >{{ resumingSourceIds.has(source.id) ? resumeProgressLabel(source.id) : t(messages.start) }}</button>
            <button
              v-else-if="source.ingestionStatus === 'FAILED'"
              type="button"
              :disabled="retryingSourceIds.has(source.id)"
              @click="retrySource(source.id)"
            >
              {{ t(retryingSourceIds.has(source.id) ? messages.retrying : messages.retry) }}
            </button>
          </div>
        </div>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { t, type Message } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import type { SourceFileModel } from '@/services/domainMappers'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { resumeActionErrorMessage } from '@/services/documentProcessing/manualSourceResume'
import { sourceDetailLabel, sourcePhaseLabel } from '@/utils/documentProcessingStatus'
import { copyOcrDiagnostics, formatOcrDiagnostics, updateCopyFeedback, type OcrDiagnosticsView } from '@/utils/ocrDiagnostics'

const props = withDefaults(defineProps<{ hideHeader?: boolean }>(), {
  hideHeader: false,
})

const messages = {
  title: { 'zh-CN': '文件解析进度', en: 'File processing', ja: 'ファイル処理の進捗' },
  refresh: { 'zh-CN': '刷新', en: 'Refresh', ja: '更新' },
  desktopOnly: { 'zh-CN': '文件解析仅可在 Auralis 桌面端运行。请在桌面端打开本文件，解析完成后即可提问。', en: 'Open this file in Auralis Desktop. You can ask questions once parsing finishes.', ja: 'Auralis デスクトップ版でファイルを開くと、解析完了後に質問できます。' },
  empty: { 'zh-CN': '暂无文件解析任务', en: 'No file processing jobs', ja: 'ファイル処理タスクはありません' },
  cancel: { 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' },
  diagnostics: { 'zh-CN': '查看诊断', en: 'View diagnostics', ja: '診断情報を表示' },
  copy: { 'zh-CN': '复制诊断', en: 'Copy diagnostics', ja: '診断情報をコピー' },
  copied: { 'zh-CN': '已复制', en: 'Copied', ja: 'コピーしました' },
  failed: { 'zh-CN': '复制失败', en: 'Copy failed', ja: 'コピーに失敗しました' },
  continue: { 'zh-CN': '继续', en: 'Continue', ja: '続行' },
  start: { 'zh-CN': '开始本机处理', en: 'Start local processing', ja: 'ローカル処理を開始' },
  retrying: { 'zh-CN': '正在重试...', en: 'Retrying…', ja: '再試行中…' },
  retry: { 'zh-CN': '重试', en: 'Retry', ja: '再試行' },
  preparing: { 'zh-CN': '准备中', en: 'Preparing', ja: '準備中' },
  processing: { 'zh-CN': '正在处理', en: 'Processing', ja: '処理中' },
  unnamed: { 'zh-CN': '未命名文件', en: 'Unnamed file', ja: '名前のないファイル' },
  pausedNetwork: { 'zh-CN': '网络恢复后，请点击继续处理。', en: 'Select Continue when your network connection returns.', ja: 'ネットワークの復旧後、「続行」を選択してください。' },
  ocrProgress: { 'zh-CN': '正在识别第 {current}/{total} 页', en: 'Recognizing page {current} of {total}', ja: '{total} ページ中 {current} ページを認識中' },
  starting: { 'zh-CN': '正在启动本机处理…', en: 'Starting local processing…', ja: 'ローカル処理を開始中…' },
  syncing: { 'zh-CN': '正在同步资料…', en: 'Syncing material…', ja: '資料を同期中…' },
  complete: { 'zh-CN': '处理完成', en: 'Processing complete', ja: '処理が完了しました' },
  waitingRevision: { 'zh-CN': '本机处理完成，等待资料版本同步。', en: 'Local processing is complete. Waiting for the material version to sync.', ja: 'ローカル処理が完了しました。資料のバージョン同期を待機中です。' },
  localFailed: { 'zh-CN': '本机处理失败，请重试。', en: 'Local processing failed. Try again.', ja: 'ローカル処理に失敗しました。再試行してください。' },
  serverFailed: { 'zh-CN': '服务端处理失败，请重试。', en: 'Server processing failed. Try again.', ja: 'サーバーでの処理に失敗しました。再試行してください。' },
  sourceMissing: { 'zh-CN': '服务端暂时无法读取这份资料，请刷新后重试。', en: 'The server cannot read this material right now. Refresh and try again.', ja: 'サーバーがこの資料を読み込めません。更新して再試行してください。' },
  sourceDeleted: { 'zh-CN': '这份资料已删除，无法启动处理。', en: 'This material was deleted. Processing cannot start.', ja: '資料が削除されたため、処理を開始できません。' },
  unsupported: { 'zh-CN': '这类资料不支持本机文件解析。', en: 'This material type does not support local parsing.', ja: 'この種類の資料はローカル解析に対応していません。' },
  notReady: { 'zh-CN': '资料尚未准备好，请稍后刷新。', en: 'The material is not ready yet. Refresh in a moment.', ja: '資料の準備ができていません。しばらくしてから更新してください。' },
  notAwaiting: { 'zh-CN': '资料当前不需要本机处理，请刷新状态。', en: 'This material does not currently need local processing. Refresh its status.', ja: '現在、この資料にローカル処理は必要ありません。状態を更新してください。' },
  shaMismatch: { 'zh-CN': '本机资料与服务端版本不一致，请重新同步后重试。', en: 'The local copy and server version differ. Sync again and retry.', ja: 'ローカルとサーバーで資料のバージョンが異なります。再同期してから再試行してください。' },
  shaInvalid: { 'zh-CN': '本机资料校验失败，请重新同步后重试。', en: 'Local material validation failed. Sync again and retry.', ja: 'ローカルの資料を検証できませんでした。再同期してから再試行してください。' },
  cacheOwnerMismatch: { 'zh-CN': '本机处理记录与资料不匹配，无法继续。', en: 'The local processing record does not match this material. Processing cannot continue.', ja: '処理記録が資料と一致しないため、続行できません。' },
  cleanupFailed: { 'zh-CN': '本机处理缓存清理失败，请重试。', en: 'Failed to clear the local processing cache. Try again.', ja: 'ローカルの処理キャッシュを削除できませんでした。再試行してください。' },
  receiptMissing: { 'zh-CN': '本机处理结果暂不可用，请重试。', en: 'Local processing results are temporarily unavailable. Try again.', ja: 'ローカルの処理結果は現在利用できません。再試行してください。' },
  notStarted: { 'zh-CN': '本机处理未启动，请刷新后重试。', en: 'Local processing did not start. Refresh and try again.', ja: 'ローカル処理は開始されませんでした。更新して再試行してください。' },
}

const phaseMessages: Record<string, Message> = {
  QUEUED: { 'zh-CN': '排队中', en: 'Queued', ja: '待機中' },
  DOWNLOADING_SOURCE: { 'zh-CN': '下载文件', en: 'Downloading file', ja: 'ファイルをダウンロード中' },
  EXTRACTING: { 'zh-CN': '解析文本', en: 'Extracting text', ja: 'テキスト抽出中' },
  OCR_RUNNING: { 'zh-CN': 'OCR 识别', en: 'Running OCR', ja: 'OCR 認識中' },
  PACKAGING: { 'zh-CN': '整理结果', en: 'Preparing results', ja: '結果を整理中' },
  UPLOADING: { 'zh-CN': '上传结果', en: 'Uploading results', ja: '結果をアップロード中' },
  SERVER_VALIDATING: { 'zh-CN': '服务端校验', en: 'Server validation', ja: 'サーバーで検証中' },
  SERVER_INDEXING: { 'zh-CN': '建立索引', en: 'Building index', ja: '索引作成中' },
  FAILED_LOCAL: { 'zh-CN': '本地失败', en: 'Local failure', ja: 'ローカルで失敗' },
  FAILED_SERVER: { 'zh-CN': '服务端失败', en: 'Server failure', ja: 'サーバーで失敗' },
  PAUSED_NETWORK: { 'zh-CN': '等待网络', en: 'Waiting for network', ja: 'ネットワーク接続待ち' },
}

const store = useDocumentProcessingStore()
const sourceStore = useSourceStore()
const authStore = useAuthStore()
const pausedDraftSourceIds = computed(() => {
  const activeById = new Map(
    sourceStore.sources
      .filter((source) => !source.deletedAt)
      .map((source) => [source.id, source]),
  )
  return store.pausedDraftSourceIds.filter((sourceId) => {
    const source = activeById.get(sourceId)
    return Boolean(source && source.ingestionStatus !== 'READY')
  })
})
const sourceRevisions = computed(() => new Map(
  sourceStore.sources
    .filter((source) => !source.deletedAt && source.ingestionStatus !== 'READY')
    .map((source) => [source.id, source.ingestionRevision]),
))
const jobs = computed(() => store.jobs.filter((job) => {
  if (job.phase === 'READY' || pausedDraftSourceIds.value.includes(job.sourceId)) return false
  if (!sourceRevisions.value.has(job.sourceId)) return false
  const revision = sourceRevisions.value.get(job.sourceId)
  return !revision || !job.ingestionRevision || job.ingestionRevision === revision
}))
const serverProcessingSources = computed(() => sourceStore.sources
  .filter((source) => !source.deletedAt && source.type === 'FILE' && source.ingestionStatus && source.ingestionStatus !== 'READY')
  .filter((source) => !jobs.value.some((job) => job.sourceId === source.id) && !pausedDraftSourceIds.value.includes(source.id)))
const sourceActionErrors = ref<Partial<Record<string, string | Message>>>({})
const sourceActionResults = ref<Record<string, Message>>({})
const resumingSourceIds = ref<Set<string>>(new Set())
const resumeStages = ref<Record<string, 'sync' | 'schedule'>>({})
let resumeScopeGeneration = 0
let isComponentUnmounted = false
const retryingSourceIds = ref<Set<string>>(new Set())
const retryingJobIds = ref<Set<string>>(new Set())
const resumingDraftIds = ref<Set<string>>(new Set())
const cancellingJobIds = ref<Set<string>>(new Set())
const copyFeedback = ref<Partial<Record<string, 'copied' | 'failed'>>>({})
const resetCenterTransientState = () => {
  resumeScopeGeneration += 1
  sourceActionErrors.value = {}
  sourceActionResults.value = {}
  resumingSourceIds.value = new Set()
  retryingSourceIds.value = new Set()
  retryingJobIds.value = new Set()
  resumingDraftIds.value = new Set()
  cancellingJobIds.value = new Set()
  resumeStages.value = {}
  copyFeedback.value = {}
}
const captureQueueScope = () => {
  const scopeGeneration = resumeScopeGeneration
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const sessionId = authStore.sessionId
  const loginGeneration = authStore.loginGeneration
  const authenticated = authStore.isAuthenticated
  return () => !isComponentUnmounted
    && scopeGeneration === resumeScopeGeneration
    && authStore.isAuthenticated === authenticated
    && authStore.user?.id === userId
    && authStore.serverDeviceId === serverDeviceId
    && authStore.sessionId === sessionId
    && authStore.loginGeneration === loginGeneration
}
const jobViews = computed(() => new Map(store.jobs.map((job) => [job.jobId, formatOcrDiagnostics(job, t)])))

watch(
  () => [authStore.isAuthenticated, authStore.user?.id ?? '', authStore.serverDeviceId ?? '', authStore.sessionId ?? '', authStore.loginGeneration ?? 0],
  () => {
    resetCenterTransientState()
  },
  { flush: 'sync' },
)

const sourceName = (sourceId: string) => sourceStore.sources.find((source) => source.id === sourceId)?.name || t(messages.unnamed)
const sourceDetail = (source: SourceFileModel): string => {
  const progress = store.localOcrProgressBySource[source.id]
  return progress
    ? t(messages.ocrProgress, { current: progress.currentPage, total: progress.totalPages })
    : sourceDetailLabel(source.ingestionStatus)
}
const sourceActionError = (sourceId: string) => {
  const error = sourceActionErrors.value[sourceId]
  return typeof error === 'string' || error === undefined ? error : t(error)
}
const phaseLabel = (phase: string) => phaseMessages[phase] ? t(phaseMessages[phase]) : phase
const isActive = (phase: string) => !['READY', 'FAILED_LOCAL', 'FAILED_SERVER'].includes(phase)
const isRetryable = (phase: string) => ['FAILED_LOCAL', 'FAILED_SERVER', 'PAUSED_NETWORK'].includes(phase)
const viewFor = (job: typeof jobs.value[number]): OcrDiagnosticsView => jobViews.value.get(job.jobId) || formatOcrDiagnostics(job, t)
const groupedRows = (rows: OcrDiagnosticsView['rows']) => {
  const groups: { name: string; rows: OcrDiagnosticsView['rows'] }[] = []
  const groupMap = new Map<string, OcrDiagnosticsView['rows']>()
  for (const row of rows) {
    const groupName = row.group || '其他'
    if (!groupMap.has(groupName)) {
      const arr: OcrDiagnosticsView['rows'] = []
      groupMap.set(groupName, arr)
      groups.push({ name: groupName, rows: arr })
    }
    groupMap.get(groupName)!.push(row)
  }
  return groups
}
const copyDiagnostics = async (job: typeof jobs.value[number]) => {
  const status = await copyOcrDiagnostics(formatOcrDiagnostics(job, t).clipboardText)
  copyFeedback.value = updateCopyFeedback(copyFeedback.value, job.jobId, status)
}
const refreshSources = async () => { await sourceStore.loadSources().catch(() => undefined) }

const centerPollKey = Symbol('document-processing-center')
const hasActiveQueueWork = computed(() =>
  store.hasPendingJobs
  || jobs.value.some((job) => isActive(job.phase))
  || serverProcessingSources.value.some((source) => source.ingestionStatus !== 'FAILED'),
)
const hasServerActiveQueueWork = computed(() =>
  serverProcessingSources.value.some((source) => source.ingestionStatus !== 'FAILED')
  || jobs.value.some((job) => job.phase === 'UPLOADING' || job.phase === 'SERVER_VALIDATING' || job.phase === 'SERVER_INDEXING'),
)
const syncCenterPolling = () => {
  store.setProcessingDotActive(centerPollKey, hasActiveQueueWork.value, hasServerActiveQueueWork.value)
}
let unsubscribeProjection: (() => void) | null = null

watch([hasActiveQueueWork, hasServerActiveQueueWork], () => {
  syncCenterPolling()
})
const resumeProgressLabel = (sourceId: string) => resumeStages.value[sourceId] === 'schedule'
  ? t(messages.starting)
  : t(messages.syncing)
const resumeResultMessage = (result: { status?: string; reason?: string }): Message => {
  if (result.status === 'READY' || result.status === 'LOCAL_READY' || result.reason === 'ALREADY_READY') return messages.complete
  if (result.status === 'WAITING_SERVER_REVISION') return messages.waitingRevision
  if (result.status === 'PAUSED_NETWORK') return messages.pausedNetwork
  if (result.status === 'FAILED_LOCAL') return messages.localFailed
  if (result.status === 'FAILED_SERVER') return messages.serverFailed
  if (result.reason === 'SOURCE_NOT_FOUND') return messages.sourceMissing
  if (result.reason === 'SOURCE_DELETED') return messages.sourceDeleted
  if (result.reason === 'NON_FILE_SOURCE') return messages.unsupported
  if (result.reason === 'FILE_SOURCE_NOT_READY_FOR_CLIENT') return messages.notReady
  if (result.reason === 'SOURCE_NOT_AWAITING_CLIENT') return messages.notAwaiting
  if (result.reason === 'SOURCE_ASSET_SHA_MISMATCH') return messages.shaMismatch
  if (result.reason === 'SOURCE_ASSET_SHA_INVALID') return messages.shaInvalid
  if (result.reason === 'DOCUMENT_CACHE_OWNERSHIP_MISMATCH') return messages.cacheOwnerMismatch
  if (result.reason === 'DOCUMENT_CACHE_CLEANUP_FAILED') return messages.cleanupFailed
  if (result.reason === 'DOCUMENT_CACHE_RECEIPT_UNAVAILABLE') return messages.receiptMissing
  return messages.notStarted
}
const refresh = async () => {
  await Promise.all([store.refresh().catch(() => undefined), refreshSources()])
}
const runGuardedJobAction = async (
  busySet: { value: Set<string> },
  id: string,
  action: () => Promise<unknown>,
  fallbackError: Message,
) => {
  if (busySet.value.has(id)) return
  const isCurrentAction = captureQueueScope()
  busySet.value = new Set(busySet.value).add(id)
  try {
    await action()
  } catch (error) {
    if (isCurrentAction()) {
      const detail = error instanceof Error && error.message.trim() ? error.message.trim() : t(fallbackError)
      ElMessage.error(detail)
    }
  } finally {
    if (isCurrentAction()) {
      const next = new Set(busySet.value)
      next.delete(id)
      busySet.value = next
      await refresh()
    }
  }
}
const retry = (jobId: string) => runGuardedJobAction(
  retryingJobIds,
  jobId,
  () => store.retry(jobId),
  { 'zh-CN': '重试解析任务失败，请稍后重试', en: 'Failed to retry processing job.', ja: '解析タスクの再試行に失敗しました' },
)
const resumeDraft = (sourceId: string) => runGuardedJobAction(
  resumingDraftIds,
  sourceId,
  () => store.resumePausedDraft(sourceId),
  { 'zh-CN': '继续处理失败，请稍后重试', en: 'Failed to resume processing.', ja: '処理の再開に失敗しました' },
)
const cancel = (jobId: string) => runGuardedJobAction(
  cancellingJobIds,
  jobId,
  () => store.cancel(jobId),
  { 'zh-CN': '取消解析任务失败，请稍后重试', en: 'Failed to cancel processing job.', ja: '解析タスクのキャンセルに失敗しました' },
)
const resumeSource = async (sourceId: string) => {
  if (resumingSourceIds.value.has(sourceId)) return
  const isCurrentAction = captureQueueScope()
  const { [sourceId]: _ignored, ...remaining } = sourceActionErrors.value
  sourceActionErrors.value = remaining
  const { [sourceId]: _oldResult, ...remainingResults } = sourceActionResults.value
  sourceActionResults.value = remainingResults
  resumingSourceIds.value = new Set(resumingSourceIds.value).add(sourceId)
  resumeStages.value = { ...resumeStages.value, [sourceId]: 'sync' }
  try {
    const result = await sourceStore.resumeDocumentProcessing(sourceId, (stage) => {
      if (!isCurrentAction()) return
      resumeStages.value = { ...resumeStages.value, [sourceId]: stage }
    })
    if (isCurrentAction()) {
      sourceActionResults.value = { ...sourceActionResults.value, [sourceId]: resumeResultMessage(result) }
    }
  } catch (error) {
    if (isCurrentAction()) {
      const stage = resumeStages.value[sourceId] ?? 'sync'
      sourceActionErrors.value = {
        ...sourceActionErrors.value,
        [sourceId]: resumeActionErrorMessage(error, stage),
      }
    }
  } finally {
    if (isCurrentAction()) {
      const pending = new Set(resumingSourceIds.value)
      pending.delete(sourceId)
      resumingSourceIds.value = pending
      const { [sourceId]: _stage, ...remainingStages } = resumeStages.value
      resumeStages.value = remainingStages
      await refresh()
    }
  }
}
const retrySource = async (sourceId: string) => {
  if (retryingSourceIds.value.has(sourceId)) return
  const isCurrentAction = captureQueueScope()
  const { [sourceId]: _ignored, ...remaining } = sourceActionErrors.value
  sourceActionErrors.value = remaining
  retryingSourceIds.value = new Set(retryingSourceIds.value).add(sourceId)
  try {
    await sourceStore.retrySourceProcessing(sourceId)
  } catch (error) {
    if (isCurrentAction()) {
      sourceActionErrors.value = {
        ...sourceActionErrors.value,
        [sourceId]: error instanceof Error ? error.message : String(error),
      }
    }
  } finally {
    if (isCurrentAction()) {
      const next = new Set(retryingSourceIds.value)
      next.delete(sourceId)
      retryingSourceIds.value = next
      await refresh()
    }
  }
}

onMounted(() => {
  void refresh()
  syncCenterPolling()
  unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      resetCenterTransientState()
    }
  })
})
onUnmounted(() => {
  isComponentUnmounted = true
  unsubscribeProjection?.()
  unsubscribeProjection = null
  store.setProcessingDotActive(centerPollKey, false, false)
})
</script>

<style scoped>
.processing-center { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; padding: 20px; border: 1px solid var(--card-border-subtle, #ECEAE4); border-radius: 14px; background: var(--surface-card, #FFFFFF); box-shadow: 0 1px 3px rgba(0, 0, 0, 0.025); }
.processing-center-heading { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-width: 0; }
.processing-center h3 { margin: 0; font-size: 14.5px; font-weight: 600; color: var(--ink-primary, #2C2E2B); }
.processing-refresh, .processing-actions button { border: 1px solid var(--card-border-subtle, #ECEAE4); border-radius: 8px; padding: 4px 10px; background: var(--surface-card, #FFFFFF); color: var(--ink-secondary, #5C5B56); cursor: pointer; font-family: inherit; font-size: 12px; font-weight: 500; transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease; white-space: nowrap; flex-shrink: 0; }
.processing-refresh:hover:not(:disabled), .processing-actions button:hover:not(:disabled) { border-color: rgba(107, 123, 92, 0.35); background: var(--surface-subtle, #F4F3EF); color: #6B7B5C; }
.processing-refresh:disabled, .processing-actions button:disabled { opacity: 0.45; cursor: not-allowed; }
.processing-empty { padding: 24px 0 6px; color: var(--ink-muted, #8A8882); font-size: 13px; text-align: center; }
.processing-center.is-headless .processing-empty { padding: 14px 0 8px; }
.processing-list { display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; min-width: 0; gap: 10px; margin-top: 14px; }
.processing-center.is-headless .processing-list { margin-top: 0; }
.processing-item { box-sizing: border-box; width: 100%; min-width: 0; max-width: 100%; padding: 12px 14px; border-radius: 10px; background: var(--surface-subtle, #F4F3EF); border: 1px solid var(--hairline-divider, #F2F1EC); }
.processing-item-main, .processing-item-meta { display: flex; align-items: center; justify-content: space-between; gap: 10px; min-width: 0; width: 100%; }
.processing-item-main strong { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink-primary, #2C2E2B); font-size: 13px; font-weight: 600; }
.processing-phase { display: inline-flex; align-items: center; padding: 2px 8px; border-radius: 9999px; font-size: 11px; font-weight: 500; white-space: nowrap; flex-shrink: 0; background: rgba(217, 119, 6, 0.1); color: #B45309; }
.processing-item-meta { margin-top: 7px; color: var(--ink-muted, #8A8882); font-size: 12px; }
.processing-item-meta > span, .processing-error { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.processing-error { color: #dc2626; white-space: normal; word-break: break-word; }
.processing-actions { display: flex; gap: 6px; flex-shrink: 0; }
.processing-actions button.danger { color: #b4534d; }
.processing-warning { margin-top: 8px; color: #9b742e; font-size: 11.5px; }
.processing-diagnostics { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--hairline-divider, #F2F1EC); color: var(--ink-secondary, #5C5B56); font-size: 11.5px; max-height: 220px; overflow-y: auto; overflow-x: hidden; min-width: 0; max-width: 100%; }
.processing-diagnostics summary { cursor: pointer; color: var(--ink-secondary, #5C5B56); margin-bottom: 4px; }
.diagnostic-group h4 { margin: 8px 0 4px 0; color: #9b742e; font-size: 11px; font-weight: 500; }
.diagnostic-group dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; margin: 4px 0 8px 0; }
.diagnostic-group dt { color: var(--ink-muted, #8A8882); }
.diagnostic-group dd { margin: 0; color: var(--ink-primary, #2C2E2B); overflow-wrap: anywhere; }
.processing-diagnostics > button { margin-top: 4px; border: 1px solid var(--card-border-subtle, #ECEAE4); border-radius: 7px; padding: 3px 8px; background: transparent; color: var(--ink-secondary, #5C5B56); cursor: pointer; font-family: inherit; font-size: 11px; }

html.dark .processing-center {
  background: #22211F;
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.22);
}
html.dark .processing-center h3,
html.dark .processing-item-main strong,
html.dark .diagnostic-group dd {
  color: #ECEAE4;
}
html.dark .processing-item {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.06);
}
html.dark .processing-phase {
  background: rgba(245, 158, 11, 0.14);
  color: #FBBF24;
}
html.dark .processing-refresh,
html.dark .processing-actions button {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.1);
  color: #C4C1B8;
}
html.dark .processing-refresh:hover:not(:disabled),
html.dark .processing-actions button:hover:not(:disabled) {
  border-color: #8B9A6E;
  color: #FFFFFF;
}
html.dark .processing-error,
html.dark .processing-actions button.danger {
  color: #F87171;
  border-color: rgba(248, 113, 113, 0.28);
}
html.dark .processing-warning,
html.dark .diagnostic-group h4 {
  color: #FBBF24;
}
html.dark .processing-diagnostics {
  border-top-color: rgba(255, 255, 255, 0.08);
  color: #C4C1B8;
}
</style>
