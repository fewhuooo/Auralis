import { computed, nextTick, ref, type Ref } from 'vue'
import { ElNotification } from 'element-plus'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import { validateUploadFile } from '@/utils/filePreview'
import {
  isValidRegistrationTitle,
  sanitizeRegistrationTitle,
  uploadAndRegisterFileSource,
} from '@/composables/useFileRegistration'
import { extractErrorMessage } from './assetFormatters'
import type { NavState, RegisterSubmitPayload } from './assetTypes'

interface UseAssetImportQueueOptions {
  activeNav: Ref<NavState>
  getLocalResetEpoch: () => number
  isScopeActive: (generation: unknown, resetEpoch: number) => boolean
  closeContextMenu: () => void
  closeSortMenu: () => void
  onCreatedItem: (key: string) => void
}

export function useAssetImportQueue(options: UseAssetImportQueueOptions) {
  const authStore = useAuthStore()
  const assetStore = useAssetStore()
  const sourceStore = useSourceStore()
  const docStore = useDocumentProcessingStore()

  // Sequential 1 / N import queue state
  const importQueue = ref<File[]>([])
  const importIndex = ref(0)
  const importDefaultSubjectId = ref('')
  const showRegisterModal = ref(false)
  const isUploading = ref(false)
  const uploadProgress = ref(0)
  const uploadStatusText = ref('')

  const activeImportFile = computed(() => importQueue.value[importIndex.value] ?? null)

  const registerDialogTitle = computed(() => {
    if (importQueue.value.length > 1) {
      return t(
        { 'zh-CN': '导入文件 ({current} / {total})', en: 'Import file ({current} / {total})', ja: 'ファイルを取り込む ({current} / {total})' },
        { current: importIndex.value + 1, total: importQueue.value.length },
      )
    }
    return t({ 'zh-CN': '导入文件', en: 'Import file', ja: 'ファイルを取り込む' })
  })

  const registerDialogSubmitText = computed(() => {
    if (importQueue.value.length > 1 && importIndex.value + 1 < importQueue.value.length) {
      return t({ 'zh-CN': '确认并继续下一个', en: 'Confirm and continue', ja: '確定して次へ' })
    }
    return t({ 'zh-CN': '确认导入', en: 'Confirm import', ja: '取り込みを確定' })
  })

  const openImportDialog = (preferredSubjectId?: string) => {
    if (isUploading.value) return
    options.closeContextMenu()
    options.closeSortMenu()
    importQueue.value = []
    importIndex.value = 0
    uploadProgress.value = 0
    uploadStatusText.value = ''
    importDefaultSubjectId.value =
      preferredSubjectId ??
      (options.activeNav.value.kind === 'subject' ? options.activeNav.value.subjectId : '')
    showRegisterModal.value = true
  }

  const enqueueImportFiles = async (rawFiles: File[], preferredSubjectId?: string) => {
    if (isUploading.value) return
    const enqueueGeneration = authStore.loginGeneration
    const enqueueResetEpoch = options.getLocalResetEpoch()
    const validFiles: File[] = []
    const rejectedReasons: string[] = []

    for (const file of rawFiles) {
      try {
        validateUploadFile(file)
        validFiles.push(file)
      } catch (error) {
        rejectedReasons.push(`${file.name}: ${extractErrorMessage(error, t({ 'zh-CN': '不支持该文件格式', en: 'Unsupported file format', ja: '未対応のファイル形式です' }))}`)
      }
    }

    if (rejectedReasons.length > 0) {
      ElNotification({
        title: validFiles.length > 0
          ? t({ 'zh-CN': '部分文件已跳过', en: 'Some files skipped', ja: '一部のファイルをスキップしました' })
          : t({ 'zh-CN': '文件无法导入', en: 'Cannot import file', ja: 'ファイルを取り込めません' }),
        message: rejectedReasons[0],
        type: 'warning',
      })
    }

    if (validFiles.length === 0) return

    importDefaultSubjectId.value =
      preferredSubjectId ??
      (options.activeNav.value.kind === 'subject' ? options.activeNav.value.subjectId : '')
    importQueue.value = validFiles
    importIndex.value = 0
    uploadProgress.value = 0
    uploadStatusText.value = ''

    showRegisterModal.value = false
    await nextTick()
    if (!options.isScopeActive(enqueueGeneration, enqueueResetEpoch) || isUploading.value) return
    showRegisterModal.value = true
  }

  const handleDialogSelectMultiple = async (payload: { files: File[]; subjectId: string }) => {
    if (isUploading.value) return
    await enqueueImportFiles(payload.files, payload.subjectId || undefined)
  }

  const handleRegisterSubmit = async (payload: RegisterSubmitPayload) => {
    const createdTitle = sanitizeRegistrationTitle(payload.name)
    if (!payload.file || !payload.subjectId || !isValidRegistrationTitle(payload.name, createdTitle) || isUploading.value) return

    const submitGeneration = authStore.loginGeneration
    const submitResetEpoch = options.getLocalResetEpoch()
    const submitUserId = authStore.user?.id
    const submitDeviceId = authStore.serverDeviceId
    const isCurrentSubmitScope = () => options.isScopeActive(submitGeneration, submitResetEpoch)
    const cleanupScope = submitUserId && submitDeviceId ? { userId: submitUserId, serverDeviceId: submitDeviceId } : undefined
    isUploading.value = true
    uploadProgress.value = 0
    uploadStatusText.value = t({ 'zh-CN': '正在准备文件...', en: 'Preparing file…', ja: 'ファイルを準備中…' })

    try {
      validateUploadFile(payload.file)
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
          uploadProgress.value = percent
          if (stage) uploadStatusText.value = stage
        },
        onBeforeCreateSource: () => {
          uploadStatusText.value = t({ 'zh-CN': '正在保存资料记录...', en: 'Saving material record…', ja: '資料レコードを保存中…' })
        },
      })
      if (result.status === 'stale' || !isCurrentSubmitScope()) return
      const createdId = result.sourceId

      const hasNext = importIndex.value + 1 < importQueue.value.length
      showRegisterModal.value = false
      uploadProgress.value = 0
      uploadStatusText.value = ''
      options.onCreatedItem(`file:${createdId}`)

      void docStore.refresh()

      if (hasNext) {
        importDefaultSubjectId.value = payload.subjectId
        await nextTick()
        if (!isCurrentSubmitScope()) return
        importIndex.value += 1
        showRegisterModal.value = true
        return
      }

      importQueue.value = []
      importIndex.value = 0
      ElNotification({
        title: t({ 'zh-CN': '导入完成', en: 'Import complete', ja: '取り込み完了' }),
        message: t({ 'zh-CN': '{name} 已加入资料库并排队解析', en: '{name} added to library and queued for processing', ja: '{name} をライブラリに追加し、解析キューに登録しました' }, { name: createdTitle }),
        type: 'success',
      })
    } catch (err: unknown) {
      if (!isCurrentSubmitScope()) return
      uploadProgress.value = 0
      uploadStatusText.value = ''
      ElNotification({
        title: t({ 'zh-CN': '导入失败', en: 'Import failed', ja: '取り込みに失敗しました' }),
        message: extractErrorMessage(err, t({ 'zh-CN': '文件导入失败，请稍后重试', en: 'File import failed. Please try again later.', ja: 'ファイルの取り込みに失敗しました。後でもう一度お試しください' })),
        type: 'error',
      })
    } finally {
      if (isCurrentSubmitScope()) {
        isUploading.value = false
      }
    }
  }

  const handleRegisterCancel = () => {
    showRegisterModal.value = false
    importQueue.value = []
    importIndex.value = 0
    uploadProgress.value = 0
    uploadStatusText.value = ''
  }

  const resetImportQueueState = () => {
    showRegisterModal.value = false
    importDefaultSubjectId.value = ''
    importQueue.value = []
    importIndex.value = 0
    isUploading.value = false
    uploadProgress.value = 0
    uploadStatusText.value = ''
  }

  return {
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
  }
}
