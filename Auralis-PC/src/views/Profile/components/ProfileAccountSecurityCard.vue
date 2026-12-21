<template>
  <section class="left-section-card account-card" aria-labelledby="profile-account-title">
    <h2 id="profile-account-title" class="account-card-title">{{ t(profileMessages.accountSecurity) }}</h2>

    <div class="account-section" role="group" aria-labelledby="profile-account-details-title">
      <div class="account-section-header">
        <h3 id="profile-account-details-title" class="account-section-title setting-label-with-icon">
          <IconId class="setting-icon" aria-hidden="true" />
          {{ t(profileMessages.accountProfile) }}
        </h3>
      </div>
      <div class="account-details account-section-body">
        <div class="account-detail">
          <span class="cell-label">{{ t(profileMessages.account) }}</span>
          <span class="cell-val">{{ accountName }}</span>
        </div>

        <div class="account-detail">
          <span class="cell-label">{{ t(profileMessages.userAvatar) }}</span>
          <div class="mini-avatar">
            <img v-if="userAvatarUrl" :src="userAvatarUrl" class="mini-avatar-img" :alt="t(profileMessages.avatar)" />
            <span v-else>{{ userInitial }}</span>
          </div>
          <div class="cell-actions">
            <button
              v-if="userAvatarUrl"
              type="button"
              class="cell-btn"
              :disabled="isAvatarBusy"
              :aria-label="t(profileMessages.resetAvatar)"
              @click="emit('resetAvatar')"
            >
              {{ t(profileMessages.reset) }}
            </button>
            <button
              type="button"
              class="cell-btn"
              :disabled="isAvatarBusy"
              :aria-label="t(profileMessages.changeAvatar)"
              @click="emit('changeAvatar')"
            >
              {{ t(profileMessages.change) }}
            </button>
          </div>
        </div>

        <div class="account-detail">
          <span class="cell-label">{{ t(profileMessages.password) }}</span>
          <span class="cell-sub">••••••••</span>
          <button
            type="button"
            class="cell-btn"
            :aria-label="t(profileMessages.editPassword)"
            @click="openPasswordModal"
          >
            {{ t(profileMessages.edit) }}
          </button>
        </div>
      </div>
    </div>

    <section class="account-sessions" aria-labelledby="profile-sessions-title">
      <div class="account-section-header">
        <h3 id="profile-sessions-title" class="account-section-title setting-label-with-icon">
          <IconDevices class="setting-icon" aria-hidden="true" />
          {{ t(profileMessages.devices) }}
        </h3>
        <div class="section-header-actions">
          <button
            type="button"
            class="icon-action-btn"
            :disabled="sessionsLoading"
            :title="t(profileMessages.refreshDevices)"
            :aria-label="t(profileMessages.refreshDevices)"
            @click="loadSessions"
          >
            <IconRefresh :size="13" :stroke-width="2" :class="{ 'is-spinning': sessionsLoading }" />
          </button>
          <button class="cell-btn" type="button" :disabled="isLoggingOut" @click="handleLogout">{{ t(profileMessages.signOut) }}</button>
        </div>
      </div>
      <div class="account-section-body">
        <p v-if="sessionsLoading && sessions.length === 0" class="session-empty">{{ t(profileMessages.loadingDevices) }}</p>
        <div v-else-if="sessionsError" class="session-error-row" role="alert">
          <p class="session-empty session-error">{{ sessionsError }}</p>
          <button type="button" class="inline-retry-btn" :disabled="sessionsLoading" @click="loadSessions">
            {{ t(profileMessages.retry) }}
          </button>
        </div>
        <p v-else-if="sessions.length === 0" class="session-empty">{{ t(profileMessages.noOtherDevices) }}</p>
        <div v-if="sessions.length > 0">
          <div v-for="session in sessions" :key="session.id || session.serverDeviceId" class="account-operation">
            <div class="row-info">
              <div class="session-title-line">
                <span class="row-label">{{ session.deviceName || session.platform || t(profileMessages.unknownDevice) }}</span>
                <span v-if="isCurrentSession(session)" class="session-current-pill">{{ t(profileMessages.currentDevice) }}</span>
              </div>
              <span class="row-desc">
                {{ t(profileMessages.lastActive, { platform: session.platform || t(profileMessages.unknownDate), date: formatSessionDate(session.lastUsedAt) }) }}
              </span>
            </div>
            <button
              v-if="session.id && !isCurrentSession(session)"
              class="cell-btn danger"
              type="button"
              :disabled="revokingSessionIds.has(session.id)"
              @click="handleRevokeSession(session)"
            >
              {{ t(revokingSessionIds.has(session.id) ? profileMessages.revoking : profileMessages.revoke) }}
            </button>
          </div>
        </div>
      </div>
    </section>

    <section class="danger-zone" aria-labelledby="profile-reset-title">
      <div class="account-section-header">
        <h3 id="profile-reset-title" class="account-section-title setting-label-with-icon">
          <IconShieldLock class="setting-icon" aria-hidden="true" />
          {{ t(profileMessages.accountReset) }}
        </h3>
      </div>
      <div class="account-section-body">
        <div class="account-operation">
          <div class="row-info">
            <span class="row-label">{{ t(profileMessages.resetOfflineData) }}</span>
            <span class="row-desc">{{ t(profileMessages.resetOfflineDescription) }}</span>
          </div>
          <button
            class="cell-btn danger"
            type="button"
            :disabled="isResettingOffline"
            :aria-label="t(profileMessages.resetOfflineData)"
            @click="handleResetOfflineData"
          >
            {{ t(profileMessages.reset) }}
          </button>
        </div>
        <div class="account-operation">
          <div class="row-info">
            <span class="row-label">{{ t(profileMessages.closeAccount) }}</span>
            <span class="row-desc">{{ t(profileMessages.closeAccountDescription) }}</span>
          </div>
          <button
            class="cell-btn danger"
            type="button"
            :disabled="isDeletingAccount"
            :aria-label="t(profileMessages.closeAccount)"
            @click="handleDeleteAccount"
          >
            {{ t(profileMessages.close) }}
          </button>
        </div>
      </div>
    </section>

    <ChangePasswordDialog
      v-model="showPasswordModal"
      :submitting="pwdSubmitting"
      :error-message="pwdError"
      @clear-error="pwdError = ''"
      @submit="submitPasswordChange"
    />
  </section>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { IconDevices, IconId, IconRefresh, IconShieldLock } from '@tabler/icons-vue'
