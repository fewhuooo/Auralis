<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { ElButton } from 'element-plus'
import { t } from '@/i18n'
import { useAssetStore } from '@/store/useAssetStore'
import { useAuthStore } from '@/store/useAuthStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import type { SourceFileModel } from '@/services/domainMappers'
import { isSafeExternalHttpUrl } from '@/utils/externalLink'
import { getPreviewSourceIdentity, resolveFileCapability } from '@/utils/filePreview'
import FileViewerRenderer from '@/components/preview/FileViewerRenderer.vue'
import UnsupportedPreview from '@/components/preview/UnsupportedPreview.vue'
import { PreviewRequestGate } from '@/components/preview/PreviewRequestGate'
import type { FileViewerZoomState } from '@file-viewer/vue3-full'

const props = withDefaults(defineProps<{
  file: Pick<SourceFileModel, 'id' | 'name' | 'assetId' | 'fileType'>
  compact?: boolean
  bare?: boolean
}>(), {
  compact: false,
  bare: false,
})

const emit = defineEmits<{
  (event: 'close'): void
  (event: 'download'): void
  (event: 'preview-error', message: string): void
  (event: 'control-ready', ready: boolean): void
  (event: 'page-change', page: number, total: number): void
  (event: 'zoom-change', state: FileViewerZoomState): void
  (event: 'rotation-change', rotation: number): void
  (event: 'text-selected', text: string): void
}>()

const assetStore = useAssetStore()
const authStore = useAuthStore()
const previewFile = ref<File | null>(null)
const downloadableFile = ref<File | null>(null)
const originalName = ref('')
const signedUrl = ref<string | null>(null)
const isLoading = ref(false)
const isRendererLoading = ref(false)
const errorMessage = ref<string | null>(null)
const previewRequests = new PreviewRequestGate()
let activePreviewAbort: AbortController | null = null
let activeLocalCleanup: (() => void) | null = null
const activeDownloadObjectUrls = new Set<string>()

const rendererRef = ref<InstanceType<typeof FileViewerRenderer> | null>(null)
const currentPage = ref(1)
const totalPages = ref(1)
const pageInput = ref('1')
const zoomLabel = ref('100%')
const isRendererReady = ref(false)
const pendingRendererActions: Array<(renderer: InstanceType<typeof FileViewerRenderer>) => Promise<unknown> | unknown> = []

const capability = computed(() => resolveFileCapability({ name: originalName.value }))
const canPreview = computed(() => capability.value.renderer === 'file-viewer')
const canDownloadOriginal = computed(() => Boolean(previewFile.value || downloadableFile.value || signedUrl.value))

function readableError(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return t({ 'zh-CN': '文件预览加载失败', en: 'Failed to load file preview', ja: 'ファイルプレビューの読み込みに失敗しました' })
}

function scheduleDownloadUrlRevoke(url: string, delayMs: number): void {
  activeDownloadObjectUrls.add(url)
  window.setTimeout(() => {
    if (activeDownloadObjectUrls.delete(url)) {
      URL.revokeObjectURL(url)
    }
  }, delayMs)
}

function cleanupActiveInput(): void {
  activeLocalCleanup?.()
  activeLocalCleanup = null
}

function resetPreviewView(): void {
  previewFile.value = null
  downloadableFile.value = null
  originalName.value = ''
  signedUrl.value = null
  isLoading.value = false
  isRendererLoading.value = false
  errorMessage.value = null
  currentPage.value = 1
  totalPages.value = 1
  pageInput.value = '1'
  zoomLabel.value = '100%'
  isRendererReady.value = false
  pendingRendererActions.splice(0)
  emit('control-ready', false)
  emit('page-change', 1, 1)
}

