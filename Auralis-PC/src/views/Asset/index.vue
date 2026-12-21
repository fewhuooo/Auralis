<template>
  <div
    class="asset-shell"
    :class="{ 'is-external-drag': isExternalDragOver }"
    @dragenter.prevent="handleStageDragEnter"
    @dragover.prevent="handleStageDragOver"
    @dragleave="handleStageDragLeave"
    @drop.prevent="handleStageDrop"
  >
    <AssetTopbar
      :active-nav="activeNav"
      :current-subject="currentSubject"
      :search-query="searchQuery"
      :sort-field="sortField"
      :sort-ascending="sortAscending"
      :show-sort-menu="showSortMenu"
      :active-sort-label="activeSortLabel"
      :is-uploading="isUploading"
      :bind-sort-dropdown="setSortDropdownRef"
      @navigate-all="navigateToAll"
      @update:search-query="searchQuery = $event"
      @toggle-sort-menu="showSortMenu = !showSortMenu"
      @select-sort-field="selectSortField"
      @toggle-sort-direction="sortAscending = !sortAscending"
      @open-import="openImportDialog()"
    />

    <!-- Main two-column explorer + right slide-over preview drawer -->
    <div class="asset-workspace">
      <AssetSidebar
        :active-nav="activeNav"
        :total-item-count="totalItemCount"
        :ordered-subjects="orderedSubjects"
        :subject-sort-stats="subjectSortStats"
        :drag-over-subject-id="dragOverSubjectId"
        :is-queue-drawer-open="isQueueDrawerOpen"
        :queue-stats="queueStats"
        :bind-queue-trigger="setQueueTriggerRef"
        @navigate-all="navigateToAll"
        @enter-subject="enterSubjectFolder"
        @open-folder-context-menu="openFolderContextMenu"
        @subject-drag-over="handleSubjectDragOver"
        @subject-drag-leave="handleSubjectDragLeave"
        @drop-on-subject="handleDropOnSubject"
        @toggle-queue-drawer="toggleQueueDrawer"
      />

      <AssetExplorerGrid
        :active-nav="activeNav"
        :current-subject="currentSubject"
        :search-query="searchQuery"
        :is-uploading="isUploading"
        :is-external-drag-over="isExternalDragOver"
        :visible-subject-folders="visibleSubjectFolders"
        :displayed-items="displayedItems"
        :selected-folder-id="selectedFolderId"
        :drag-over-subject-id="dragOverSubjectId"
        :selected-item-key-set="selectedItemKeySet"
        :active-preview-key="activePreviewKey"
        :dragging-item-key-set="draggingItemKeySet"
        :empty-state-title="emptyStateTitle"
        :empty-state-hint="emptyStateHint"
        :format-folder-meta="formatFolderMeta"
        :format-explorer-item-meta="formatExplorerItemMeta"
        :get-ingestion-state-kind="getIngestionStateKind"
        :get-ingestion-tooltip="getIngestionTooltip"
        @stage-background-click="handleStageBackgroundClick"
        @clear-search="searchQuery = ''"
        @open-import="openImportDialog()"
        @select-folder="selectFolderTile"
        @enter-subject="enterSubjectFolder"
        @open-folder-context-menu="openFolderContextMenu"
        @subject-drag-over="handleSubjectDragOver"
        @subject-drag-leave="handleSubjectDragLeave"
        @drop-on-subject="handleDropOnSubject"
        @item-click="handleItemClick"
        @open-item-preview="openItemPreview"
        @open-item-context-menu="openItemContextMenu"
        @item-drag-start="handleItemDragStart"
        @item-drag-end="handleItemDragEnd"
      />

      <AssetPreviewDrawer
        :preview-file="previewFile"
        :preview-source="previewSource"
        :preview-note="previewNote"
        :rendered-preview-note-html="renderedPreviewNoteHtml"
        @close="closePreviewDrawer"
        @open-file-in-workspace="openInWorkspace"
        @open-note-in-workspace="openNoteInWorkspace"
      />

      <AssetProcessingDrawer
        :is-queue-drawer-open="isQueueDrawerOpen"
        :is-refreshing-queue="isRefreshingQueue"
        :doc-loading="docStore.loading"
        :is-runtime-available="docStore.isRuntimeAvailable"
        :queue-stats="queueStats"
        :bind-queue-drawer="setQueueDrawerRef"
        @refresh="refreshQueueDrawer"
        @close="closeQueueDrawer"
      />
    </div>

    <AssetContextMenu
      :context-menu="contextMenu"
      :show-move-submenu="showMoveSubmenu"
      :submenu-flip-left="submenuFlipLeft"
      :is-exporting="isExporting"
      :is-moving="isMoving"
      :is-uploading="isUploading"
      :reparsing-source-ids="reparsingSourceIds"
      :can-reparse-file="canReparseFile"
      :get-movable-items="getMovableItems"
      :get-move-targets-for-items="getMoveTargetsForItems"
      :bind-context-menu="setContextMenuRef"
      @update:show-move-submenu="showMoveSubmenu = $event"
      @preview-file="runCtxPreview"
      @preview-note="runCtxPreviewNote"
      @open-file-workspace="runCtxOpenWorkspace"
      @open-note-workspace="runCtxOpenNoteWorkspace"
      @export-items="runCtxExportItems"
      @move-items="runCtxMoveItems"
      @rename="runCtxRename"
      @reparse="runCtxReparse"
      @request-delete="runCtxRequestDelete"
      @enter-folder="runCtxEnterFolder"
      @enter-subject-workspace="runCtxEnterSubjectWorkspace"
      @import-to-subject="runCtxImportToSubject"
    />

    <!-- Sequential 1/N Import Dialog -->
    <FileRegisterDialog
      v-model="showRegisterModal"
      :title="registerDialogTitle"
      :submit-text="registerDialogSubmitText"
      :default-subject-id="importDefaultSubjectId"
      :initial-file="activeImportFile"
      :allow-multiple="true"
      :is-uploading="isUploading"
      :upload-progress="uploadProgress"
      :upload-stage="uploadStatusText"
      :accepted-extensions="SUPPORTED_UPLOAD_EXTENSIONS"
      @submit="handleRegisterSubmit"
      @select-multiple="handleDialogSelectMultiple"
      @cancel="handleRegisterCancel"
    />

    <AssetActionModals
      :show-rename-modal="showRenameModal"
      :rename-target="renameTarget"
      :rename-draft="renameDraft"
      :is-renaming="isRenaming"
      :show-delete-modal="showDeleteModal"
      :delete-targets="deleteTargets"
      :is-deleting="isDeleting"
      :bind-rename-input="setRenameInputRef"
      @update:show-rename-modal="showRenameModal = $event"
      @update:rename-draft="renameDraft = $event"
      @submit-rename="submitRename"
      @update:show-delete-modal="showDeleteModal = $event"
      @confirm-delete="confirmDeleteItems"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { locale, t } from '@/i18n'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import { useAuthStore } from '@/store/useAuthStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useNoteStore } from '@/store/useNoteStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { SUPPORTED_UPLOAD_EXTENSIONS } from '@/utils/filePreview'
