<template>
  <Transition name="drawer-slide">
    <aside
      v-if="(previewFile && previewSource) || previewNote"
      class="preview-drawer"
      :aria-label="previewNote ? t({ 'zh-CN': '笔记预览', en: 'Note preview', ja: 'ノートプレビュー' }) : t({ 'zh-CN': '文件预览', en: 'File preview', ja: 'ファイルプレビュー' })"
    >
      <FilePreview
        v-if="previewFile && previewSource"
        :file="previewFile"
        :bare="false"
        @close="emit('close')"
      >
        <template #header-actions>
          <button
            type="button"
            class="drawer-workspace-btn"
            @click="emit('openFileInWorkspace', previewSource)"
          >
            <span>{{ t({ 'zh-CN': '在工作区打开 →', en: 'Open in workspace →', ja: 'ワークスペースで開く →' }) }}</span>
          </button>
          <button
            type="button"
            class="drawer-close-btn"
            :aria-label="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
            :title="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
            @click="emit('close')"
          >
            <IconX :size="15" :stroke-width="2.1" />
          </button>
        </template>
      </FilePreview>

      <section v-else-if="previewNote" class="note-preview-panel">
        <header class="note-preview-header">
          <div class="note-preview-title-wrap">
            <span class="note-kind-chip">{{ formatNoteKindLabel(previewNote) }}</span>
            <h3 class="note-preview-title" :title="previewNote.title">{{ previewNote.title }}</h3>
          </div>
          <div class="note-preview-actions">
            <button
              type="button"
              class="drawer-workspace-btn"
              @click="emit('openNoteInWorkspace', previewNote)"
            >
              <span>{{ t({ 'zh-CN': '在工作区打开 →', en: 'Open in workspace →', ja: 'ワークスペースで開く →' }) }}</span>
            </button>
            <button
              type="button"
              class="drawer-close-btn"
              :aria-label="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
              :title="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
              @click="emit('close')"
            >
              <IconX :size="15" :stroke-width="2.1" />
            </button>
          </div>
        </header>
        <div class="note-preview-body">
          <article
            v-if="previewNote.contentMarkdown.trim()"
            class="note-markdown-body markdown-body"
            v-html="renderedPreviewNoteHtml"
          />
          <div v-else class="note-preview-empty">
            {{ t({ 'zh-CN': '暂无笔记正文内容，点击右上角「在工作区打开 →」即可开始撰写。', en: 'No note content yet. Select "Open in workspace →" to start writing.', ja: 'まだ本文がありません。右上の「ワークスペースで開く →」から書き始められます。' }) }}
          </div>
        </div>
      </section>
    </aside>
  </Transition>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { IconX } from '@tabler/icons-vue'
import FilePreview from '@/components/FilePreview.vue'
import { formatNoteKindLabel } from '../assetFormatters'
import type { NoteItemModel, SourceFileModel } from '../assetTypes'

interface PreviewFileModel {
  id: string
  name: string
  fileType: string
  assetId: SourceFileModel['assetId']
  subjectId: string
  ingestionStatus: SourceFileModel['ingestionStatus']
  version: SourceFileModel['version']
  updatedAt: SourceFileModel['updatedAt']
  fileSize: SourceFileModel['fileSize']
}

defineProps<{
  previewFile: PreviewFileModel | null
  previewSource: SourceFileModel | null
  previewNote: NoteItemModel | null
  renderedPreviewNoteHtml: string
}>()

const emit = defineEmits<{
  close: []
  openFileInWorkspace: [file: SourceFileModel]
  openNoteInWorkspace: [note: NoteItemModel]
}>()
</script>

<style scoped>
.preview-drawer {
  width: clamp(460px, 46vw, 720px);
  flex: none;
  height: 100%;
  min-height: 0;
  background: var(--asset-surface);
  border-left: 1px solid var(--asset-border);
  box-shadow: -8px 0 24px rgba(17, 17, 15, 0.06);
  display: flex;
  flex-direction: column;
  z-index: 15;
}

html.dark .preview-drawer {
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.35);
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  transform: translateX(24px);
  opacity: 0;
}

.note-preview-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--asset-surface);
}

.note-preview-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--asset-border);
  flex: none;
}

.note-preview-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.note-kind-chip {
  flex: none;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--asset-accent-soft);
  color: var(--asset-accent);
  font-size: 11px;
  font-weight: 600;
}

.note-preview-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--asset-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-preview-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.note-preview-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 28px;
  background: #FAF9F6;
  user-select: text;
}

html.dark .note-preview-body {
  background: #1C1C1A;
}

.note-markdown-body {
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--asset-text);
}

.note-markdown-body :deep(h1),
.note-markdown-body :deep(h2),
.note-markdown-body :deep(h3),
.note-markdown-body :deep(h4) {
  color: var(--asset-text);
  margin: 1.15em 0 0.45em;
  line-height: 1.35;
}

.note-markdown-body :deep(h1:first-child),
.note-markdown-body :deep(h2:first-child),
.note-markdown-body :deep(p:first-child) {
  margin-top: 0;
}

.note-markdown-body :deep(p),
.note-markdown-body :deep(ul),
.note-markdown-body :deep(ol) {
  margin: 0.6em 0;
}

.note-markdown-body :deep(ul),
.note-markdown-body :deep(ol) {
  padding-left: 20px;
}

.note-markdown-body :deep(blockquote) {
  margin: 0.8em 0;
  padding: 6px 12px;
  border-left: 3px solid var(--asset-accent);
  background: var(--asset-accent-soft);
  border-radius: 0 8px 8px 0;
  color: var(--asset-text-muted);
}

.note-markdown-body :deep(pre) {
  padding: 12px 14px;
  border-radius: 10px;
  overflow-x: auto;
  background: rgba(17, 17, 15, 0.05);
}

html.dark .note-markdown-body :deep(pre) {
  background: rgba(255, 255, 255, 0.06);
}

.note-markdown-body :deep(code) {
  font-size: 0.9em;
}

.note-preview-empty {
  padding: 40px 12px;
  text-align: center;
  color: var(--asset-text-muted);
  font-size: 13px;
}

@media (max-width: 960px) {
  .preview-drawer {
    position: absolute;
    inset: 0;
    width: 100%;
  }
}
</style>