async function loadPreview(): Promise<void> {
  const requestId = previewRequests.begin()
  activePreviewAbort?.abort()
  activePreviewAbort = null
  cleanupActiveInput()
  resetPreviewView()
  if (authStore.isAuthenticated === false || !authStore.user?.id || !authStore.serverDeviceId) return

  const assetId = props.file.assetId
  if (!assetId) {
    errorMessage.value = t({ 'zh-CN': '该资料没有可用的文件资产', en: 'No file asset is available for this material', ja: 'この資料に利用可能なファイルがありません' })
    emit('preview-error', errorMessage.value)
    return
  }

  let abort: AbortController | null = null
  isLoading.value = true
  try {
    const localInput = await assetStore.resolveLocalFile(assetId, { allowCloudFallbackOnCorruption: true })
    if (!previewRequests.isCurrent(requestId)) {
      localInput?.cleanup()
      return
    }
    if (localInput) {
      activeLocalCleanup = localInput.cleanup
      originalName.value = localInput.file.name
      downloadableFile.value = localInput.file
      if (canPreview.value) previewFile.value = localInput.file
      return
    }

    await new Promise<void>(resolve => window.setTimeout(resolve, 80))
    if (!previewRequests.isCurrent(requestId)) return
    abort = new AbortController()
    activePreviewAbort = abort
    const download = await assetStore.downloadAssetInfo(assetId, undefined, { signal: abort.signal })
    if (!previewRequests.isCurrent(requestId)) return
    originalName.value = download.originalName
    const url = isSafeExternalHttpUrl(download.url)
    if (!url) {
      throw new Error(t({ 'zh-CN': '无效的文件下载地址', en: 'Invalid file download URL', ja: '無効なファイルダウンロードURLです' }))
    }
    signedUrl.value = url
    if (!canPreview.value) return
    const response = await fetch(url, { signal: abort.signal })
    if (!response.ok) {
      throw new Error(t({ 'zh-CN': '文件下载失败（{status}）', en: 'File download failed ({status})', ja: 'ファイルのダウンロードに失敗しました（{status}）' }, { status: response.status }))
    }
    const blob = await response.blob()
    if (!previewRequests.isCurrent(requestId)) return
    const fetchedFile = new File([blob], download.originalName, { type: download.mimeType })
    downloadableFile.value = fetchedFile
    previewFile.value = fetchedFile
  } catch (error) {
    if (!previewRequests.isCurrent(requestId) || abort?.signal.aborted) return
    if (error instanceof DOMException && error.name === 'AbortError') return
    if ((error as { code?: string } | null)?.code === 'ERR_CANCELED') return
    errorMessage.value = readableError(error)
    emit('preview-error', errorMessage.value)
  } finally {
    if (previewRequests.isCurrent(requestId)) isLoading.value = false
    if (previewRequests.isCurrent(requestId)) activePreviewAbort = null
  }
}

const unsubscribeProjection = subscribeProjectionChange((change) => {
  if (change.origin === 'reset') {
    void loadPreview()
  }
})

onUnmounted(() => {
  unsubscribeProjection()
  previewRequests.invalidate()
  activePreviewAbort?.abort()
  activePreviewAbort = null
  cleanupActiveInput()
})

function downloadOriginal(): void {
  const localFile = previewFile.value ?? downloadableFile.value
  const objectUrl = localFile ? URL.createObjectURL(localFile) : null
  const href = objectUrl || (signedUrl.value ? isSafeExternalHttpUrl(signedUrl.value) : null)
  if (!href) return
  if (objectUrl) {
    scheduleDownloadUrlRevoke(objectUrl, 60_000)
  }
  const link = document.createElement('a')
  link.href = href
  link.download = originalName.value || props.file.name
  link.rel = 'noopener'
  if (!objectUrl) {
    link.target = '_blank'
  }
  link.click()
  emit('download')
}

function retry(): void {
  if (isLoading.value) return
  void loadPreview()
}

function handlePageChange(page: number, total: number): void {
  currentPage.value = page
  totalPages.value = Math.max(1, total)
  pageInput.value = String(page)
  emit('page-change', page, total)
}

function commitPageInput(): void {
  const parsed = Number.parseInt(pageInput.value, 10)
  if (!Number.isFinite(parsed)) {
    pageInput.value = String(currentPage.value)
    return
  }
  const clamped = Math.min(Math.max(1, totalPages.value), Math.max(1, parsed))
  pageInput.value = String(clamped)
  void runRendererAction(renderer => renderer.goToPage(clamped))
}

function handleZoomChange(state: FileViewerZoomState): void {
  zoomLabel.value = state.label || `${Math.round(state.scale * 100)}%`
  emit('zoom-change', state)
}

