import { computed, ref, type ComputedRef, type Ref } from 'vue'
import type { ExplorerItem } from './assetTypes'

interface UseAssetSelectionAndDndOptions {
  displayedItems: ComputedRef<ExplorerItem[]>
  isUploading: Ref<boolean>
  isMoving: () => boolean
  closeContextMenu: () => void
  enqueueImportFiles: (rawFiles: File[], preferredSubjectId?: string) => Promise<void>
  moveItemsToSubject: (keys: string[], targetSubjectId: string) => Promise<void>
}

export function useAssetSelectionAndDnd(options: UseAssetSelectionAndDndOptions) {
  const selectedItemKeys = ref<string[]>([])
  const selectionAnchorKey = ref<string | null>(null)
  const selectedFolderId = ref<string | null>(null)

  const draggedItemKeys = ref<string[]>([])
  const dragOverSubjectId = ref<string | null>(null)
  const externalDragDepth = ref(0)
  const isExternalDragOver = ref(false)

  const selectedItemKeySet = computed(() => new Set(selectedItemKeys.value))
  const draggingItemKeySet = computed(() => new Set(draggedItemKeys.value))

  const selectFolderTile = (subjectId: string) => {
    options.closeContextMenu()
    selectedItemKeys.value = []
    selectionAnchorKey.value = null
    selectedFolderId.value = subjectId
  }

  const clearSelection = () => {
    selectedItemKeys.value = []
    selectionAnchorKey.value = null
    selectedFolderId.value = null
  }

  const handleStageBackgroundClick = () => {
    options.closeContextMenu()
    clearSelection()
  }

  const handleItemClick = (event: MouseEvent, item: ExplorerItem) => {
    options.closeContextMenu()
    selectedFolderId.value = null

    if (event.shiftKey && selectionAnchorKey.value) {
      const visibleKeys = options.displayedItems.value.map(entry => entry.key)
      const startIdx = visibleKeys.indexOf(selectionAnchorKey.value)
      const endIdx = visibleKeys.indexOf(item.key)
      if (startIdx >= 0 && endIdx >= 0) {
        const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
        const range = visibleKeys.slice(from, to + 1)
        if (event.ctrlKey || event.metaKey) {
          const merged = new Set([...selectedItemKeys.value, ...range])
          selectedItemKeys.value = Array.from(merged)
        } else {
          selectedItemKeys.value = range
        }
        return
      }
    }

    if (event.ctrlKey || event.metaKey) {
      if (selectedItemKeySet.value.has(item.key)) {
        selectedItemKeys.value = selectedItemKeys.value.filter(key => key !== item.key)
      } else {
        selectedItemKeys.value = [...selectedItemKeys.value, item.key]
      }
      selectionAnchorKey.value = item.key
      return
    }

    selectedItemKeys.value = [item.key]
    selectionAnchorKey.value = item.key
  }

  // Internal HTML5 drag-to-move
  const handleItemDragStart = (event: DragEvent, item: ExplorerItem) => {
    options.closeContextMenu()
    if (item.kind === 'note' && item.note.noteKind !== 'STANDALONE') return
    const targets = selectedItemKeySet.value.has(item.key)
      ? [...selectedItemKeys.value]
      : [item.key]
    if (!selectedItemKeySet.value.has(item.key)) {
      selectedItemKeys.value = [item.key]
      selectionAnchorKey.value = item.key
    }
    draggedItemKeys.value = targets
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move'
      event.dataTransfer.setData('application/x-auralis-explorer-keys', JSON.stringify(targets))
    }
  }

  const handleItemDragEnd = () => {
    draggedItemKeys.value = []
    dragOverSubjectId.value = null
  }

  // External OS file drop onto Asset stage
  const isExternalFileTransfer = (event: DragEvent): boolean => {
    if (draggedItemKeys.value.length > 0 || options.isUploading.value) return false
    const types = event.dataTransfer?.types
    if (!types) return false
    return Array.from(types).includes('Files')
  }

  const handleSubjectDragOver = (event: DragEvent, subjectId: string) => {
    if (draggedItemKeys.value.length > 0) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
      dragOverSubjectId.value = subjectId
      return
    }
    if (isExternalFileTransfer(event)) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
      dragOverSubjectId.value = subjectId
    }
  }

  const handleSubjectDragLeave = (subjectId: string) => {
    if (dragOverSubjectId.value === subjectId) {
      dragOverSubjectId.value = null
    }
  }

  const handleDropOnSubject = async (event: DragEvent, targetSubjectId: string) => {
    dragOverSubjectId.value = null
    const droppedExternalFiles = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
    if (draggedItemKeys.value.length === 0 && droppedExternalFiles.length > 0) {
      externalDragDepth.value = 0
      isExternalDragOver.value = false
      if (options.isUploading.value) return
      await options.enqueueImportFiles(droppedExternalFiles, targetSubjectId)
      return
    }

    const keysToMove = [...draggedItemKeys.value]
    draggedItemKeys.value = []
    if (!keysToMove.length || options.isMoving()) return
    await options.moveItemsToSubject(keysToMove, targetSubjectId)
  }

  const handleStageDragEnter = (event: DragEvent) => {
    if (!isExternalFileTransfer(event)) return
    externalDragDepth.value += 1
    isExternalDragOver.value = true
  }

  const handleStageDragOver = (event: DragEvent) => {
    if (!isExternalFileTransfer(event)) return
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    isExternalDragOver.value = true
  }

  const handleStageDragLeave = (event: DragEvent) => {
    if (!isExternalDragOver.value) return
    externalDragDepth.value = Math.max(0, externalDragDepth.value - 1)
    const currentTarget = event.currentTarget as HTMLElement | null
    const related = event.relatedTarget as Node | null
    if (externalDragDepth.value === 0 || (currentTarget && (!related || !currentTarget.contains(related)))) {
      externalDragDepth.value = 0
      isExternalDragOver.value = false
    }
  }

  const handleStageDrop = async (event: DragEvent) => {
    externalDragDepth.value = 0
    isExternalDragOver.value = false
    if (draggedItemKeys.value.length > 0 || options.isUploading.value) return
    const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
    if (!files.length) return
    await options.enqueueImportFiles(files)
  }

  const pruneSelection = (validKeys: Set<string>) => {
    selectedItemKeys.value = selectedItemKeys.value.filter(key => validKeys.has(key))
    if (selectionAnchorKey.value && !validKeys.has(selectionAnchorKey.value)) {
      selectionAnchorKey.value = null
    }
  }

  const resetSelectionAndDndState = () => {
    selectedItemKeys.value = []
    selectionAnchorKey.value = null
    selectedFolderId.value = null
    draggedItemKeys.value = []
    dragOverSubjectId.value = null
    externalDragDepth.value = 0
    isExternalDragOver.value = false
  }

  return {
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
  }
}
