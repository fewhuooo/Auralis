import { nextTick, ref, type ComputedRef, type Ref } from 'vue'
import { useRouter } from 'vue-router'
import { ElNotification } from 'element-plus'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useNoteStore } from '@/store/useNoteStore'
import { useSourceStore } from '@/store/useSourceStore'
import {
  buildDownloadFilename,
  buildNoteExportFilename,
  extractErrorMessage,
} from './assetFormatters'
import type {
  ContextMenuState,
  ExplorerItem,
  NoteItemModel,
  PreviewTarget,
  RenameTarget,
  SourceFileModel,
  SubjectModel,
} from './assetTypes'

interface UseAssetActionsOptions {
  orderedSubjects: ComputedRef<SubjectModel[]>
  subjectMap: ComputedRef<Map<string, SubjectModel>>
  sourceById: ComputedRef<Map<string, SourceFileModel>>
  noteById: ComputedRef<Map<string, NoteItemModel>>
  displayedItems: ComputedRef<ExplorerItem[]>
  itemByKey: ComputedRef<Map<string, ExplorerItem>>
  selectedItemKeys: Ref<string[]>
  selectedItemKeySet: ComputedRef<Set<string>>
  selectionAnchorKey: Ref<string | null>
  selectedFolderId: Ref<string | null>
  previewTarget: Ref<PreviewTarget | null>
  getLocalResetEpoch: () => number
  isScopeActive: (generation: unknown, resetEpoch: number) => boolean
  enterSubjectFolder: (subjectId: string) => void
  openFilePreview: (file: SourceFileModel) => void
  openNotePreview: (note: NoteItemModel) => void
  openInWorkspace: (file: SourceFileModel) => void
  openNoteInWorkspace: (note: NoteItemModel) => void
  openImportDialog: (preferredSubjectId?: string) => void
}