import { renderMarkdown } from '@/utils/markdown'
import { dedupeActiveSubjectSources } from '@/utils/statsMetrics'
import {
  compareExplorerItems,
  compareSubjects,
  estimateMarkdownBytes,
  formatExplorerItemMetaForNav,
  formatFolderMetaFromStats,
  formatNoteKindLabel,
  NOTE_TYPE_KEYWORDS,
  SORT_OPTIONS,
  wrapFileItem,
  wrapNoteItem,
} from './assetFormatters'
import type {
  ExplorerItem,
  NavState,
  NoteItemModel,
  PreviewTarget,
  SortField,
  SourceFileModel,
  SubjectModel,
  SubjectSortStats,
} from './assetTypes'
import { useAssetProcessingQueue } from './useAssetProcessingQueue'
import { useAssetImportQueue } from './useAssetImportQueue'
import { useAssetSelectionAndDnd } from './useAssetSelectionAndDnd'
import { useAssetActions } from './useAssetActions'
import AssetTopbar from './components/AssetTopbar.vue'
import AssetSidebar from './components/AssetSidebar.vue'
import AssetExplorerGrid from './components/AssetExplorerGrid.vue'
import AssetPreviewDrawer from './components/AssetPreviewDrawer.vue'
import AssetProcessingDrawer from './components/AssetProcessingDrawer.vue'
import AssetContextMenu from './components/AssetContextMenu.vue'
import AssetActionModals from './components/AssetActionModals.vue'
import './assetShared.css'