function handleRotationChange(rotation: number): void {
  emit('rotation-change', rotation)
}

function runRendererAction(action: (renderer: InstanceType<typeof FileViewerRenderer>) => Promise<unknown> | unknown): Promise<unknown> {
  if (!rendererRef.value) {
    pendingRendererActions.push(action)
    return Promise.resolve(null)
  }
  return Promise.resolve(action(rendererRef.value))
}

async function flushRendererActions(): Promise<void> {
  if (!rendererRef.value || pendingRendererActions.length === 0) return
  const actions = pendingRendererActions.splice(0)
  for (const action of actions) {
    if (!rendererRef.value) break
    await action(rendererRef.value)
  }
}

function handleRendererLoadStart(): void {
  isRendererLoading.value = true
  isRendererReady.value = false
  emit('control-ready', false)
}

async function handleRendererLoadComplete(file: File): Promise<void> {
  if (previewFile.value !== file) return
  isRendererLoading.value = false
  isRendererReady.value = true
  emit('control-ready', true)
  await flushRendererActions()
}

function handleRendererLoadError(file: File, message: string): void {
  if (previewFile.value !== file) return
  handleRendererUnloadComplete()
  errorMessage.value = message
  emit('preview-error', message)
}

function handleRendererUnloadComplete(): void {
  isRendererLoading.value = false
  isRendererReady.value = false
  pendingRendererActions.splice(0)
  emit('control-ready', false)
}

function handleSelection(): void {
  const text = typeof window !== 'undefined' ? window.getSelection()?.toString().trim().slice(0, 4000) || '' : ''
  if (text) emit('text-selected', text)
}

defineExpose({
  zoomIn: () => runRendererAction(renderer => renderer.zoomIn()),
  zoomOut: () => runRendererAction(renderer => renderer.zoomOut()),
  resetZoom: () => runRendererAction(renderer => renderer.resetZoom()),
  fitWidth: () => runRendererAction(renderer => renderer.fitWidth()),
  fitPage: () => runRendererAction(renderer => renderer.fitPage()),
  rotateLeft: () => runRendererAction(renderer => renderer.rotateLeft()),
  rotateRight: () => runRendererAction(renderer => renderer.rotateRight()),
  goToPage: (page: number) => runRendererAction(renderer => renderer.goToPage(page)),
  prevPage: () => runRendererAction(renderer => renderer.prevPage()),
  nextPage: () => runRendererAction(renderer => renderer.nextPage()),
  downloadOriginal,
})

watch(
  [
    () => getPreviewSourceIdentity(props.file),
    () => authStore.isAuthenticated,
    () => authStore.loginGeneration,
    () => authStore.user?.id,
    () => authStore.serverDeviceId,
  ],
  () => { void loadPreview() },
  { immediate: true },
)
</script>

