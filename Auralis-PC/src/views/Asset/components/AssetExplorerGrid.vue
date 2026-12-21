<template>
  <main class="asset-stage" @click.self="emit('stageBackgroundClick')">
    <!-- Medium-Icon Grid Explorer -->
    <div class="grid-scroll" @click.self="emit('stageBackgroundClick')">
      <div
        v-if="visibleSubjectFolders.length === 0 && displayedItems.length === 0"
        class="empty-stage"
        @click.self="emit('stageBackgroundClick')"
      >
        <div class="empty-icon-box" aria-hidden="true">
          <IconFolderOpen :size="30" :stroke-width="1.5" />
        </div>
        <p class="empty-title">{{ emptyStateTitle }}</p>
        <p class="empty-hint">{{ emptyStateHint }}</p>
        <div class="empty-actions">
          <button
            v-if="searchQuery.trim()"
            type="button"
            class="secondary-btn"
            @click="emit('clearSearch')"
          >
            {{ t({ 'zh-CN': '清除搜索条件', en: 'Clear search', ja: '検索をクリア' }) }}
          </button>
          <button
            type="button"
            class="import-btn"
            :disabled="isUploading"
            @click="emit('openImport')"
          >
            <IconPlus :size="14" :stroke-width="2.2" />
            <span>{{ t({ 'zh-CN': '导入资料文件', en: 'Import file', ja: '資料を取り込む' }) }}</span>
          </button>
        </div>
      </div>

      <div
        v-else
        class="tile-grid"
        @click.self="emit('stageBackgroundClick')"
      >
        <!-- Subject folders in Root directory -->
        <div
          v-for="subject in visibleSubjectFolders"
          :key="`folder-${subject.id}`"
          class="explorer-tile folder-tile"
          :class="{
            'is-selected': selectedFolderId === subject.id,
            'is-drop-target': dragOverSubjectId === subject.id,
          }"
          tabindex="0"
          @click.stop="emit('selectFolder', subject.id)"
          @dblclick.stop="emit('enterSubject', subject.id)"
          @contextmenu.prevent.stop="emit('openFolderContextMenu', $event, subject)"
          @keydown.enter.prevent="emit('enterSubject', subject.id)"
          @dragover.prevent="emit('subjectDragOver', $event, subject.id)"
          @dragleave="emit('subjectDragLeave', subject.id)"
          @drop.prevent.stop="emit('dropOnSubject', $event, subject.id)"
        >
          <div class="tile-glyph-wrap">
            <svg class="folder-svg" viewBox="0 0 64 56" fill="none" aria-hidden="true">
              <path
                d="M6 12C6 8.68629 8.68629 6 12 6H23.5147C25.106 6 26.6321 6.63214 27.7574 7.75736L31 11H52C55.3137 11 58 13.6863 58 17V44C58 47.3137 55.3137 50 52 50H12C8.68629 50 6 47.3137 6 44V12Z"
                fill="#DFC48C"
              />
              <path
                d="M6 18C6 15.7909 7.79086 14 10 14H54C56.2091 14 58 15.7909 58 18V44C58 47.3137 55.3137 50 52 50H12C8.68629 50 6 47.3137 6 44V18Z"
                fill="#E9D3A4"
              />
            </svg>
          </div>
          <div class="tile-title" :title="subject.name">{{ subject.name }}</div>
          <div class="tile-meta">{{ formatFolderMeta(subject.id) }}</div>
        </div>

        <!-- Source files and MD notes in medium-icon cards -->
        <div
          v-for="item in displayedItems"
          :key="item.key"
          class="explorer-tile file-tile"
          :class="{
            'is-selected': selectedItemKeySet.has(item.key),
            'is-previewing': activePreviewKey === item.key,
            'is-dragging': draggingItemKeySet.has(item.key),
          }"
          tabindex="0"
          :draggable="item.kind === 'file' || item.note.noteKind === 'STANDALONE'"
          @click.stop="emit('itemClick', $event, item)"
          @dblclick.stop="emit('openItemPreview', item)"
          @contextmenu.prevent.stop="emit('openItemContextMenu', $event, item)"
          @keydown.enter.prevent="emit('openItemPreview', item)"
          @dragstart="emit('itemDragStart', $event, item)"
          @dragend="emit('itemDragEnd')"
        >
          <div class="tile-glyph-wrap">
            <svg
              class="doc-svg"
              :class="item.kind === 'note' ? 'tone-md' : `tone-${resolveIconTone(item.file)}`"
              viewBox="0 0 56 64"
              fill="none"
              aria-hidden="true"
            >
              <path
                d="M10 6C10 3.79086 11.7909 2 14 2H36L48 14V56C48 58.2091 46.2091 60 44 60H14C11.7909 60 10 58.2091 10 56V6Z"
                class="doc-body"
              />
              <path d="M36 2L48 14H40C37.7909 14 36 12.2091 36 10V2Z" class="doc-fold" />
              <rect x="16" y="25" width="24" height="3" rx="1.5" class="doc-line" />
              <rect x="16" y="32" width="18" height="3" rx="1.5" class="doc-line" />
              <rect x="15" y="41" width="26" height="12" rx="4" class="doc-badge" />
              <text
                x="28"
                y="49.5"
                text-anchor="middle"
                class="doc-ext-label"
              >
                {{ item.kind === 'note' ? 'MD' : formatExtBadge(item.file) }}
              </text>
            </svg>

            <!-- Non-READY status dot/badge only for file sources -->
            <template v-if="item.kind === 'file'">
              <span
                v-if="getIngestionStateKind(item.file) === 'processing'"
                class="status-dot is-processing"
                :title="getIngestionTooltip(item.file)"
              />
              <span
                v-else-if="getIngestionStateKind(item.file) === 'failed'"
                class="status-dot is-failed"
                :title="getIngestionTooltip(item.file)"
              >
                !
              </span>
            </template>
          </div>

          <div class="tile-title" :title="item.title">{{ item.title }}</div>
          <div class="tile-meta" :title="formatExplorerItemMeta(item)">
            {{ formatExplorerItemMeta(item) }}
          </div>
        </div>
      </div>
    </div>

    <!-- External OS Drag-Drop Overlay -->
    <div v-if="isExternalDragOver" class="drop-overlay" aria-hidden="true">
      <div class="drop-overlay-card">
        <IconUpload :size="26" :stroke-width="1.8" />
        <p class="drop-overlay-title">{{ t({ 'zh-CN': '松开即可导入资料', en: 'Drop files to import', ja: 'ドロップして資料を取り込む' }) }}</p>
        <p class="drop-overlay-sub">
          {{
            activeNav.kind === 'subject' && currentSubject
              ? t({ 'zh-CN': '将按顺序确认导入到「{subject}」', en: 'Files will be imported sequentially to "{subject}"', ja: '「{subject}」へ順に取り込みます' }, { subject: currentSubject.name })
              : t({ 'zh-CN': '支持多文件队列逐个确认学科与名称', en: 'Confirm subject and file name sequentially for multiple files', ja: '複数ファイルを順番に科目と名前を確認して取り込めます' })
          }}
        </p>
      </div>
    </div>
  </main>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { IconFolderOpen, IconPlus, IconUpload } from '@tabler/icons-vue'
