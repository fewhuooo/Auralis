<template>
  <span
    v-if="visible"
    :class="['processing-dot', { 'processing-dot--error': failed }]"
    :title="label"
    role="status"
    :aria-label="t({ 'zh-CN': '文件解析状态', en: 'File processing status', ja: 'ファイル処理ステータス' })"
  ></span>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { t } from '@/i18n'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import { sourceDetailLabel } from '@/utils/documentProcessingStatus'

const props = defineProps<{ sourceId: string }>()
const store = useDocumentProcessingStore()
const sourceStore = useSourceStore()
const source = computed(() => sourceStore.sources.find((item) => item.id === props.sourceId && !item.deletedAt))
const job = computed(() => {
  if (!source.value || source.value.ingestionStatus === 'READY') return undefined
  const revision = source.value.ingestionRevision
  return store.jobs.find((item) => item.sourceId === props.sourceId
    && (!revision || !item.ingestionRevision || item.ingestionRevision === revision))
})
const sourcePhase = computed(() => (source.value?.type === 'FILE' ? source.value?.ingestionStatus : undefined))
const isPausedDraft = computed(() => store.pausedDraftSourceIds.includes(props.sourceId) && sourcePhase.value !== 'READY')
const visible = computed(() => Boolean(
  source.value && (
    isPausedDraft.value
    || (job.value && job.value.phase !== 'READY')
    || (sourcePhase.value && sourcePhase.value !== 'READY')
  ),
))
const failed = computed(() => Boolean(source.value)
  && (['FAILED_LOCAL', 'FAILED_SERVER'].includes(job.value?.phase || '') || sourcePhase.value === 'FAILED'))
const label = computed(() => {
  const phase = job.value?.phase
  if (phase === 'FAILED_LOCAL') return t({ 'zh-CN': '本地解析失败，请前往资料库处理队列重试', en: 'Local parsing failed. Retry in the Assets processing queue.', ja: 'ローカル解析に失敗しました。資料の処理キューから再試行してください' })
  if (phase === 'FAILED_SERVER') return t({ 'zh-CN': '服务端索引失败，请前往资料库处理队列重试', en: 'Server indexing failed. Retry in the Assets processing queue.', ja: 'サーバー索引作成に失敗しました。資料の処理キューから再試行してください' })
  if (phase === 'OCR_RUNNING') return t({ 'zh-CN': '正在 OCR 识别', en: 'Running OCR', ja: 'OCR 認識中' })
  if (phase === 'EXTRACTING') return t({ 'zh-CN': '正在解析文本', en: 'Extracting text', ja: 'テキスト抽出中' })
  if (phase === 'UPLOADING' || phase === 'SERVER_INDEXING' || phase === 'SERVER_VALIDATING') return t({ 'zh-CN': '正在上传并建立索引', en: 'Uploading and indexing', ja: 'アップロードと索引作成中' })
  if (phase === 'PAUSED_NETWORK') return t({ 'zh-CN': '等待网络恢复', en: 'Waiting for network', ja: 'ネットワーク復旧待ち' })
  if (phase && phase !== 'READY') return t({ 'zh-CN': '正在解析文件', en: 'Processing file', ja: 'ファイルを解析中' })
  if (isPausedDraft.value) return t({ 'zh-CN': '解析暂停中，可前往文件队列继续', en: 'Processing paused. Resume in the file queue.', ja: '解析が一時停止中です。ファイルキューから続行できます' })

  if (sourcePhase.value) {
    const sharedLabel = sourceDetailLabel(sourcePhase.value)
    if (sourcePhase.value === 'FAILED' && source.value?.safeErrorDetail) return source.value.safeErrorDetail
    return sharedLabel
  }
  return t({ 'zh-CN': '正在解析文件', en: 'Processing file', ja: 'ファイルを解析中' })
})

const dotInstanceKey = Symbol('document-processing-dot')

const syncPolling = () => {
  store.setProcessingDotActive(
    dotInstanceKey,
    visible.value && !failed.value,
    Boolean(sourcePhase.value && sourcePhase.value !== 'READY'),
  )
}

watch([visible, failed, sourcePhase], () => {
  syncPolling()
})

onMounted(() => {
  syncPolling()
})

onUnmounted(() => {
  store.setProcessingDotActive(dotInstanceKey, false, false)
})
</script>

<style scoped>
.processing-dot {
  display: inline-block;
  width: 7px;
  height: 7px;
  margin-left: 7px;
  border-radius: 50%;
  background: #d39b46;
  box-shadow: 0 0 0 3px rgba(211, 155, 70, 0.14);
  animation: processing-pulse 1.4s ease-in-out infinite;
  vertical-align: middle;
}

.processing-dot--error {
  background: #d85c5c;
  box-shadow: 0 0 0 3px rgba(216, 92, 92, 0.14);
  animation: none;
}

@keyframes processing-pulse {
  0%, 100% { opacity: .45; transform: scale(.9); }
  50% { opacity: 1; transform: scale(1); }
}
</style>