<template>
  <section class="file-preview" :class="{ 'is-compact': compact, 'is-bare': bare }" :aria-label="t({ 'zh-CN': '文件预览', en: 'File preview', ja: 'ファイルプレビュー' })">
    <header v-if="!bare" class="file-preview-header">
      <div class="file-preview-header-top">
        <div class="file-preview-title-wrap">
          <h3 class="file-preview-title" :title="file.name">{{ file.name }}</h3>
        </div>
        <div class="file-preview-header-slot">
          <slot name="header-actions" />
          <ElButton v-if="compact" text size="small" @click="emit('close')">{{ t({ 'zh-CN': '关闭', en: 'Close', ja: '閉じる' }) }}</ElButton>
        </div>
      </div>
      <div v-if="(previewFile && canPreview) || errorMessage" class="file-preview-actions">
        <div v-if="previewFile && canPreview" class="file-preview-tool-group">
          <button type="button" class="preview-mini-btn" :title="t({ 'zh-CN': '缩小', en: 'Zoom out', ja: '縮小' })" @click="runRendererAction(renderer => renderer.zoomOut())">−</button>
          <span class="preview-zoom-pill">{{ zoomLabel }}</span>
          <button type="button" class="preview-mini-btn" :title="t({ 'zh-CN': '放大', en: 'Zoom in', ja: '拡大' })" @click="runRendererAction(renderer => renderer.zoomIn())">+</button>
          <button type="button" class="preview-mini-btn preview-text-btn" :title="t({ 'zh-CN': '适应宽度', en: 'Fit width', ja: '幅に合わせる' })" @click="runRendererAction(renderer => renderer.fitWidth())">{{ t({ 'zh-CN': '适宽', en: 'Fit W', ja: '幅' }) }}</button>
          <button type="button" class="preview-mini-btn preview-text-btn" :title="t({ 'zh-CN': '适应整页', en: 'Fit page', ja: 'ページ全体' })" @click="runRendererAction(renderer => renderer.fitPage())">{{ t({ 'zh-CN': '整页', en: 'Page', ja: '全体' }) }}</button>
          <button type="button" class="preview-mini-btn" :title="t({ 'zh-CN': '向左旋转', en: 'Rotate left', ja: '左に回転' })" @click="runRendererAction(renderer => renderer.rotateLeft())">↺</button>
          <button type="button" class="preview-mini-btn" :title="t({ 'zh-CN': '向右旋转', en: 'Rotate right', ja: '右に回転' })" @click="runRendererAction(renderer => renderer.rotateRight())">↻</button>
        </div>
        <div v-if="errorMessage" class="file-preview-tool-group">
          <button type="button" class="preview-mini-btn preview-text-btn" @click="retry">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</button>
        </div>
      </div>
    </header>

    <div class="file-preview-body" :aria-busy="isLoading || isRendererLoading" @mouseup="handleSelection" @keyup="handleSelection">
      <div v-if="isLoading" class="file-preview-state" role="status">
        <span class="file-preview-spinner" aria-hidden="true"></span>
        <span>{{ t({ 'zh-CN': '正在准备预览…', en: 'Preparing preview…', ja: 'プレビューを準備中…' }) }}</span>
      </div>

      <div v-else-if="errorMessage" class="file-preview-state is-error" role="alert">
        <strong>{{ errorMessage }}</strong>
        <ElButton v-if="bare && file.assetId" text size="small" @click="retry">{{ t({ 'zh-CN': '重试', en: 'Retry', ja: '再試行' }) }}</ElButton>
        <span v-if="!bare && signedUrl">{{ t({ 'zh-CN': '可以重试，或下载原文件查看。', en: 'You can retry or download the original file.', ja: '再試行するか、元のファイルをダウンロードしてご確認ください。' }) }}</span>
      </div>

      <UnsupportedPreview
        v-else-if="!canPreview"
        :can-download="canDownloadOriginal"
        @download="downloadOriginal"
      />

      <div v-else-if="previewFile" class="file-preview-renderer-shell">
        <FileViewerRenderer
          ref="rendererRef"
          :file="previewFile"
          :capability="capability"
          @load-start="handleRendererLoadStart"
          @load-complete="handleRendererLoadComplete"
          @load-error="handleRendererLoadError"
          @unload-complete="handleRendererUnloadComplete"
          @zoom-change="handleZoomChange"
          @rotation-change="handleRotationChange"
          @page-change="handlePageChange"
        />
      </div>
    </div>

    <footer v-if="previewFile && canPreview && !bare" class="file-preview-footer">
      <button type="button" class="preview-mini-btn preview-text-btn" :disabled="currentPage <= 1" @click="runRendererAction(renderer => renderer.prevPage())">{{ t({ 'zh-CN': '上一页', en: 'Prev', ja: '前へ' }) }}</button>
      <label class="file-preview-page-count">
        <input
          v-model="pageInput"
          type="text"
          inputmode="numeric"
          class="preview-page-input"
          :aria-label="t({ 'zh-CN': '跳转页码', en: 'Go to page', ja: 'ページ移動' })"
          @keydown.enter.prevent="commitPageInput"
          @blur="commitPageInput"
        />
        <span>/ {{ totalPages }}</span>
      </label>
      <button type="button" class="preview-mini-btn preview-text-btn" :disabled="currentPage >= totalPages" @click="runRendererAction(renderer => renderer.nextPage())">{{ t({ 'zh-CN': '下一页', en: 'Next', ja: '次へ' }) }}</button>
    </footer>
  </section>
</template>