const router = useRouter()
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const sourceStore = useSourceStore()
const noteStore = useNoteStore()
const docStore = useDocumentProcessingStore()

const activeNav = ref<NavState>({ kind: 'all' })
const searchQuery = ref('')
const sortField = ref<SortField>('updated')
const sortAscending = ref(false)
const showSortMenu = ref(false)
const previewTarget = ref<PreviewTarget | null>(null)

const sortDropdownRef = ref<HTMLElement | null>(null)
const isComponentMounted = ref(true)
const subjectsHydrated = ref(false)
let unsubscribeAssetProjection: (() => void) | null = null
let localResetEpoch = 0

const getLocalResetEpoch = () => localResetEpoch
const isScopeActive = (generation: unknown, resetEpoch: number) =>
  isComponentMounted.value && authStore.loginGeneration === generation && localResetEpoch === resetEpoch

const orderedSubjects = computed(() => {
  return [...subjectStore.subjects].sort((a, b) => a.name.localeCompare(b.name, locale.value))
})

const subjectMap = computed(() => {
  const map = new Map<string, SubjectModel>()
  for (const subject of subjectStore.subjects) {
    map.set(subject.id, subject)
  }
  return map
})

const activeSources = computed(() => {
  return dedupeActiveSubjectSources(sourceStore.sources).filter(item => subjectMap.value.has(item.subjectId))
})

const activeNotes = computed(() => {
  return noteStore.notes.filter(item => !item.deletedAt && subjectMap.value.has(item.subjectId))
})

const sourceById = computed(() => {
  const map = new Map<string, SourceFileModel>()
  for (const item of activeSources.value) {
    map.set(item.id, item)
  }
  return map
})

const noteById = computed(() => {
  const map = new Map<string, NoteItemModel>()
  for (const item of activeNotes.value) {
    map.set(item.id, item)
  }
  return map
})

const totalItemCount = computed(() => activeSources.value.length + activeNotes.value.length)

const subjectSortStats = computed(() => {
  const stats = new Map<string, SubjectSortStats>()
  for (const source of activeSources.value) {
    const prev = stats.get(source.subjectId) || { fileCount: 0, noteCount: 0, totalCount: 0, totalSizeBytes: 0, latestUpdatedMs: 0 }
    const updatedMs = Date.parse(source.updatedAt || source.createdAt || '') || 0
    stats.set(source.subjectId, {
      fileCount: prev.fileCount + 1,
      noteCount: prev.noteCount,
      totalCount: prev.totalCount + 1,
      totalSizeBytes: prev.totalSizeBytes + (source.fileSize ?? 0),
      latestUpdatedMs: Math.max(prev.latestUpdatedMs, updatedMs),
    })
  }
  for (const note of activeNotes.value) {
    const prev = stats.get(note.subjectId) || { fileCount: 0, noteCount: 0, totalCount: 0, totalSizeBytes: 0, latestUpdatedMs: 0 }
    const updatedMs = Date.parse(note.updatedAt || note.createdAt || '') || 0
    stats.set(note.subjectId, {
      fileCount: prev.fileCount,
      noteCount: prev.noteCount + 1,
      totalCount: prev.totalCount + 1,
      totalSizeBytes: prev.totalSizeBytes + estimateMarkdownBytes(note.contentMarkdown),
      latestUpdatedMs: Math.max(prev.latestUpdatedMs, updatedMs),
    })
  }
  return stats
})

