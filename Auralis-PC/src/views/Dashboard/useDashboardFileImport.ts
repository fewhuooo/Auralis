import { computed, nextTick, ref, watch } from 'vue'
import { ElNotification } from 'element-plus'
import {
  isValidRegistrationTitle,
  sanitizeRegistrationTitle,
  uploadAndRegisterFileSource,
} from '@/composables/useFileRegistration'
import { t } from '@/i18n'
import { recordRecentFileVisit } from '@/services/recentLearningTracker'
import { useAssetStore } from '@/store/useAssetStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { validateUploadFile } from '@/utils/filePreview'

export function useDashboardFileImport(options: {
  isUnmounted: () => boolean
  onImported: () => void
}) {
  const authStore = useAuthStore()
  const subjectStore = useSubjectStore()
  const sourceStore = useSourceStore()
  const assetStore = useAssetStore()

  const pageDragDepth = ref(0)
  const showFileImportModal = ref(false)
  const importFileQueue = ref<File[]>([])
  const activeImportFile = ref<File | null>(null)
  const importTotalCount = ref(0)
  const importCurrentIndex = ref(0)
  const isImportingFile = ref(false)
  const importProgress = ref(0)
  const importStage = ref('')
  let importAttemptGeneration = 0

  const fileImportModalTitle = computed(() => {
    if (importTotalCount.value > 1) {
      return t(
        { 'zh-CN': '导入学习资料 ({current}/{total})', en: 'Import study file ({current}/{total})', ja: '資料を取り込む ({current}/{total})' },
        { current: importCurrentIndex.value, total: importTotalCount.value },
      )
    }
    return t({ 'zh-CN': '导入学习资料', en: 'Import study file', ja: '資料を取り込む' })
  })

  const resetPageDragDepth = () => {
    pageDragDepth.value = 0
  }

  watch(showFileImportModal, (open) => {
    if (open) resetPageDragDepth()
  })

  const hasDraggedFiles = (event: DragEvent): boolean => {
    const types = event.dataTransfer?.types
    return Boolean(types && Array.from(types).includes('Files'))
  }

  const handlePageDragEnter = (event: DragEvent) => {
    if (showFileImportModal.value || isImportingFile.value || !hasDraggedFiles(event)) return
    event.preventDefault()
    pageDragDepth.value += 1
  }

  const handlePageDragOver = (event: DragEvent) => {
    if (showFileImportModal.value || isImportingFile.value || !hasDraggedFiles(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  }

  const handlePageDragLeave = (event: DragEvent) => {
    if (!hasDraggedFiles(event) && pageDragDepth.value <= 0) return
    pageDragDepth.value = Math.max(0, pageDragDepth.value - 1)
  }

  const ensureSubjectBeforeImport = (): boolean => {
    if (subjectStore.subjects.length > 0) return true
    ElNotification({
      title: t({ 'zh-CN': '请先创建学科', en: 'Create a subject first', ja: '先に科目を作成してください' }),
      message: t({ 'zh-CN': '导入资料需要归属到对应学科空间，请先在学科大厅创建学科。', en: 'Files must be linked to a subject. Create one in Subjects first.', ja: '資料を取り込むには科目の選択が必要です。先に科目を作成してください。' }),
      type: 'warning',
      position: 'top-right',
    })
    return false
  }

  const startSequentialFileImport = (files: File[]) => {
    if (!files.length || !ensureSubjectBeforeImport()) return
    importFileQueue.value = [...files]
    importTotalCount.value = files.length
    importCurrentIndex.value = 1
    activeImportFile.value = files[0]
    importProgress.value = 0
    importStage.value = ''
    showFileImportModal.value = true
  }

  const openQuickImportDialog = () => {
    if (!ensureSubjectBeforeImport()) return
    importFileQueue.value = []
    importTotalCount.value = 1
    importCurrentIndex.value = 1
    activeImportFile.value = null
    importProgress.value = 0
    importStage.value = ''
    showFileImportModal.value = true
  }

  const handlePageDrop = (event: DragEvent) => {
    const hadFiles = hasDraggedFiles(event)
    pageDragDepth.value = 0
    if (!hadFiles) return
    event.preventDefault()
    if (isImportingFile.value || showFileImportModal.value) return

    const droppedFiles = Array.from(event.dataTransfer?.files ?? [])
    if (droppedFiles.length === 0 || !ensureSubjectBeforeImport()) return

    const validFiles: File[] = []
    const rejectedMessages: string[] = []
    for (const file of droppedFiles) {
      try {
        validateUploadFile(file)
        validFiles.push(file)
      } catch (error: unknown) {
        const reason = error instanceof Error ? error.message : t({ 'zh-CN': '文件格式或大小不支持', en: 'Unsupported file type or size', ja: 'ファイル形式またはサイズに対応していません' })
        rejectedMessages.push(`${file.name}: ${reason}`)
      }
    }

    if (rejectedMessages.length > 0) {
      ElNotification({
        title: t({ 'zh-CN': '部分文件无法导入', en: 'Some files could not be imported', ja: '一部のファイルを取り込めませんでした' }),
        message: rejectedMessages.slice(0, 2).join('；'),
        type: 'warning',
        position: 'top-right',
      })
    }
    if (validFiles.length > 0) {
      startSequentialFileImport(validFiles)
    }
  }

  const resetImportQueueState = () => {
    importFileQueue.value = []
    activeImportFile.value = null
    importTotalCount.value = 0
    importCurrentIndex.value = 0
    importProgress.value = 0
    importStage.value = ''
  }

  const handleImportFileCancel = () => {
    if (isImportingFile.value) return
    resetImportQueueState()
  }

  const handleImportFileSubmit = async (payload: { file: File; name: string; subjectId: string }) => {
    const createdTitle = sanitizeRegistrationTitle(payload.name)
    if (!payload.file || !payload.subjectId || !isValidRegistrationTitle(payload.name, createdTitle) || isImportingFile.value) return
    const loginGeneration = authStore.loginGeneration
    const submitUserId = authStore.user?.id
    const submitDeviceId = authStore.serverDeviceId
    const attemptGen = ++importAttemptGeneration
    const isCurrentSubmitScope = () => !options.isUnmounted()
      && authStore.loginGeneration === loginGeneration
      && attemptGen === importAttemptGeneration
    const cleanupScope = submitUserId && submitDeviceId ? { userId: submitUserId, serverDeviceId: submitDeviceId } : undefined
    try {
      validateUploadFile(payload.file)
    } catch (error: unknown) {
      ElNotification({
        title: t({ 'zh-CN': '文件校验失败', en: 'File validation failed', ja: 'ファイル検証に失敗しました' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '请检查文件格式与大小', en: 'Check file format and size', ja: 'ファイル形式とサイズを確認してください' }),
        type: 'error',
        position: 'top-right',
      })
      return
    }

    isImportingFile.value = true
    importProgress.value = 5
    importStage.value = t({ 'zh-CN': '正在保存本地文件…', en: 'Saving local file…', ja: 'ローカルファイルを保存中…' })
    try {
      const result = await uploadAndRegisterFileSource({
        file: payload.file,
        subjectId: payload.subjectId,
        title: createdTitle,
        assetStore,
        sourceStore,
        cleanupScope,
        isScopeActive: isCurrentSubmitScope,
        onUploadProgress: (percent, stage) => {
          if (!isCurrentSubmitScope()) return
          importProgress.value = percent < 100 ? Math.round(percent * 0.7) : 70
          importStage.value = stage
        },
        onBeforeCreateSource: () => {
          importProgress.value = 80
          importStage.value = t({ 'zh-CN': '正在关联学科资料…', en: 'Linking file to subject…', ja: '科目に関連付け中…' })
        },
      })
      if (result.status === 'stale' || !isCurrentSubmitScope()) {
        if (!options.isUnmounted() && authStore.loginGeneration !== loginGeneration) {
          showFileImportModal.value = false
          resetImportQueueState()
        }
        return
      }
      const sourceId = result.sourceId

      const scope = submitUserId && submitDeviceId
        ? { userId: submitUserId, serverDeviceId: submitDeviceId }
        : null
      recordRecentFileVisit(scope, payload.subjectId, sourceId)
      options.onImported()

      importProgress.value = 95
      importStage.value = t({ 'zh-CN': '正在刷新资料列表…', en: 'Refreshing library…', ja: '資料一覧を更新中…' })
      await sourceStore.loadSources().catch(() => undefined)
      if (!isCurrentSubmitScope()) {
        if (!options.isUnmounted() && authStore.loginGeneration !== loginGeneration) {
          showFileImportModal.value = false
          resetImportQueueState()
        }
        return
      }

      importProgress.value = 100
      importStage.value = t({ 'zh-CN': '导入完成', en: 'Import complete', ja: '取り込み完了' })
      ElNotification({
        title: t({ 'zh-CN': '已导入资料', en: 'File imported', ja: '資料を取り込みました' }),
        message: t({ 'zh-CN': '「{name}」已归档至所选学科。', en: '“{name}” has been added to the subject.', ja: '「{name}」を科目に追加しました。' }, { name: createdTitle }),
        type: 'success',
        position: 'top-right',
      })

      const remainingQueue = importFileQueue.value.slice(1)
      showFileImportModal.value = false
      if (remainingQueue.length > 0) {
        await nextTick()
        if (!isCurrentSubmitScope()) {
          if (!options.isUnmounted() && authStore.loginGeneration !== loginGeneration) {
            showFileImportModal.value = false
            resetImportQueueState()
          }
          return
        }
        importFileQueue.value = remainingQueue
        importCurrentIndex.value += 1
        activeImportFile.value = remainingQueue[0]
        importProgress.value = 0
        importStage.value = ''
        showFileImportModal.value = true
      } else {
        resetImportQueueState()
      }
    } catch (error: unknown) {
      if (!isCurrentSubmitScope()) {
        if (!options.isUnmounted() && authStore.loginGeneration !== loginGeneration) {
          showFileImportModal.value = false
          resetImportQueueState()
        }
        return
      }
      console.error('导入资料失败', error)
      importProgress.value = 0
      importStage.value = ''
      ElNotification({
        title: t({ 'zh-CN': '导入资料失败', en: 'Could not import file', ja: '資料を取り込めませんでした' }),
        message: error instanceof Error ? error.message : t({ 'zh-CN': '导入失败，请重试', en: 'Import failed. Try again.', ja: '取り込みに失敗しました。もう一度お試しください。' }),
        type: 'error',
        position: 'top-right',
      })
    } finally {
      if (authStore.loginGeneration === loginGeneration && attemptGen === importAttemptGeneration) {
        isImportingFile.value = false
      }
    }
  }

  const resetFileImport = () => {
    importAttemptGeneration += 1
    pageDragDepth.value = 0
    showFileImportModal.value = false
    isImportingFile.value = false
    resetImportQueueState()
  }

  return {
    pageDragDepth,
    showFileImportModal,
    importFileQueue,
    activeImportFile,
    isImportingFile,
    importProgress,
    importStage,
    fileImportModalTitle,
    resetPageDragDepth,
    openQuickImportDialog,
    handlePageDragEnter,
    handlePageDragOver,
    handlePageDragLeave,
    handlePageDrop,
    handleImportFileCancel,
    handleImportFileSubmit,
    resetFileImport,
  }
}