<style scoped>
.file-preview {
  display: flex;
  min-height: 0;
  height: 100%;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  box-sizing: border-box;
  background: var(--surface-card, #FFFFFF);
}

.file-preview.is-compact {
  min-height: 420px;
}

.file-preview.is-bare {
  flex: 1;
  min-height: 0;
  border: none;
  border-radius: 0;
  padding: 0;
  background: transparent;
}

.file-preview.is-bare .file-preview-body {
  height: 100%;
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-sizing: border-box;
  padding: 12px 16px;
  background: var(--color-bg-primary, #F7F2EB);
}

.file-preview.is-bare .file-preview-renderer-shell {
  flex: 1;
  height: auto;
  min-height: 0;
  overflow: hidden;
  border-radius: 10px;
  border: 1px solid var(--border-subtle);
  background: var(--color-bg-tertiary, #FAF7F2);
}

.file-preview.is-bare :deep(.unsupported-preview) {
  flex: 1;
  width: 100%;
  height: 100%;
}

.file-preview-header {
  display: flex;
  flex-direction: column;
  gap: 8px;
  flex: none;
}

.file-preview-header-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 0;
}

.file-preview-title-wrap {
  min-width: 0;
  flex: 1;
}

.file-preview-title {
  margin: 0;
  overflow: hidden;
  color: var(--ink-primary, #2C2E2B);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-preview-header-slot {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.file-preview-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 5px 8px;
  border-radius: 8px;
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  background: var(--surface-subtle, #F4F3EF);
}

.file-preview-tool-group {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.preview-mini-btn {
  height: 24px;
  min-width: 24px;
  padding: 0 5px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-secondary, #5C5B56);
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  white-space: nowrap;
  transition: background-color 0.14s ease, color 0.14s ease;
}
.preview-mini-btn:hover:not(:disabled) {
  background: var(--surface-card, #FFFFFF);
  color: var(--olive-accent, #6B7B5C);
}
.preview-mini-btn:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.preview-text-btn {
  padding: 0 7px;
  font-size: 11.5px;
}

.preview-zoom-pill {
  min-width: 40px;
  text-align: center;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--ink-primary, #2C2E2B);
}

.file-preview-body {
  position: relative;
  min-height: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  background: transparent;
}

.file-preview-renderer-shell {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 360px;
  background: var(--color-bg-tertiary, #FAF7F2);
  border-radius: 10px;
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  overflow: hidden;
}

.file-preview-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  flex: 1;
  width: 100%;
  height: 100%;
  min-height: 320px;
  gap: 12px;
  color: var(--ink-secondary, #5C5B56);
  font-size: 13px;
  text-align: center;
}

.file-preview-state.is-error {
  color: #dc2626;
}

.file-preview-state.is-error > span {
  color: var(--ink-muted, #8A8882);
}

.file-preview-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid rgba(139, 154, 110, 0.25);
  border-top-color: var(--olive-accent, #6B7B5C);
  border-radius: 50%;
  animation: file-preview-spin 0.8s linear infinite;
}

@keyframes file-preview-spin {
  to { transform: rotate(360deg); }
}

.file-preview-footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 10px;
  padding-top: 2px;
}

.file-preview-page-count {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--ink-secondary, #5C5B56);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.preview-page-input {
  width: 38px;
  height: 22px;
  padding: 0 4px;
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  border-radius: 6px;
  background: var(--surface-subtle, #F4F3EF);
  color: var(--ink-primary, #2C2E2B);
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  text-align: center;
  outline: none;
}
.preview-page-input:focus {
  border-color: var(--olive-accent, #6B7B5C);
  background: var(--surface-card, #FFFFFF);
}

html.dark .file-preview {
  background: #22211F;
}
html.dark .file-preview-title {
  color: #ECEAE4;
}
html.dark .file-preview-actions {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.08);
}
html.dark .preview-mini-btn {
  color: #C4C1B8;
}
html.dark .preview-mini-btn:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.08);
  color: #8B9A6E;
}
html.dark .preview-zoom-pill,
html.dark .file-preview-page-count {
  color: #ECEAE4;
}
html.dark .file-preview-renderer-shell {
  border-color: rgba(255, 255, 255, 0.08);
  background: #1B1B19;
}
html.dark .preview-page-input {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.1);
  color: #ECEAE4;
}
</style>
