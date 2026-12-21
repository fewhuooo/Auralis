<template>
  <header v-if="centerView !== 'note'" class="center-status-bar">
    <div class="status-left">
      <span v-if="centerView === 'preview' && selectedFile" class="status-file">
        <IconFileText :size="14" :stroke-width="1.6" class="status-icon" /> {{ selectedFile.name }}
      </span>
      <span v-else-if="centerView === 'blocks'" class="status-file">
        <IconNotes :size="14" :stroke-width="1.6" class="status-icon" /> {{ t(messages.blocksCount, { count: subjectBlocksCount }) }}
      </span>
      <span v-else-if="centerView === 'review'" class="status-file">{{ t(messages.reviewFor, { name: activeSubjectName }) }}</span>
      <span v-else-if="centerView === 'stats'" class="status-file">{{ t(messages.statsFor, { name: activeSubjectName }) }}</span>
      <span v-else class="status-file">{{ activeSubjectName }}</span>
    </div>
    <div class="status-right">
      <div v-if="centerView === 'preview' && selectedFile" class="preview-status-controls" :aria-label="t(messages.previewControls)">
        <div class="preview-control-group preview-zoom-controls" :aria-label="t(messages.zoomControls)">
          <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.zoomOut)" @click="emit('zoomOut')">−</button>
          <span class="preview-zoom-value" aria-live="polite">{{ previewZoomLabel }}</span>
          <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.zoomIn)" @click="emit('zoomIn')">＋</button>
          <button type="button" class="preview-status-button preview-status-button-wide" :title="t(messages.resetZoom)" @click="emit('resetZoom')">{{ t(messages.reset) }}</button>
          <button type="button" class="preview-status-button preview-status-button-wide" :title="t({ 'zh-CN': '适应宽度', en: 'Fit width', ja: '幅に合わせる' })" @click="emit('fitWidth')">{{ t({ 'zh-CN': '适宽', en: 'Fit W', ja: '幅' }) }}</button>
          <button type="button" class="preview-status-button preview-status-button-wide" :title="t({ 'zh-CN': '适应整页', en: 'Fit page', ja: 'ページ全体' })" @click="emit('fitPage')">{{ t({ 'zh-CN': '整页', en: 'Fit P', ja: '全体' }) }}</button>
        </div>
        <div class="preview-control-group preview-rotation-controls" :aria-label="t(messages.rotationControls)">
          <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.rotateLeft)" :aria-label="t(messages.rotateLeft)" @click="emit('rotateLeft')">
            <IconArrowBackUp :size="14" :stroke-width="1.9" aria-hidden="true" />
          </button>
          <span class="preview-rotation-value" aria-live="polite">{{ previewRotation }}°</span>
          <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.rotateRight)" :aria-label="t(messages.rotateRight)" @click="emit('rotateRight')">
            <IconArrowForwardUp :size="14" :stroke-width="1.9" aria-hidden="true" />
          </button>
        </div>
      </div>
      <button
        v-if="centerView === 'preview' && selectedFile && selectedFile.ingestionStatus === 'READY'"
        type="button"
        class="preview-status-button preview-status-button-wide"
        :title="t(messages.openMaterialNoteWithOverview)"
        @click="emit('openFileAiNote', selectedFile.id)"
      >{{ t(messages.materialNote) }}</button>
      <span class="status-page" v-if="centerView === 'preview'">{{ t(messages.filePreview) }}</span>
    </div>
  </header>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { IconArrowBackUp, IconArrowForwardUp, IconFileText, IconNotes } from '@tabler/icons-vue'
import type { SourceFileModel } from '@/services/domainMappers'
import { messages } from '../workspaceMessages'

defineProps<{
  centerView: 'blocks' | 'preview' | 'note' | 'overview' | 'review' | 'stats'
  activeSubjectName: string
  subjectBlocksCount: number
  selectedFile: SourceFileModel | null
  previewZoomLabel: string
  previewRotation: number
}>()

const emit = defineEmits<{
  zoomOut: []
  zoomIn: []
  resetZoom: []
  fitWidth: []
  fitPage: []
  rotateLeft: []
  rotateRight: []
  openFileAiNote: [fileId: string]
}>()
</script>

<style scoped>
.center-status-bar {
  height: 48px;
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 24px;
  border-bottom: 1px solid var(--hairline-divider);
  background: var(--surface-card);
  position: relative;
  z-index: 2;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.02);
}

.status-left, .status-right { display: flex; align-items: center; gap: 10px; }
.status-left { min-width: 0; flex: 1; }
.status-right { flex: none; }
.status-file { font-size: calc(13.5px + var(--ui-font-size-adjustment)); font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
.status-left .status-file { min-width: 0; }
.status-icon { color: var(--text-muted); opacity: 0.7; }
.status-page { font-size: 12px; color: var(--text-muted); }

.preview-status-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.preview-control-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 5px;
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--radius-full, 9999px);
  background: var(--surface-subtle);
  box-shadow: none;
}

html.dark .preview-control-group {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
  box-shadow: none;
}

.preview-status-button {
  min-width: 28px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-full, 9999px);
  color: var(--text-secondary);
  background: transparent;
  box-shadow: none;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: all 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

.preview-status-button:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.16);
  color: var(--color-primary-accent, #8B9A6E);
  transform: translateY(-0.5px);
}

.preview-status-button:active:not(:disabled) {
  transform: scale(0.94);
}

.preview-status-button:focus-visible { outline: 2px solid var(--color-primary-accent, #8B9A6E); outline-offset: 2px; }

.preview-status-button:disabled {
  cursor: not-allowed;
  border-color: transparent;
  color: var(--text-muted);
  background: transparent;
  box-shadow: none;
  opacity: 0.5;
}

.preview-status-button-wide {
  min-width: 42px;
  color: var(--color-primary-accent, #8B9A6E);
}
.preview-status-button-wide:hover:not(:disabled) {
  color: #76855B;
  background: rgba(139, 154, 110, 0.18);
}
.preview-status-button-icon { width: 30px; padding: 0; }
.preview-zoom-value,
.preview-rotation-value {
  min-width: 42px;
  color: var(--text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 28px;
  text-align: center;
}
.preview-rotation-controls { display: inline-flex; align-items: center; gap: 4px; }
.preview-rotation-value { min-width: 34px; color: var(--text-secondary); }
</style>