import { ElMessageBox, ElNotification } from 'element-plus'
import type { SessionResponse } from '@/api/useAuthApi'
import { SyncScopeChangedError } from '@/api/request'
import ChangePasswordDialog from '@/components/profile/ChangePasswordDialog.vue'
import { locale, t } from '@/i18n'
import { useAuthStore } from '@/store/useAuthStore'
import { useSyncStore } from '@/store/useSyncStore'
import { extractErrorDetail } from '../profileErrors'
import { profileMessages } from '../profileMessages'

const props = defineProps<{
  accountName: string
  userInitial: string
  userAvatarUrl: string
  isAvatarBusy: boolean
  refreshStats: () => Promise<void>
}>()

const emit = defineEmits<{
  changeAvatar: []
  resetAvatar: []
}>()

const authStore = useAuthStore()
const syncStore = useSyncStore()
const router = useRouter()

const sessions = ref<SessionResponse[]>([])
const sessionsLoading = ref(false)
const sessionsError = ref<string | null>(null)
const revokingSessionIds = ref<Set<string>>(new Set())

// === Password Modal State & Methods ===
const showPasswordModal = ref(false)
const pwdSubmitting = ref(false)
const pwdError = ref('')

const openPasswordModal = () => {
  pwdError.value = ''
  showPasswordModal.value = true
}

