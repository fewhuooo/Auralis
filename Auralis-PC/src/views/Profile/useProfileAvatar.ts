import { computed, ref, watch } from 'vue'
import { ElMessageBox, ElNotification } from 'element-plus'
import { SyncScopeChangedError } from '@/api/request'
import { t } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { extractErrorDetail } from './profileErrors'
import { profileMessages } from './profileMessages'

export function useProfileAvatar() {
  const authStore = useAuthStore()
  const userAvatarUrl = computed(() => authStore.avatarUrl)
  const avatarFileInputRef = ref<HTMLInputElement | null>(null)
  const isAvatarBusy = ref(false)

  const loadAvatar = async () => {
    // authStore.loadAvatar() encapsulates IndexedDB avatar cache fallback and useAuthApi.getAvatarBlob() sync
    await authStore.loadAvatar()
  }

  const triggerAvatarUpload = () => {
    if (isAvatarBusy.value) return
    avatarFileInputRef.value?.click()
  }

  const handleAvatarFileSelected = async (event: Event) => {
    const target = event.target as HTMLInputElement
    const file = target.files?.[0]
    if (!file || isAvatarBusy.value) {
      target.value = ''
      return
    }

    const mime = file.type?.toLowerCase() || ''
    if (!mime.includes('png') && !mime.includes('jpeg') && !mime.includes('jpg')) {
      ElNotification({
        title: t(profileMessages.unsupportedImage),
        message: t(profileMessages.imageFormats),
        type: 'warning',
        duration: 3000,
      })
      target.value = ''
      return
    }

    if (file.size > 5 * 1024 * 1024) {
      ElNotification({
        title: t(profileMessages.imageTooLarge),
        message: t(profileMessages.avatarSizeLimit),
        type: 'warning',
        duration: 3000,
      })
      target.value = ''
      return
    }

    const generation = authStore.loginGeneration
    isAvatarBusy.value = true
    try {
      await authStore.uploadAvatar(file)
      if (authStore.loginGeneration !== generation) return
      ElNotification({
        title: t(profileMessages.avatarUpdated),
        message: t(profileMessages.avatarSynced),
        type: 'success',
        duration: 2500,
      })
    } catch (err: unknown) {
      if (authStore.loginGeneration !== generation) return
      ElNotification({
        title: t(profileMessages.avatarUploadFailed),
        message: extractErrorDetail(err, t(profileMessages.avatarUploadRetry)),
        type: 'error',
        duration: 3500,
      })
    } finally {
      if (authStore.loginGeneration === generation) {
        isAvatarBusy.value = false
      }
      target.value = ''
    }
  }

  const resetAvatar = async () => {
    if (isAvatarBusy.value) return
    const generation = authStore.loginGeneration
    isAvatarBusy.value = true
    try {
      try {
        await ElMessageBox.confirm(t(profileMessages.confirmResetAvatar), t(profileMessages.resetAvatar), {
          confirmButtonText: t(profileMessages.reset),
          cancelButtonText: t(profileMessages.cancel),
          type: 'warning',
        })
      } catch {
        return
      }
      if (authStore.loginGeneration !== generation) return

      await authStore.resetAvatar()
      if (authStore.loginGeneration !== generation) return
      ElNotification({
        title: t(profileMessages.avatarReset),
        message: t(profileMessages.avatarResetDescription),
        type: 'info',
        duration: 2500,
      })
    } catch (err: unknown) {
      if (authStore.loginGeneration !== generation || err instanceof SyncScopeChangedError) return
      ElNotification({
        title: t(profileMessages.avatarResetFailed),
        message: extractErrorDetail(err, t(profileMessages.networkRetry)),
        type: 'error',
        duration: 3000,
      })
    } finally {
      if (authStore.loginGeneration === generation) {
        isAvatarBusy.value = false
      }
    }
  }

  watch(() => authStore.loginGeneration, () => {
    isAvatarBusy.value = false
    if (avatarFileInputRef.value) {
      avatarFileInputRef.value.value = ''
    }
  }, { flush: 'sync' })

  return {
    userAvatarUrl,
    avatarFileInputRef,
    isAvatarBusy,
    loadAvatar,
    triggerAvatarUpload,
    handleAvatarFileSelected,
    resetAvatar,
  }
}