const activeSortLabel = computed(() => {
  const option = SORT_OPTIONS.find(item => item.field === sortField.value)
  return option ? t(option.label) : t({ 'zh-CN': '最近修改', en: 'Last modified', ja: '更新日時' })
})

const currentSubject = computed(() => {
  if (activeNav.value.kind !== 'subject') return null
  return subjectMap.value.get(activeNav.value.subjectId) || null
})

const visibleSubjectFolders = computed(() => {
  if (activeNav.value.kind !== 'all') return []
  const keyword = searchQuery.value.trim().toLowerCase()
  const filtered = keyword
    ? orderedSubjects.value.filter(subject => subject.name.toLowerCase().includes(keyword))
    : [...orderedSubjects.value]
  return filtered.sort((a, b) => compareSubjects(a, b, sortField.value, sortAscending.value, subjectSortStats.value))
})

const displayedItems = computed<ExplorerItem[]>(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  const nav = activeNav.value
  if (nav.kind === 'all' && !keyword) return []

  const items: ExplorerItem[] = []

  for (const source of activeSources.value) {
    if (nav.kind === 'subject' && source.subjectId !== nav.subjectId) continue
    if (keyword) {
      const subjectName = subjectMap.value.get(source.subjectId)?.name?.toLowerCase() || ''
      const matches =
        source.name.toLowerCase().includes(keyword) ||
        source.fileType.toLowerCase().includes(keyword) ||
        subjectName.includes(keyword)
      if (!matches) continue
    }
    items.push(wrapFileItem(source))
  }

  for (const note of activeNotes.value) {
    if (nav.kind === 'subject' && note.subjectId !== nav.subjectId) continue
    if (keyword) {
      const subjectName = subjectMap.value.get(note.subjectId)?.name?.toLowerCase() || ''
      const kindLabel = formatNoteKindLabel(note).toLowerCase()
      const matches =
        note.title.toLowerCase().includes(keyword) ||
        subjectName.includes(keyword) ||
        kindLabel.includes(keyword) ||
        NOTE_TYPE_KEYWORDS.has(keyword)
      if (!matches) continue
    }
    items.push(wrapNoteItem(note))
  }

  return items.sort((a, b) => compareExplorerItems(a, b, sortField.value, sortAscending.value))
})

const itemByKey = computed(() => {
  const map = new Map<string, ExplorerItem>()
  for (const source of activeSources.value) {
    const wrapped = wrapFileItem(source)
    map.set(wrapped.key, wrapped)
  }
  for (const note of activeNotes.value) {
    const wrapped = wrapNoteItem(note)
    map.set(wrapped.key, wrapped)
  }
  return map
})

const activePreviewKey = computed(() => {
  if (!previewTarget.value) return null
  return `${previewTarget.value.kind}:${previewTarget.value.id}`
})

const previewSource = computed(() => {
  if (previewTarget.value?.kind !== 'file') return null
  return sourceById.value.get(previewTarget.value.id) || null
})

const previewFile = computed(() => {
  const source = previewSource.value
  if (!source) return null
  return {
    id: source.id,
    name: source.name,
    fileType: source.fileType,
    assetId: source.assetId,
    subjectId: source.subjectId,
    ingestionStatus: source.ingestionStatus,
    version: source.version,
    updatedAt: source.updatedAt,
    fileSize: source.fileSize,
  }
})

const previewNote = computed(() => {
  if (previewTarget.value?.kind !== 'note') return null
  return noteById.value.get(previewTarget.value.id) || null
})

const renderedPreviewNoteHtml = computed(() => {
  if (!previewNote.value) return ''
  return renderMarkdown(previewNote.value.contentMarkdown)
})

const emptyStateTitle = computed(() => {
  if (searchQuery.value.trim()) {
    return t({ 'zh-CN': '没有找到匹配的文件、笔记或学科', en: 'No matching files, notes, or subjects', ja: '一致するファイル・ノート・科目が見つかりません' })
  }
  if (activeNav.value.kind === 'subject') {
    return t({ 'zh-CN': '该学科下还没有文件或笔记', en: 'No files or notes in this subject yet', ja: 'この科目にはまだファイルやノートがありません' })
  }
  return t({ 'zh-CN': '资料库还是空的', en: 'Your library is empty', ja: 'ライブラリはまだ空です' })
})