const submitPasswordChange = async ({ oldPassword, newPassword }: { oldPassword: string; newPassword: string }) => {
  if (pwdSubmitting.value) return
  const generation = authStore.loginGeneration
  pwdError.value = ''
  pwdSubmitting.value = true
  try {
    const baseVersion = authStore.user?.version ?? 0
    await authStore.changePassword({
      baseVersion,
      currentPassword: oldPassword,
      newPassword: newPassword,
    })
    if (authStore.loginGeneration !== generation) return
    sessions.value = sessions.value.filter(isCurrentSession)
    showPasswordModal.value = false
    pwdSubmitting.value = false
    ElNotification({
      title: t(profileMessages.passwordChanged),
      message: t(profileMessages.passwordSessionsRevoked),
      type: 'success',
      duration: 4000,
    })
    void Promise.all([loadSessions(), authStore.fetchMe().catch(() => undefined)])
  } catch (err: unknown) {
    if (authStore.loginGeneration !== generation || err instanceof SyncScopeChangedError) return
    pwdError.value = extractErrorDetail(err, t(profileMessages.passwordUpdateFailed))
  } finally {
    if (authStore.loginGeneration === generation) pwdSubmitting.value = false
  }
}

const formatSessionDate = (value?: string) => {
  if (!value) return t(profileMessages.unknownDate)
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? t(profileMessages.unknownDate) : parsed.toLocaleString(locale.value, { dateStyle: 'short', timeStyle: 'short' })
}

const isCurrentSession = (session: SessionResponse) => Boolean(session.current || session.serverDeviceId === authStore.serverDeviceId)

let sessionsLoadGeneration = 0
const loadSessions = async () => {
  const generation = ++sessionsLoadGeneration
  sessionsLoading.value = true
  sessionsError.value = null
  try {
    const response = await authStore.listSessions()
    if (generation !== sessionsLoadGeneration) return
    sessions.value = response?.items ?? []
  } catch (error: unknown) {
    if (generation !== sessionsLoadGeneration || error instanceof SyncScopeChangedError) return
    sessionsError.value = error instanceof Error ? error.message : t(profileMessages.sessionsLoadFailed)
  } finally {
    if (generation === sessionsLoadGeneration) sessionsLoading.value = false
  }
}

const handleRevokeSession = async (session: SessionResponse) => {
  const sessionId = session.id
  if (!sessionId || isCurrentSession(session) || revokingSessionIds.value.has(sessionId)) return
  const generation = authStore.loginGeneration
  const deviceLabel = session.deviceName || session.platform || t(profileMessages.unknownDevice)
  const nextRevoking = new Set(revokingSessionIds.value)
  nextRevoking.add(sessionId)
  revokingSessionIds.value = nextRevoking
  try {
    try {
      await ElMessageBox.confirm(
        t(profileMessages.confirmRevokeSession, { device: deviceLabel }),
        t(profileMessages.revoke),
        {
          confirmButtonText: t(profileMessages.revoke),
          cancelButtonText: t(profileMessages.cancel),
          type: 'warning',
        },
      )
    } catch {
      return
    }
    if (authStore.loginGeneration !== generation) return

    await authStore.revokeSession(sessionId)
    if (authStore.loginGeneration !== generation) return
    sessions.value = sessions.value.filter((item) => item.id !== sessionId)
    ElNotification({ title: t(profileMessages.sessionRevoked), message: t(profileMessages.sessionRevokedDescription), type: 'success', duration: 3000 })
  } catch (error: unknown) {
    if (authStore.loginGeneration !== generation || error instanceof SyncScopeChangedError) return
    ElNotification({ title: t(profileMessages.sessionRevokeFailed), message: error instanceof Error ? error.message : t(profileMessages.retryLater), type: 'error', duration: 3000 })
  } finally {
    if (authStore.loginGeneration === generation) {
      const remaining = new Set(revokingSessionIds.value)
      remaining.delete(sessionId)
      revokingSessionIds.value = remaining
    }
  }
}

const isLoggingOut = ref(false)

