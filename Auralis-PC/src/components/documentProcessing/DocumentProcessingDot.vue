<template>
  <span
    v-if="visible"
    :class="['processing-dot', { 'processing-dot--error': failed }]"
    :title="label"
    role="status"
    aria-label="文件解析状态"
  ></span>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, watch } from 'vue'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import { sourceDetailLabel } from '@/utils/documentProcessingStatus'

const props = defineProps<{ sourceId: string }>()
const store = useDocumentProcessingStore()
const sourceStore = useSourceStore()
const source = computed(() => sourceStore.sources.find((item) => item.id === props.sourceId && !item.deletedAt))
const job = computed(() => {
  if (!source.value) return undefined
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
  if (phase === 'FAILED_LOCAL') return '本地解析失败，请前往个人中心重试'
  if (phase === 'FAILED_SERVER') return '服务端索引失败，请前往个人中心重试'
  if (phase === 'OCR_RUNNING') return '正在 OCR 识别'
  if (phase === 'EXTRACTING') return '正在解析文本'
  if (phase === 'UPLOADING' || phase === 'SERVER_INDEXING' || phase === 'SERVER_VALIDATING') return '正在上传并建立索引'
  if (phase === 'PAUSED_NETWORK') return '等待网络恢复'
  if (phase && phase !== 'READY') return '正在解析文件'
  if (isPausedDraft.value) return '解析暂停中，可前往文件队列继续'

  if (sourcePhase.value) {
    const sharedLabel = sourceDetailLabel(sourcePhase.value)
    if (sourcePhase.value === 'FAILED' && source.value?.safeErrorDetail) return source.value.safeErrorDetail
    return sharedLabel
  }
  return '正在解析文件'
})

let pollTimer: ReturnType<typeof setInterval> | null = null

const startPollingIfNeeded = () => {
  if (visible.value && !failed.value) {
    if (!pollTimer) {
      pollTimer = setInterval(async () => {
        if (!visible.value || failed.value) {
          if (pollTimer) {
            clearInterval(pollTimer)
            pollTimer = null
          }
          return
        }
        await store.refresh().catch(() => undefined)
        if (sourcePhase.value && sourcePhase.value !== 'READY') {
          await sourceStore.loadSources().catch(() => undefined)
        }
      }, 2500)
    }
  } else if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
}

watch([visible, failed], () => {
  startPollingIfNeeded()
})

onMounted(() => {
  startPollingIfNeeded()
})

onUnmounted(() => {
  if (pollTimer) {
    clearInterval(pollTimer)
    pollTimer = null
  }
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