const emptyStateHint = computed(() => {
  if (searchQuery.value.trim()) {
    return t({ 'zh-CN': '试试更换关键词，或清空搜索查看全部内容', en: 'Try another keyword or clear search to view everything', ja: '別のキーワードを試すか、検索をクリアしてすべて表示してください' })
  }
  return t({ 'zh-CN': '点击右上角「导入」上传资料，或在学科工作区创建 MD 笔记', en: 'Select "Import" above to upload materials, or create an MD note in a subject workspace', ja: '右上の「取り込み」から資料を追加するか、科目ワークスペースで MD ノートを作成してください' })
})

const closeSortMenu = () => {
  showSortMenu.value = false
}

const {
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
} = useAssetProcessingQueue({
  activeSources,
  sourceById,
  getLocalResetEpoch,
  isScopeActive,
  closeContextMenu: () => closeContextMenu(),
  closeSortMenu,
})

const {
  importQueue,
  importDefaultSubjectId,
  showRegisterModal,
  isUploading,
  uploadProgress,
  uploadStatusText,
  activeImportFile,
  registerDialogTitle,
  registerDialogSubmitText,
  openImportDialog,
  handleDialogSelectMultiple,
  enqueueImportFiles,
  handleRegisterSubmit,
  handleRegisterCancel,
  resetImportQueueState,
} = useAssetImportQueue({
  activeNav,
  getLocalResetEpoch,
  isScopeActive,
  closeContextMenu: () => closeContextMenu(),
  closeSortMenu,
  onCreatedItem: (createdKey) => {
    selectedItemKeys.value = [createdKey]
    selectionAnchorKey.value = createdKey
  },
})

const {
  selectedItemKeys,
  selectionAnchorKey,
  selectedFolderId,
  dragOverSubjectId,
  isExternalDragOver,
  selectedItemKeySet,
  draggingItemKeySet,
  selectFolderTile,
  clearSelection,
  handleStageBackgroundClick,
  handleItemClick,
  handleItemDragStart,
  handleItemDragEnd,
  handleSubjectDragOver,
  handleSubjectDragLeave,
  handleDropOnSubject,
  handleStageDragEnter,
  handleStageDragOver,
  handleStageDragLeave,
  handleStageDrop,
  pruneSelection,
  resetSelectionAndDndState,
} = useAssetSelectionAndDnd({
  displayedItems,
  isUploading,
  isMoving: () => isMoving.value,
  closeContextMenu: () => closeContextMenu(),
  enqueueImportFiles,
  moveItemsToSubject: (keys, targetSubjectId) => moveItemsToSubject(keys, targetSubjectId),
})

const {
  contextMenuRef,
  renameInputRef,
  contextMenu,
  showMoveSubmenu,
  submenuFlipLeft,
  showRenameModal,
  renameTarget,
  renameDraft,
  isRenaming,
  showDeleteModal,
  deleteTargets,
  isDeleting,
  isMoving,
  isExporting,
  closeContextMenu,
  openItemContextMenu,
  openFolderContextMenu,
  handleWindowScroll,
  getMovableItems,
  getMoveTargetsForItems,
  runCtxPreview,
  runCtxPreviewNote,
  runCtxOpenWorkspace,
  runCtxOpenNoteWorkspace,
  runCtxEnterFolder,
  runCtxEnterSubjectWorkspace,
  runCtxImportToSubject,
  runCtxExportItems,
  runCtxMoveItems,
  moveItemsToSubject,
  runCtxRename,
  submitRename,
  runCtxRequestDelete,
  confirmDeleteItems,
  resetActionStates,
} = useAssetActions({
  orderedSubjects,
  subjectMap,
  sourceById,
  noteById,
  displayedItems,
  itemByKey,
  selectedItemKeys,
  selectedItemKeySet,
  selectionAnchorKey,
  selectedFolderId,
  previewTarget,
  getLocalResetEpoch,
  isScopeActive,
  enterSubjectFolder,
  openFilePreview,
  openNotePreview,
  openInWorkspace,
  openNoteInWorkspace,
  openImportDialog,
})