import { formatExtBadge, resolveIconTone } from '../assetFormatters'
import type {
  ExplorerItem,
  NavState,
  SourceFileModel,
  SubjectModel,
} from '../assetTypes'

defineProps<{
  activeNav: NavState
  currentSubject: SubjectModel | null
  searchQuery: string
  isUploading: boolean
  isExternalDragOver: boolean
  visibleSubjectFolders: SubjectModel[]
  displayedItems: ExplorerItem[]
  selectedFolderId: string | null
  dragOverSubjectId: string | null
  selectedItemKeySet: Set<string>
  activePreviewKey: string | null
  draggingItemKeySet: Set<string>
  emptyStateTitle: string
  emptyStateHint: string
  formatFolderMeta: (subjectId: string) => string
  formatExplorerItemMeta: (item: ExplorerItem) => string
  getIngestionStateKind: (file: SourceFileModel) => 'processing' | 'failed' | null
  getIngestionTooltip: (file: SourceFileModel) => string
}>()

const emit = defineEmits<{
  stageBackgroundClick: []
  clearSearch: []
  openImport: []
  selectFolder: [subjectId: string]
  enterSubject: [subjectId: string]
  openFolderContextMenu: [event: MouseEvent, subject: SubjectModel]
  subjectDragOver: [event: DragEvent, subjectId: string]
  subjectDragLeave: [subjectId: string]
  dropOnSubject: [event: DragEvent, subjectId: string]
  itemClick: [event: MouseEvent, item: ExplorerItem]
  openItemPreview: [item: ExplorerItem]
  openItemContextMenu: [event: MouseEvent, item: ExplorerItem]
  itemDragStart: [event: DragEvent, item: ExplorerItem]
  itemDragEnd: []
}>()
</script>