const handleLogout = async () => {
  if (isLoggingOut.value) return
  const generation = authStore.loginGeneration
  isLoggingOut.value = true
  try {
    try {
      const action = await ElMessageBox.confirm(t(profileMessages.confirmSignOut), t(profileMessages.signOut), {
        confirmButtonText: t(profileMessages.confirmExit),
        cancelButtonText: t(profileMessages.cancel),
        type: 'warning',
      })
      if (action !== 'confirm') return
    } catch (error) {
      if (error !== 'cancel' && error !== 'close') {
        console.warn('[Profile] ElMessageBox confirm exception, aborting logout:', error)
      }
      return
    }
    if (authStore.loginGeneration !== generation) return

    try {
      await authStore.logout()
      if (authStore.isAuthenticated) return
      ElNotification({ title: t(profileMessages.signedOut), message: t(profileMessages.seeYouAgain), type: 'success', duration: 2000 })
    } catch (error) {
      if (error instanceof SyncScopeChangedError || authStore.isAuthenticated) return
      console.warn('[Profile] authStore.logout error, local session cleared:', error)
      ElNotification({ title: t(profileMessages.signOutError), message: t(profileMessages.signOutErrorDescription), type: 'warning', duration: 3000 })
    }
    await router.push('/login').catch(() => {
      if (!authStore.isAuthenticated && typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.assign('/login')
      }
    })
  } finally {
    if (authStore.loginGeneration === generation) {
      isLoggingOut.value = false
    }
  }
}

const isResettingOffline = ref(false)
const isDeletingAccount = ref(false)

const handleResetOfflineData = async () => {
  if (isResettingOffline.value) return
  const generation = authStore.loginGeneration
  isResettingOffline.value = true
  try {
    try {
      await ElMessageBox.confirm(
        t(profileMessages.confirmLocalReset),
        t(profileMessages.clearOfflineData),
        {
          confirmButtonText: t(profileMessages.resetOfflineAction),
          cancelButtonText: t(profileMessages.cancel),
          type: 'warning',
        },
      )
    } catch {
      return
    }
    if (authStore.loginGeneration !== generation) return

    await syncStore.resetOfflineData()
    if (authStore.loginGeneration !== generation) return
    ElNotification({
      title: t(profileMessages.offlineDataReset),
      message: t(profileMessages.offlineDataResync),
      type: 'warning',
      duration: 4000,
    })
    await props.refreshStats()
  } catch (error: unknown) {
    if (authStore.loginGeneration !== generation || error instanceof SyncScopeChangedError) return
    await props.refreshStats().catch(() => undefined)
    if (authStore.loginGeneration !== generation) return
    ElNotification({
      title: t(profileMessages.resetFailed),
      message: extractErrorDetail(error, t(profileMessages.offlineResetRetry)),
      type: 'error',
      duration: 4000,
    })
  } finally {
    if (authStore.loginGeneration === generation) {
      isResettingOffline.value = false
    }
  }
}

const handleDeleteAccount = async () => {
  if (isDeletingAccount.value) return
  const generation = authStore.loginGeneration
  let inputPwd = ''
  let deleted = false
  isDeletingAccount.value = true
  try {
    try {
      const result = await ElMessageBox.prompt(
        t(profileMessages.confirmAccountClose),
        t(profileMessages.accountCloseTitle),
        {
          confirmButtonText: t(profileMessages.confirmClose),
          cancelButtonText: t(profileMessages.cancel),
          type: 'warning',
          inputType: 'password',
          inputPlaceholder: t(profileMessages.accountPasswordPlaceholder),
          inputValidator: (value: string) => Boolean(value.trim()) || t(profileMessages.passwordRequired),
        },
      )
      inputPwd = result.value
    } catch {
      return
    }
    if (authStore.loginGeneration !== generation || !inputPwd.trim()) return

    const res = await authStore.deleteAccount({ password: inputPwd })
    if (authStore.loginGeneration !== generation) return
    deleted = true
    authStore.clearSession()
    ElNotification({
      title: t(profileMessages.accountCloseAccepted),
      message: t(profileMessages.accountCloseRequest, { id: res.id ? String(res.id).slice(0, 8) : t(profileMessages.referenceGenerated) }),
      type: 'warning',
      duration: 6000,
    })
  } catch (apiErr: unknown) {
    if (authStore.loginGeneration !== generation || apiErr instanceof SyncScopeChangedError) return
    ElNotification({
      title: t(profileMessages.accountCloseFailed),
      message: extractErrorDetail(apiErr, t(profileMessages.accountCloseFailedDescription)),
      type: 'error',
      duration: 4000,
    })
  } finally {
    if (authStore.loginGeneration === generation) {
      isDeletingAccount.value = false
    }
  }

  if (deleted && !authStore.isAuthenticated) {
    await router.push('/login').catch(() => {
      if (!authStore.isAuthenticated && typeof window !== 'undefined' && window.location.pathname !== '/login') {
        window.location.assign('/login')
      }
    })
  }
}

