<template>
  <div
    :ref="bindWrapperElement"
    class="preview-pane-wrapper"
    @mouseup="emit('updateSelection')"
    @keyup="emit('updateSelection')"
    @scroll.passive="emit('updateSelection')"
  >
    <div v-if="selectedFile.ingestionStatus === 'FAILED'" class="file-processing-alert-banner">
      <div class="file-processing-alert-text">
        <span class="file-processing-alert-badge">{{ t(messages.processingFailed) }}</span>
        <span class="file-processing-alert-msg">{{ selectedFile.safeErrorDetail || t(messages.processingIncomplete) }}</span>
      </div>
      <button
        type="button"
        class="file-processing-alert-btn"
        :disabled="retryingSourceId === selectedFile.id"
        @click="emit('retryProcessing', selectedFile.id)"
      >
        {{ retryingSourceId === selectedFile.id ? t(messages.retrying) : t(messages.retryProcessing) }}
      </button>
    </div>

    <FilePreview
      :ref="bindFilePreviewInstance"
      :file="selectedFile"
      :bare="true"
      @preview-error="emit('previewError', $event)"
      @control-ready="emit('controlReady', $event)"
      @zoom-change="emit('zoomChange', $event)"
      @rotation-change="emit('rotationChange', $event)"
      @page-change="(page, total) => emit('pageChange', page, total)"
      @text-selected="emit('textSelected', $event)"
    />

    <footer class="preview-page-footer" :aria-label="t(messages.documentPages)">
      <button type="button" class="preview-page-button" :disabled="previewPage <= 1" @click="emit('prevPage')">{{ t(messages.previousPage) }}</button>
      <label class="preview-page-count">
        <input
          :value="previewPageInput"
          type="text"
          inputmode="numeric"
          class="preview-page-input"
          :aria-label="t(messages.documentPages)"
          @input="handlePageInput"
          @keydown.enter.prevent="emit('commitPageJump')"
          @blur="emit('commitPageJump')"
        />
        <span>/ {{ previewPageCount }}</span>
      </label>
      <button type="button" class="preview-page-button" :disabled="previewPage >= previewPageCount" @click="emit('nextPage')">{{ t(messages.nextPage) }}</button>
    </footer>
  </div>
</template>

<script setup lang="ts">
import type { ComponentPublicInstance } from 'vue'
import { t } from '@/i18n'
import FilePreview from '@/components/FilePreview.vue'
import type { SourceFileModel } from '@/services/domainMappers'
import { messages } from '../workspaceMessages'

type FilePreviewInstance = InstanceType<typeof FilePreview>

const props = defineProps<{
  selectedFile: SourceFileModel
  retryingSourceId: string | null
  previewPage: number
  previewPageCount: number
  previewPageInput: string
  bindPreviewPaneWrapper: (el: HTMLElement | null) => void
  bindFilePreview: (inst: FilePreviewInstance | null) => void
}>()

const emit = defineEmits<{
  updateSelection: []
  retryProcessing: [fileId: string]
  previewError: [message: string]
  controlReady: [ready: boolean]
  zoomChange: [state: { label?: string; scale: number }]
  rotationChange: [rotation: number]
  pageChange: [page: number, total: number]
  textSelected: [text: string]
  prevPage: []
  nextPage: []
  'update:previewPageInput': [value: string]
  commitPageJump: []
}>()

const bindWrapperElement = (el: Element | ComponentPublicInstance | null) => {
  props.bindPreviewPaneWrapper(el instanceof HTMLElement ? el : null)
}

const bindFilePreviewInstance = (inst: Element | ComponentPublicInstance | null) => {
  props.bindFilePreview(inst && !(inst instanceof Element) ? (inst as FilePreviewInstance) : null)
}

const handlePageInput = (event: Event) => {
  const target = event.target
  if (target instanceof HTMLInputElement) {
    emit('update:previewPageInput', target.value)
  }
}
</script>

<style scoped>
.preview-pane-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  position: relative;
}

/* ===== File Processing Alert Banner ===== */
.file-processing-alert-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  margin: 10px 16px 0 16px;
  border-radius: 8px;
  background: rgba(216, 92, 92, 0.08);
  border: 1px solid rgba(216, 92, 92, 0.22);
  color: var(--text-primary);
  font-size: 12px;
  flex-shrink: 0;
}
.file-processing-alert-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.file-processing-alert-badge {
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(216, 92, 92, 0.16);
  color: #c0392b;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}
.file-processing-alert-msg {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-processing-alert-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(216, 92, 92, 0.35);
  background: transparent;
  color: #c0392b;
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
  transition: all 0.2s ease;
}
.file-processing-alert-btn:hover:not(:disabled) {
  background: rgba(216, 92, 92, 0.12);
}
.file-processing-alert-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

.preview-page-footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 48px;
  padding: 6px 0;
  border-top: 1px solid var(--hairline-divider);
  background: var(--surface-card);
  position: relative;
  z-index: 2;
  box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.02);
}

.preview-page-button {
  min-width: 28px;
  height: 28px;
  padding: 0 14px;
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--radius-full, 9999px);
  color: var(--text-secondary);
  background: var(--surface-subtle);
  box-shadow: none;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: all 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

html.dark .preview-page-button {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
}

.preview-page-button:hover:not(:disabled) {
  border-color: var(--color-primary-accent, #8B9A6E);
  background: rgba(139, 154, 110, 0.14);
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.2);
  transform: translateY(-1px);
}

.preview-page-button:active:not(:disabled) {
  transform: scale(0.95);
}

.preview-page-button:focus-visible { outline: 2px solid var(--color-primary-accent, #8B9A6E); outline-offset: 2px; }

.preview-page-button:disabled {
  cursor: not-allowed;
  border-color: transparent;
  color: var(--text-muted);
  background: transparent;
  box-shadow: none;
  opacity: 0.5;
}

.preview-page-count {
  min-width: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
}

.preview-page-input {
  width: 42px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid rgba(17, 17, 15, 0.14);
  border-radius: 6px;
  background: rgba(247, 246, 243, 0.9);
  color: var(--text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}
.preview-page-input:focus {
  border-color: #6B7B5C;
  background: #FFFFFF;
}
html.dark .preview-page-input {
  border-color: rgba(255, 255, 255, 0.14);
  background: #2C2B28;
  color: #E5E5E0;
}
html.dark .preview-page-input:focus {
  border-color: #8DA17B;
  background: #22211F;
}
</style>