const setSortDropdownRef = (el: HTMLElement | null) => {
  sortDropdownRef.value = el
}
const setQueueTriggerRef = (el: HTMLElement | null) => {
  queueTriggerRef.value = el
}
const setQueueDrawerRef = (el: HTMLElement | null) => {
  queueDrawerRef.value = el
}
const setContextMenuRef = (el: HTMLElement | null) => {
  contextMenuRef.value = el
}
const setRenameInputRef = (el: HTMLInputElement | null) => {
  renameInputRef.value = el
}

const formatFolderMeta = (subjectId: string) =>
  formatFolderMetaFromStats(subjectId, subjectSortStats.value)

const formatExplorerItemMeta = (item: ExplorerItem) =>
  formatExplorerItemMetaForNav(item, activeNav.value, subjectMap.value)

watch([activeSources, activeNotes], () => {
  const validKeys = new Set(itemByKey.value.keys())
  pruneSelection(validKeys)
  if (activePreviewKey.value && !validKeys.has(activePreviewKey.value)) {
    previewTarget.value = null
  }
})

watch(
  () => activeNav.value,
  () => {
    closeContextMenu()
    showSortMenu.value = false
    isQueueDrawerOpen.value = false
    clearSelection()
  },
  { deep: true, flush: 'sync' },
)

watch([subjectMap, subjectsHydrated], () => {
  if (subjectsHydrated.value && activeNav.value.kind === 'subject' && !subjectMap.value.has(activeNav.value.subjectId)) {
    activeNav.value = { kind: 'all' }
  }
})

function resetTransientUiState() {
  localResetEpoch += 1
  showSortMenu.value = false
  activeNav.value = { kind: 'all' }
  previewTarget.value = null
  resetProcessingQueueState()
  resetImportQueueState()
  resetSelectionAndDndState()
  resetActionStates()
}

watch(
  () => authStore.loginGeneration,
  () => {
    subjectsHydrated.value = false
    resetTransientUiState()
  },
  { flush: 'sync' },
)

onMounted(async () => {
  window.addEventListener('keydown', handleWindowKeydown)
  window.addEventListener('mousedown', handleWindowPointerDown)
  window.addEventListener('resize', closeContextMenu)
  window.addEventListener('scroll', handleWindowScroll, true)
  unsubscribeAssetProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      resetTransientUiState()
    }
  })

  const mountGeneration = authStore.loginGeneration
  const mountResetEpoch = localResetEpoch
  await Promise.allSettled([
    subjectStore.loadSubjects().then(() => {
      if (isScopeActive(mountGeneration, mountResetEpoch)) {
        subjectsHydrated.value = true
      }
    }),
    sourceStore.loadSources(),
    noteStore.loadLocalNotes(),
    docStore.refresh(),
  ])
  if (!isScopeActive(mountGeneration, mountResetEpoch)) return
})

onUnmounted(() => {
  isComponentMounted.value = false
  unsubscribeAssetProjection?.()
  unsubscribeAssetProjection = null
  clearProcessingDot()
  window.removeEventListener('keydown', handleWindowKeydown)
  window.removeEventListener('mousedown', handleWindowPointerDown)
  window.removeEventListener('resize', closeContextMenu)
  window.removeEventListener('scroll', handleWindowScroll, true)
})

function navigateToAll() {
  activeNav.value = { kind: 'all' }
}

function enterSubjectFolder(subjectId: string) {
  selectedFolderId.value = null
  activeNav.value = { kind: 'subject', subjectId }
}

function selectSortField(field: SortField) {
  sortField.value = field
  showSortMenu.value = false
}

function openItemPreview(item: ExplorerItem) {
  if (item.kind === 'note') {
    openNotePreview(item.note)
    return
  }
  openFilePreview(item.file)
}