let isComponentMounted = true

watch(() => authStore.loginGeneration, () => {
  sessionsLoadGeneration += 1
  sessions.value = []
  sessionsError.value = null
  sessionsLoading.value = false
  revokingSessionIds.value = new Set()
  isLoggingOut.value = false
  isResettingOffline.value = false
  isDeletingAccount.value = false
  pwdError.value = ''
  pwdSubmitting.value = false
  showPasswordModal.value = false
}, { flush: 'sync' })

watch(() => authStore.loginGeneration, () => {
  if (!isComponentMounted || !authStore.token) return
  void loadSessions()
})

onMounted(() => {
  void loadSessions()
})

onUnmounted(() => {
  isComponentMounted = false
})
</script>

<style scoped>
/* Account & Security */
.account-card-title {
  margin: 0;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--hairline-divider);
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.account-section-title {
  margin: 0;
  color: var(--ink-primary);
  font-size: calc(13px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
}

.account-sessions,
.danger-zone {
  border-top: 1px solid var(--hairline-divider);
  padding-top: 12px;
}

.account-section-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 6px;
}

.section-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.account-section-title .setting-icon {
  color: var(--olive-accent);
}

.account-section-body {
  margin-left: 0;
}

.account-detail {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px 10px;
  min-height: 38px;
  padding-block: 6px;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
}

.account-detail + .account-detail {
  border-top: 1px solid var(--hairline-divider);
}

.cell-label {
  min-width: 4.8em;
  flex-shrink: 0;
  font-weight: 500;
  color: var(--ink-secondary);
}

.cell-val,
.cell-sub {
  flex: 1 1 80px;
  min-width: 0;
  overflow-wrap: anywhere;
}

.cell-val {
  color: var(--ink-primary);
  font-weight: 500;
}

.cell-sub {
  color: var(--ink-muted);
}

.mini-avatar {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: var(--olive-solid-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
  font-weight: 600;
  color: #FFFFFF;
  font-size: 12px;
  flex: 0 0 26px;
}

.mini-avatar-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.cell-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin-left: auto;
}

.account-detail > .cell-btn {
  margin-left: auto;
}

.cell-btn {
  padding: 4px 11px;
  border-radius: 8px;
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-secondary);
  cursor: pointer;
  font-family: inherit;
  flex-shrink: 0;
  white-space: nowrap;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.cell-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
  background: var(--surface-card);
  color: var(--accent-text-emphasis);
}

.cell-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.cell-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

.cell-btn.danger {
  border-color: var(--danger-ring);
  background: transparent;
  color: var(--danger-accent);
}

.cell-btn.danger:hover:not(:disabled) {
  background: var(--danger-tint);
  border-color: var(--danger-accent);
  color: var(--danger-accent);
}

.session-empty {
  margin: 4px 0 2px;
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  overflow-wrap: anywhere;
}

.session-error-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.session-error {
  color: var(--danger-accent);
}

.account-operation {
  display: flex;
  align-items: center;
  gap: 10px;
  padding-block: 8px;
}

.account-operation + .account-operation {
  border-top: 1px solid var(--hairline-divider);
}

.account-operation .row-label,
.account-operation .row-desc {
  overflow-wrap: anywhere;
}

.account-operation .row-label {
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
}

.session-title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 2px 8px;
  min-width: 0;
}

.session-current-pill {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--color-primary-light);
  border: none;
  color: var(--accent-text-emphasis);
}
</style>
