<script setup lang="ts">
import { nextTick, onUnmounted, ref } from 'vue'
import { FileViewer as BaseFileViewer } from '@file-viewer/vue3'
import { withFullViewerOptions } from '@file-viewer/vue3-full'
import type { FileViewerDocumentAnchor, FileViewerDocumentChunk, FileViewerExpose } from '@file-viewer/vue3'
import type { BackgroundParserHostHandle } from '@/services/documentParser/fileViewerBridge'

const activeFile = ref<File | null>(null)
const viewerRef = ref<FileViewerExpose | null>(null)
const hostRoot = ref<HTMLElement | null>(null)
const loadError = ref<Error | null>(null)
const loaded = ref(false)
let loadResolve: (() => void) | null = null
let loadReject: ((error: Error) => void) | null = null
let prepareGeneration = 0
let activeWaitCleanup: (() => void) | null = null
const OFFICE_LOAD_TIMEOUT_MS = 30_000
const VIEWER_ERROR_SELECTOR = '.error-panel, .error-card, [part~="error-state"]'

function cleanupPendingWait(): void {
  const cleanup = activeWaitCleanup
  activeWaitCleanup = null
  cleanup?.()
}

function readRenderedError(root: HTMLElement | null): Error | null {
  const errorElement = root?.querySelector(VIEWER_ERROR_SELECTOR)
  if (!errorElement) return null
  const detail = (errorElement.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 180)
  return new Error(detail ? `OFFICE_DOCUMENT_LOAD_FAILED: ${detail}` : 'OFFICE_DOCUMENT_LOAD_FAILED')
}

const viewerOptions = withFullViewerOptions({
  styleIsolation: 'none' as const,
  theme: 'light' as const,
  toolbar: false,
  fit: {
    mode: 'width' as const,
    resize: 'until-interaction' as const,
  },
  pdf: {
    toolbar: false,
    navigation: false,
  },
})

function settlePendingLoadWithError(error: Error): void {
  cleanupPendingWait()
  const pendingReject = loadReject
  loadResolve = null
  loadReject = null
  pendingReject?.(error)
}

function rejectLoad(error: Error): void {
  loadError.value = error
  viewerRef.value?.destroy()
  activeFile.value = null
  loaded.value = false
  settlePendingLoadWithError(error)
}

function handleLoadStart(): void {
  loaded.value = false
  loadError.value = null
}

function handleLoadComplete(): void {
  cleanupPendingWait()
  loaded.value = true
  loadResolve?.()
  loadResolve = null
  loadReject = null
}

function handleUnloadComplete(): void {
  loaded.value = false
}

async function prepare(file: File, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw new Error('DOCUMENT_CANCELLED')
  const gen = ++prepareGeneration
  settlePendingLoadWithError(new Error('BackgroundParserHost superseded'))
  if (activeFile.value) {
    viewerRef.value?.destroy()
    activeFile.value = null
    await nextTick()
    if (gen !== prepareGeneration) throw new Error('BackgroundParserHost disposed')
    if (signal?.aborted) throw new Error('DOCUMENT_CANCELLED')
  }
  loadError.value = null
  loaded.value = false
  activeFile.value = file
  await nextTick()
  if (gen !== prepareGeneration) throw new Error('BackgroundParserHost disposed')
  if (signal?.aborted) {
    viewerRef.value?.destroy()
    activeFile.value = null
    loaded.value = false
    throw new Error('DOCUMENT_CANCELLED')
  }
  if (!viewerRef.value) throw new Error('BackgroundParserHost viewer is unavailable')
  if (loadError.value) throw loadError.value
  const initialError = readRenderedError(hostRoot.value)
  if (initialError) {
    rejectLoad(initialError)
    throw initialError
  }
  await new Promise<void>((resolve, reject) => {
    if (gen !== prepareGeneration) {
      reject(new Error('BackgroundParserHost disposed'))
      return
    }
    if (loaded.value) {
      resolve()
      return
    }
    if (loadError.value) {
      reject(loadError.value)
      return
    }
    let observer: MutationObserver | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    const onAbort = () => {
      if (gen === prepareGeneration) rejectLoad(new Error('DOCUMENT_CANCELLED'))
    }
    activeWaitCleanup = () => {
      if (timer !== null) clearTimeout(timer)
      observer?.disconnect()
      signal?.removeEventListener('abort', onAbort)
    }
    loadResolve = resolve
    loadReject = reject
    timer = setTimeout(() => {
      if (gen === prepareGeneration) rejectLoad(new Error('OFFICE_DOCUMENT_LOAD_TIMEOUT'))
    }, OFFICE_LOAD_TIMEOUT_MS)
    if (signal) {
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    if (hostRoot.value && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (gen !== prepareGeneration) return
        const mutatedError = readRenderedError(hostRoot.value)
        if (mutatedError) rejectLoad(mutatedError)
      })
      observer.observe(hostRoot.value, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      })
    }
  })
  if (loadError.value) throw loadError.value
}

function extractChunks(): FileViewerDocumentChunk[] {
  if (!viewerRef.value || !loaded.value) return []
  return viewerRef.value.getDocumentTextChunks()
}

async function extractAnchors(): Promise<FileViewerDocumentAnchor[]> {
  if (!viewerRef.value || !loaded.value) return []
  return viewerRef.value.collectDocumentAnchors()
}

async function renderPageBitmap(pageNumber: number): Promise<Blob> {
  if (!viewerRef.value || !loaded.value) throw new Error('OFFICE_TEXT_UNAVAILABLE')
  await viewerRef.value.applyViewState({ page: pageNumber }, { source: 'api', action: 'page-change' })
  await nextTick()
  const canvases = Array.from(hostRoot.value?.querySelectorAll('canvas') || [])
  const canvas = canvases.find((candidate) => candidate.width > 0 && candidate.height > 0)
  if (!canvas) throw new Error('OFFICE_TEXT_UNAVAILABLE')
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob)
      else reject(new Error('OFFICE_TEXT_UNAVAILABLE'))
    }, 'image/png')
  })
}

function getPageCount(): number {
  const pageCount = viewerRef.value?.getViewState()?.pageCount
  return typeof pageCount === 'number' && Number.isFinite(pageCount) ? pageCount : 0
}

function dispose(): void {
  prepareGeneration += 1
  settlePendingLoadWithError(new Error('BackgroundParserHost disposed'))
  viewerRef.value?.destroy()
  viewerRef.value = null
  activeFile.value = null
  loaded.value = false
}

onUnmounted(() => {
  dispose()
})

const parserHost: BackgroundParserHostHandle = {
  prepare,
  extractChunks,
  extractAnchors,
  renderPageBitmap,
  getPageCount,
  dispose,
}

defineExpose<BackgroundParserHostHandle>(parserHost)
</script>

<template>
  <div
    ref="hostRoot"
    class="background-parser-host"
    aria-hidden="true"
    data-testid="background-parser-host"
  >
    <BaseFileViewer
      v-if="activeFile"
      ref="viewerRef"
      :file="activeFile"
      :options="viewerOptions"
      @load-start="handleLoadStart"
      @load-complete="handleLoadComplete"
      @unload-complete="handleUnloadComplete"
    />
  </div>
</template>

<style scoped>
.background-parser-host {
  position: fixed;
  left: -10000px;
  top: 0;
  width: 1024px;
  height: 768px;
  overflow: hidden;
  opacity: 0;
  pointer-events: none;
  contain: strict;
  z-index: -1;
}
</style>