<style scoped>
.asset-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  background: #FAF9F6;
}

html.dark .asset-stage {
  background: #1C1C1A;
}

.grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 36px;
}

.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(116px, 126px));
  gap: 10px 12px;
  align-content: start;
}

.explorer-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 8px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  outline: none;
  transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}

.explorer-tile:hover {
  background: var(--asset-hover);
}

.explorer-tile.is-selected,
.explorer-tile.is-previewing {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent-ring);
}

.explorer-tile.is-drop-target {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent);
  box-shadow: 0 0 0 2px var(--asset-accent-soft);
}

.explorer-tile.is-dragging {
  opacity: 0.45;
}

.tile-glyph-wrap {
  position: relative;
  width: 60px;
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
}

.folder-svg {
  width: 58px;
  height: 50px;
}

.doc-svg {
  width: 50px;
  height: 56px;
}

.doc-body {
  fill: #FAF9F6;
  stroke: rgba(17, 17, 15, 0.12);
  stroke-width: 1.4;
}

html.dark .doc-body {
  fill: #2B2A27;
  stroke: rgba(255, 255, 255, 0.12);
}

.doc-fold {
  fill: #E6E3DB;
}

html.dark .doc-fold {
  fill: #3A3935;
}

.doc-line {
  fill: rgba(17, 17, 15, 0.14);
}

html.dark .doc-line {
  fill: rgba(255, 255, 255, 0.16);
}

.tone-pdf .doc-badge { fill: #C85A4A; }
.tone-ppt .doc-badge { fill: #C87D32; }
.tone-doc .doc-badge { fill: #4A729E; }
.tone-md .doc-badge { fill: #5E7559; }
.tone-other .doc-badge { fill: #7A7974; }

.doc-ext-label {
  fill: #FFFFFF;
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
}

.status-dot {
  position: absolute;
  top: 2px;
  right: 2px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.status-dot.is-processing {
  width: 10px;
  height: 10px;
  background: #D97706;
  box-shadow: 0 0 0 2px var(--asset-surface);
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.status-dot.is-failed {
  width: 16px;
  height: 16px;
  background: #B91C1C;
  color: #FFFFFF;
  font-size: 10.5px;
  font-weight: 700;
  box-shadow: 0 0 0 2px var(--asset-surface);
}

@keyframes pulse-dot {
  0%, 100% {
    transform: scale(1);
    opacity: 0.95;
  }
  50% {
    transform: scale(1.22);
    opacity: 0.65;
  }
}

.tile-title {
  width: 100%;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.38;
  text-align: center;
  color: var(--asset-text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  min-height: 34px;
}

.tile-meta {
  width: 100%;
  margin-top: 4px;
  font-size: 11px;
  color: var(--asset-text-muted);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

.empty-stage {
  min-height: 360px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 36px 20px;
}

.empty-icon-box {
  width: 60px;
  height: 60px;
  border-radius: 16px;
  background: var(--asset-surface);
  border: 1px solid var(--asset-border);
  color: var(--asset-text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.empty-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--asset-text);
}

.empty-hint {
  margin: 6px 0 18px;
  font-size: 12.5px;
  color: var(--asset-text-muted);
}

.empty-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.drop-overlay {
  position: absolute;
  inset: 14px;
  z-index: 20;
  border-radius: 14px;
  border: 2px dashed var(--asset-accent);
  background: rgba(247, 246, 243, 0.88);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

html.dark .drop-overlay {
  background: rgba(24, 24, 22, 0.88);
}

.drop-overlay-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--asset-accent);
  text-align: center;
}

.drop-overlay-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--asset-text);
}

.drop-overlay-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--asset-text-muted);
}

@media (max-width: 960px) {
  .grid-scroll {
    padding: 14px;
  }

  .tile-grid {
    grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
    gap: 10px;
  }
}
</style>