export function useAssetActions(options: UseAssetActionsOptions) {
  const router = useRouter()
  const authStore = useAuthStore()
  const assetStore = useAssetStore()
  const sourceStore = useSourceStore()
  const noteStore = useNoteStore()
  const docStore = useDocumentProcessingStore()

  const contextMenuRef = ref<HTMLElement | null>(null)
  const renameInputRef = ref<HTMLInputElement | null>(null)
  const contextMenu = ref<ContextMenuState | null>(null)
  const showMoveSubmenu = ref(false)
  const submenuFlipLeft = ref(false)

  // Rename modal state
  const showRenameModal = ref(false)
  const renameTarget = ref<RenameTarget | null>(null)
  const renameDraft = ref('')
  const isRenaming = ref(false)

  // Delete confirmation state
  const showDeleteModal = ref(false)
  const deleteTargets = ref<ExplorerItem[]>([])
  const isDeleting = ref(false)
  const isMoving = ref(false)
  const isExporting = ref(false)

  // Intentionally not revoked in onUnmounted; the 60s timer releases blob URLs after download starts.
  const activeExportObjectUrls = new Set<string>()

  const closeContextMenu = () => {
    contextMenu.value = null
    showMoveSubmenu.value = false
  }

  const clampContextMenuPosition = async (rawX: number, rawY: number) => {
    await nextTick()
    const el = contextMenuRef.value
    if (!el || !contextMenu.value) return
    const rect = el.getBoundingClientRect()
    const margin = 10
    const maxX = Math.max(margin, window.innerWidth - rect.width - margin)
    const maxY = Math.max(margin, window.innerHeight - rect.height - margin)
    const clampedX = Math.min(rawX, maxX)
    const clampedY = Math.min(rawY, maxY)
    contextMenu.value = {
      ...contextMenu.value,
      x: clampedX,
      y: clampedY,
    }
    submenuFlipLeft.value = clampedX + rect.width + 188 > window.innerWidth
  }

  const openItemContextMenu = async (event: MouseEvent, item: ExplorerItem) => {
    if (!options.selectedItemKeySet.value.has(item.key)) {
      options.selectedItemKeys.value = [item.key]
      options.selectionAnchorKey.value = item.key
    }
    options.selectedFolderId.value = null
    showMoveSubmenu.value = false

    const selectedItems = options.displayedItems.value.filter(entry => options.selectedItemKeySet.value.has(entry.key))
    if (selectedItems.length > 1) {
      contextMenu.value = { kind: 'batch', x: event.clientX, y: event.clientY, items: selectedItems }
    } else if (item.kind === 'note') {
      contextMenu.value = { kind: 'note', x: event.clientX, y: event.clientY, note: item.note }
    } else {
      contextMenu.value = { kind: 'file', x: event.clientX, y: event.clientY, file: item.file }
    }

    await clampContextMenuPosition(event.clientX, event.clientY)
  }

  const openFolderContextMenu = async (event: MouseEvent, subject: SubjectModel) => {
    options.selectedFolderId.value = subject.id
    options.selectedItemKeys.value = []
    options.selectionAnchorKey.value = null
    showMoveSubmenu.value = false
    contextMenu.value = { kind: 'folder', x: event.clientX, y: event.clientY, subject }
    await clampContextMenuPosition(event.clientX, event.clientY)
  }

  const handleWindowScroll = (event: Event) => {
    if (!contextMenu.value) return
    const target = event.target as Node | null
    if (contextMenuRef.value && target && contextMenuRef.value.contains(target)) return
    closeContextMenu()
  }

  const getMovableItems = (items: ExplorerItem[]): ExplorerItem[] => {
    return items.filter(item => item.kind === 'file' || item.note.noteKind === 'STANDALONE')
  }

  const getMoveTargetsForItems = (items: ExplorerItem[]): SubjectModel[] => {
    const uniqueSubjectIds = new Set(items.map(item => item.subjectId))
    if (uniqueSubjectIds.size === 1) {
      const currentId = items[0].subjectId
      return options.orderedSubjects.value.filter(subject => subject.id !== currentId)
    }
    return options.orderedSubjects.value
  }

  const runCtxPreview = (file: SourceFileModel) => {
    options.openFilePreview(file)
  }

  const runCtxPreviewNote = (note: NoteItemModel) => {
    options.openNotePreview(note)
  }

  const runCtxOpenWorkspace = (file: SourceFileModel) => {
    options.openInWorkspace(file)
  }

  const runCtxOpenNoteWorkspace = (note: NoteItemModel) => {
    options.openNoteInWorkspace(note)
  }

  const runCtxEnterFolder = (subjectId: string) => {
    closeContextMenu()
    options.enterSubjectFolder(subjectId)
  }

  const runCtxEnterSubjectWorkspace = (subjectId: string) => {
    closeContextMenu()
    void router.push(`/subject/${subjectId}`)
  }

  const runCtxImportToSubject = (subjectId: string) => {
    options.openImportDialog(subjectId)
  }

  const triggerBlobDownload = (blob: Blob, filename: string) => {
    const downloadUrl = URL.createObjectURL(blob)
    activeExportObjectUrls.add(downloadUrl)
    const anchor = document.createElement('a')
    anchor.href = downloadUrl
    anchor.download = filename
    anchor.rel = 'noopener'
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
    window.setTimeout(() => {
      if (activeExportObjectUrls.delete(downloadUrl)) {
        URL.revokeObjectURL(downloadUrl)
      }
    }, 60_000)
  }

  const runCtxExportItems = async (items: ExplorerItem[]) => {
    closeContextMenu()
    if (isExporting.value || !items.length) return
    const exportGeneration = authStore.loginGeneration
    const exportResetEpoch = options.getLocalResetEpoch()
    const isExportScopeStale = () => !options.isScopeActive(exportGeneration, exportResetEpoch)
    isExporting.value = true
    let exported = 0
    const failedNames: string[] = []

    try {
      for (const item of items) {
        if (isExportScopeStale()) return

        if (item.kind === 'note') {
          const mdBlob = new Blob([item.note.contentMarkdown ?? ''], { type: 'text/markdown;charset=utf-8' })
          triggerBlobDownload(mdBlob, buildNoteExportFilename(item.note))
          exported += 1
          continue
        }

        const source = item.file
        if (!source.assetId) {
          failedNames.push(source.name)
          continue
        }

        try {
          const resolved = await assetStore.resolveSourceInput(source.assetId, {
            allowCloudFallbackOnCorruption: true,
          })
          if (isExportScopeStale()) {
            resolved.cleanup()
            return
          }
          try {
            triggerBlobDownload(resolved.file, buildDownloadFilename(source, resolved.file.name))
            exported += 1
          } finally {
            resolved.cleanup()
          }
        } catch {
          if (isExportScopeStale()) return
          failedNames.push(source.name)
        }
      }

      if (isExportScopeStale()) return

      if (failedNames.length > 0) {
        ElNotification({
          title: exported > 0
            ? t({ 'zh-CN': '部分项目导出失败', en: 'Some items failed to export', ja: '一部の項目の書き出しに失敗しました' })
            : t({ 'zh-CN': '导出失败', en: 'Export failed', ja: '書き出しに失敗しました' }),
          message: t({ 'zh-CN': '未找到「{name}」的本地或云端原文件', en: 'Could not find local or cloud source file for "{name}"', ja: '「{name}」のローカルまたはクラウドの元ファイルが見つかりません' }, { name: failedNames[0] }),
          type: 'warning',
        })
      } else if (exported > 1) {
        ElNotification({
          title: t({ 'zh-CN': '批量导出已开始', en: 'Batch export started', ja: '一括書き出しを開始しました' }),
          message: t({ 'zh-CN': '已触发 {count} 个项目保存', en: 'Started saving {count} items', ja: '{count} 件の保存を開始しました' }, { count: exported }),
          type: 'success',
        })
      }
    } finally {
      if (!isExportScopeStale()) {
        isExporting.value = false
      }
    }
  }

  const moveItemsToSubject = async (keys: string[], targetSubjectId: string) => {
    if (isMoving.value) return
    const targetSubject = options.subjectMap.value.get(targetSubjectId)
    if (!targetSubject) return

    let movedFiles = 0
    let movedNotes = 0
    let skippedLockedNotes = 0
    const fileCandidates: SourceFileModel[] = []
    const noteCandidates: NoteItemModel[] = []

    for (const key of keys) {
      const item = options.itemByKey.value.get(key)
      if (!item || item.subjectId === targetSubjectId) continue
      if (item.kind === 'file') {
        fileCandidates.push(item.file)
      } else if (item.note.noteKind === 'STANDALONE') {
        noteCandidates.push(item.note)
      } else {
        skippedLockedNotes += 1
      }
    }

    if (fileCandidates.length === 0 && noteCandidates.length === 0) {
      if (skippedLockedNotes > 0) {
        ElNotification({
          title: t({ 'zh-CN': 'AI 笔记不可跨学科移动', en: 'AI notes cannot move across subjects', ja: 'AI ノートは別の科目へ移動できません' }),
          message: t({ 'zh-CN': '学科总览和文档伴读笔记固定归属原学科范围', en: 'Subject overview and file companion notes belong to their original subject', ja: '科目サマリーと資料コンパニオンノートは元の科目に固定されています' }),
          type: 'info',
        })
      }
      return
    }

    const opGeneration = authStore.loginGeneration
    const moveResetEpoch = options.getLocalResetEpoch()
    const isCurrentMoveScope = () => options.isScopeActive(opGeneration, moveResetEpoch)
    isMoving.value = true
    try {
      for (const file of fileCandidates) {
        if (!isCurrentMoveScope()) return
        await sourceStore.updateSourceFile(file.id, { subjectId: targetSubjectId })
        movedFiles += 1
      }
      for (const note of noteCandidates) {
        if (!isCurrentMoveScope()) return
        await noteStore.updateNote(note.id, { subjectId: targetSubjectId })
        movedNotes += 1
      }
      if (!isCurrentMoveScope()) return
      const totalMoved = movedFiles + movedNotes
      const skippedNotice = skippedLockedNotes > 0
        ? t({ 'zh-CN': '（{count} 篇 AI 笔记已保留在原学科）', en: ' ({count} AI notes kept in original subject)', ja: '（{count} 件の AI ノートは元の科目に残りました）' }, { count: skippedLockedNotes })
        : ''
      ElNotification({
        title: t({ 'zh-CN': '已移动学科', en: 'Moved to subject', ja: '科目へ移動しました' }),
        message: t({ 'zh-CN': '已将 {count} 个项目移至「{subject}」{notice}', en: 'Moved {count} items to "{subject}"{notice}', ja: '{count} 件を「{subject}」へ移動しました{notice}' }, { count: totalMoved, subject: targetSubject.name, notice: skippedNotice }),
        type: 'success',
      })
    } catch (error) {
      if (!isCurrentMoveScope()) return
      ElNotification({
        title: t({ 'zh-CN': '移动失败', en: 'Move failed', ja: '移動に失敗しました' }),
        message: extractErrorMessage(error, t({ 'zh-CN': '更新所属学科失败，请稍后重试', en: 'Failed to update subject. Please try again later.', ja: '科目の更新に失敗しました。後でもう一度お試しください' })),
        type: 'error',
      })
    } finally {
      if (isCurrentMoveScope()) {
        isMoving.value = false
      }
    }
  }

  const runCtxMoveItems = async (keys: string[], targetSubjectId: string) => {
    closeContextMenu()
    if (isMoving.value) return
    await moveItemsToSubject(keys, targetSubjectId)
  }

  const runCtxRename = async (target: { kind: 'file' | 'note'; id: string; title: string }) => {
    closeContextMenu()
    renameTarget.value = { kind: target.kind, id: target.id }
    renameDraft.value = target.title
    showRenameModal.value = true
    await nextTick()
    renameInputRef.value?.focus()
    renameInputRef.value?.select()
  }

  const submitRename = async () => {
    const target = renameTarget.value
    const nextTitle = renameDraft.value.trim()
    if (!target || !nextTitle || isRenaming.value) return

    const renameGeneration = authStore.loginGeneration
    const renameResetEpoch = options.getLocalResetEpoch()
    const isCurrentRenameScope = () => options.isScopeActive(renameGeneration, renameResetEpoch)
    isRenaming.value = true
    try {
      if (target.kind === 'file') {
        const current = options.sourceById.value.get(target.id)
        if (!current || current.name === nextTitle) {
          if (isCurrentRenameScope()) showRenameModal.value = false
          return
        }
        await sourceStore.updateSourceFile(target.id, { title: renameDraft.value })
      } else {
        const currentNote = options.noteById.value.get(target.id)
        if (!currentNote || currentNote.title === nextTitle) {
          if (isCurrentRenameScope()) showRenameModal.value = false
          return
        }
        await noteStore.updateNote(target.id, { title: nextTitle })
      }
      if (!isCurrentRenameScope()) return
      showRenameModal.value = false
      renameTarget.value = null
    } catch (error) {
      if (!isCurrentRenameScope()) return
      ElNotification({
        title: t({ 'zh-CN': '重命名失败', en: 'Rename failed', ja: '名前の変更に失敗しました' }),
        message: extractErrorMessage(error, t({ 'zh-CN': '无法保存名称，请稍后重试', en: 'Failed to save name. Please try again later.', ja: '名前を保存できませんでした。後でもう一度お試しください' })),
        type: 'error',
      })
    } finally {
      if (isCurrentRenameScope()) {
        isRenaming.value = false
      }
    }
  }

  const runCtxRequestDelete = (items: ExplorerItem[]) => {
    closeContextMenu()
    if (!items.length) return
    deleteTargets.value = [...items]
    showDeleteModal.value = true
  }

  const confirmDeleteItems = async () => {
    if (!deleteTargets.value.length || isDeleting.value) return
    const deleteGeneration = authStore.loginGeneration
    const deleteResetEpoch = options.getLocalResetEpoch()
    const isCurrentDeleteScope = () => options.isScopeActive(deleteGeneration, deleteResetEpoch)
    const targets = [...deleteTargets.value]
    isDeleting.value = true
    let hadFileDeletion = false
    const deletedKeys = new Set<string>()
    const pruneDeletedItems = () => {
      if (deletedKeys.size === 0) return
      deleteTargets.value = deleteTargets.value.filter(item => !deletedKeys.has(item.key))
      options.selectedItemKeys.value = options.selectedItemKeys.value.filter(key => !deletedKeys.has(key))
      if (options.selectionAnchorKey.value && deletedKeys.has(options.selectionAnchorKey.value)) {
        options.selectionAnchorKey.value = options.selectedItemKeys.value[0] ?? null
      }
      if (options.previewTarget.value && deletedKeys.has(`${options.previewTarget.value.kind}:${options.previewTarget.value.id}`)) {
        options.previewTarget.value = null
      }
    }
    try {
      for (const item of targets) {
        if (!isCurrentDeleteScope()) return
        if (item.kind === 'file') {
          await sourceStore.deleteSourceFile(item.id)
          hadFileDeletion = true
        } else {
          await noteStore.deleteNote(item.id)
        }
        deletedKeys.add(item.key)
      }
      if (!isCurrentDeleteScope()) return
      showDeleteModal.value = false
      deleteTargets.value = []
      pruneDeletedItems()
      if (hadFileDeletion) void docStore.refresh()
      ElNotification({
        title: targets.length > 1
          ? t({ 'zh-CN': '批量删除成功', en: 'Deleted selected items', ja: '一括削除が完了しました' })
          : t({ 'zh-CN': '已删除', en: 'Deleted', ja: '削除しました' }),
        message: targets.length > 1
          ? t({ 'zh-CN': '已移除 {count} 个项目', en: 'Removed {count} items', ja: '{count} 件の項目を削除しました' }, { count: targets.length })
          : t({ 'zh-CN': '已删除 {name}', en: 'Deleted {name}', ja: '{name} を削除しました' }, { name: targets[0].title }),
        type: 'success',
      })
    } catch (error) {
      if (!isCurrentDeleteScope()) return
      pruneDeletedItems()
      if (hadFileDeletion) void docStore.refresh()
      ElNotification({
        title: t({ 'zh-CN': '删除失败', en: 'Delete failed', ja: '削除に失敗しました' }),
        message: extractErrorMessage(error, t({ 'zh-CN': '删除项目时出错，请稍后重试', en: 'Failed to delete items. Please try again later.', ja: '項目の削除中にエラーが発生しました。後でもう一度お試しください' })),
        type: 'error',
      })
    } finally {
      if (isCurrentDeleteScope()) {
        isDeleting.value = false
      }
    }
  }

  const resetActionStates = () => {
    closeContextMenu()
    showRenameModal.value = false
    renameTarget.value = null
    showDeleteModal.value = false
    deleteTargets.value = []
    isRenaming.value = false
    isDeleting.value = false
    isMoving.value = false
    isExporting.value = false
  }

  return {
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
  }
}