function openFilePreview(file: SourceFileModel) {
  closeContextMenu()
  selectedFolderId.value = null
  const key = `file:${file.id}`
  selectedItemKeys.value = [key]
  selectionAnchorKey.value = key
  previewTarget.value = { kind: 'file', id: file.id }
}

function openNotePreview(note: NoteItemModel) {
  closeContextMenu()
  selectedFolderId.value = null
  const key = `note:${note.id}`
  selectedItemKeys.value = [key]
  selectionAnchorKey.value = key
  previewTarget.value = { kind: 'note', id: note.id }
}

function closePreviewDrawer() {
  previewTarget.value = null
}

function openInWorkspace(file: SourceFileModel) {
  closeContextMenu()
  void router.push({
    path: `/subject/${file.subjectId}`,
    query: { sourceId: file.id },
  })
}

function openNoteInWorkspace(note: NoteItemModel) {
  closeContextMenu()
  void router.push({
    path: `/subject/${note.subjectId}`,
    query: { noteId: note.id },
  })
}

// Global keyboard & pointer handlers
function handleWindowPointerDown(event: MouseEvent) {
  const target = event.target as Node | null
  if (showSortMenu.value && !(sortDropdownRef.value && target && sortDropdownRef.value.contains(target))) {
    showSortMenu.value = false
  }
  if (
    isQueueDrawerOpen.value &&
    !(queueDrawerRef.value && target && queueDrawerRef.value.contains(target)) &&
    !(queueTriggerRef.value && target && queueTriggerRef.value.contains(target))
  ) {
    isQueueDrawerOpen.value = false
  }
  if (!contextMenu.value) return
  if (contextMenuRef.value && target && contextMenuRef.value.contains(target)) return
  closeContextMenu()
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
    if (showSortMenu.value) {
      showSortMenu.value = false
      return
    }
    if (contextMenu.value) {
      closeContextMenu()
      return
    }
    if (isQueueDrawerOpen.value) {
      closeQueueDrawer()
      return
    }
    if (previewTarget.value) {
      closePreviewDrawer()
      return
    }
    clearSelection()
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    if (showRegisterModal.value || showRenameModal.value || showDeleteModal.value || hasOpenModals() || hasVisibleExternalOverlay()) return
    const activeEl = document.activeElement
    if (
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLTextAreaElement ||
      activeEl instanceof HTMLSelectElement ||
      (activeEl instanceof HTMLElement && activeEl.isContentEditable)
    ) {
      return
    }
    event.preventDefault()
    selectedFolderId.value = null
    selectedItemKeys.value = displayedItems.value.map(item => item.key)
    selectionAnchorKey.value = displayedItems.value[0]?.key ?? null
  }
}

// Preserve setup() bindings referenced by unit harnesses for queue/import inspection.
void importQueue
</script>

<style scoped>
.asset-shell {
  --asset-bg: #F7F6F3;
  --asset-surface: #FFFFFF;
  --asset-surface-muted: #F1EFE9;
  --asset-hover: #ECEAE4;
  --asset-border: rgba(17, 17, 15, 0.08);
  --asset-text: #1A1A18;
  --asset-text-muted: #686862;
  --asset-accent: #6B7B5C;
  --asset-accent-soft: rgba(107, 123, 92, 0.13);
  --asset-accent-ring: rgba(107, 123, 92, 0.38);

  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--asset-bg);
  color: var(--asset-text);
  position: relative;
  user-select: none;
}

html.dark .asset-shell {
  --asset-bg: #181816;
  --asset-surface: #22211F;
  --asset-surface-muted: #282724;
  --asset-hover: #2C2B28;
  --asset-border: rgba(255, 255, 255, 0.09);
  --asset-text: #E5E5E0;
  --asset-text-muted: #9B9A93;
  --asset-accent: #8DA17B;
  --asset-accent-soft: rgba(141, 161, 123, 0.16);
  --asset-accent-ring: rgba(141, 161, 123, 0.42);
}

.asset-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
}
</style>
