<template>
  <div class="display-sync-stack">
    <section
      v-for="group in settingGroups"
      :id="`profile-section-${group.id}`"
      :key="group.id"
      class="settings-group"
      :aria-labelledby="`profile-group-${group.id}`"
    >
      <div class="group-header">
        <h3 :id="`profile-group-${group.id}`" class="group-title setting-label-with-icon">
          <component :is="group.icon" class="setting-icon" aria-hidden="true" />
          {{ t(group.title) }}
        </h3>
      </div>
      <div class="group-items">
        <div
          v-for="item in group.items"
          :key="item.id"
          class="settings-row"
        >
          <div class="row-info">
            <span class="row-label setting-label-with-icon">
              <component :is="item.icon" class="setting-icon" aria-hidden="true" />
              {{ t(item.label) }}
            </span>
          </div>

          <div class="row-control" :class="{ 'sync-status-controls': item.id === 'sync_status' }">
            <button
              v-if="item.type === 'toggle'"
              class="toggle-btn"
              type="button"
              role="switch"
              :aria-checked="item.value"
              :aria-label="t(item.label)"
              :class="{ 'is-on': item.value }"
              @click="handleToggle(item)"
            >
              <span class="toggle-knob"></span>
            </button>

            <div v-else-if="item.id === 'lang'" :ref="setLangDropdownRef" class="custom-select-wrap">
              <button
                type="button"
                class="custom-select-trigger"
                aria-haspopup="listbox"
                :aria-expanded="showLangMenu"
                :aria-label="t(item.label)"
                @click="showLangMenu = !showLangMenu"
              >
                <span>{{ activeLocaleLabel }}</span>
                <IconChevronDown :size="14" :stroke-width="2" class="select-chevron" :class="{ 'is-open': showLangMenu }" />
              </button>
              <div v-if="showLangMenu" class="custom-select-menu" role="listbox" :aria-label="t(item.label)">
                <button
                  v-for="option in localeOptions"
                  :key="option.value"
                  type="button"
                  role="option"
                  class="custom-select-option"
                  :class="{ 'is-active': locale === option.value }"
                  :aria-selected="locale === option.value"
                  @click="selectLocale(option.value)"
                >
                  <span>{{ option.label }}</span>
                  <IconCheck v-if="locale === option.value" :size="14" :stroke-width="2.2" />
                </button>
              </div>
            </div>

            <div
              v-else-if="item.id === 'font_size'"
              class="segmented-control"
              role="radiogroup"
              :aria-label="t(item.label)"
            >
              <button
                v-for="sizeOpt in fontSizeOptions"
                :key="sizeOpt.value"
                type="button"
                role="radio"
                class="segmented-btn"
                :class="{ 'is-active': settingsStore.fontSize === sizeOpt.value }"
                :aria-checked="settingsStore.fontSize === sizeOpt.value"
                @click="settingsStore.setFontSize(sizeOpt.value)"
              >
                {{ t(sizeOpt.label) }}
              </button>
            </div>

            <template v-else>
              <div
                class="status-pill-badge"
                :class="`is-${syncStatusLevel}`"
              >
                <span class="status-dot-indicator"></span>
                <span>{{ syncStatusText }}</span>
              </div>
              <button
                class="action-btn primary"
                type="button"
                :disabled="syncStore.isSyncing || syncButtonMessage === profileMessages.syncingButton"
                @click="handleSyncNow"
              >
                {{ t(syncButtonMessage) }}
              </button>
            </template>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref, shallowRef, watch } from 'vue'
import {
  IconActivity,
  IconCheck,
  IconChevronDown,
  IconCloud,
  IconDeviceDesktop,
  IconLanguage,
  IconLayoutRows,
  IconMoon,
  IconRefresh,
  IconTextSize,
  type Icon,
} from '@tabler/icons-vue'
import { ElNotification } from 'element-plus'
import { SyncScopeChangedError } from '@/api/request'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import { locale, localeOptions, setLocale, t, type Message } from '@/i18n'
import { autoSyncEnabled, setAutoSyncEnabled } from '@/services/desktopPreferences'
import { isOfflineTransportFailure } from '@/services/localCore'
import { useAuthStore } from '@/store/useAuthStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { useSettingsStore } from '@/store/useSettingsStore'
import { SyncOfflineError, useSyncStore } from '@/store/useSyncStore'
import { profileMessages } from '../profileMessages'

const props = defineProps<{
  refreshStats: () => Promise<void>
}>()

const authStore = useAuthStore()
const settingsStore = useSettingsStore()
const pomodoroStore = usePomodoroStore()
const syncStore = useSyncStore()

const fontSizeOptions: ReadonlyArray<{ value: '12px' | '14px' | '16px'; label: Message }> = [
  { value: '12px', label: profileMessages.fontSmall },
  { value: '14px', label: profileMessages.fontMedium },
  { value: '16px', label: profileMessages.fontLarge },
]

const showLangMenu = ref(false)
const langDropdownRef = ref<{ contains: (target: Node | null) => boolean } | null>(null)
const activeLocaleLabel = computed(() => localeOptions.find(opt => opt.value === locale.value)?.label || locale.value)

function setLangDropdownRef(el: unknown) {
  langDropdownRef.value =
    el && typeof el === 'object' && 'contains' in el
      ? (el as { contains: (target: Node | null) => boolean })
      : null
}

function selectLocale(nextLocale: string) {
  setLocale(nextLocale)
  showLangMenu.value = false
}

const hasPendingFocusSessions = computed(() => pomodoroStore.pendingSessions.length > 0)
const isNetworkOnline = ref(typeof navigator !== 'undefined' ? navigator.onLine : true)

const syncStatusLevel = computed<'offline' | 'error' | 'warning' | 'ready'>(() => {
  if (!isNetworkOnline.value) return 'offline'
  if (syncStore.lastSyncError || syncStore.reviewSyncError) return 'error'
  if (syncStore.resetRequired || !autoSyncEnabled.value || hasPendingFocusSessions.value) return 'warning'
  return 'ready'
})

const syncStatusText = computed(() => {
  if (syncStore.isSyncing) return t(profileMessages.syncing)
  if (!isNetworkOnline.value) return t(profileMessages.offline)
  if (syncStore.lastSyncError) return t(profileMessages.syncError, { error: syncStore.lastSyncError })
  if (syncStore.reviewSyncError) return syncStore.reviewSyncError
  if (syncStore.resetRequired) return t(profileMessages.resetRequired)
  if (!autoSyncEnabled.value) return t(profileMessages.syncPaused)
  if (hasPendingFocusSessions.value) return t(profileMessages.pendingFocus)
  return t(profileMessages.synced)
})

type ToggleSetting = { id: 'dark' | 'compact' | 'auto_sync'; label: Message; type: 'toggle'; value: boolean }
type SettingItem = (ToggleSetting | { id: 'lang' | 'font_size' | 'sync_status'; label: Message; type: 'select' | 'status' }) & { icon: Icon }

const settingGroups = reactive<{ id: string; title: Message; icon: Icon; items: SettingItem[] }[]>([
  {
    id: 'display',
    title: profileMessages.display,
    icon: IconDeviceDesktop,
    items: [
      { id: 'dark', label: profileMessages.darkMode, icon: IconMoon, type: 'toggle', get value() { return settingsStore.isDark } },
      { id: 'compact', label: profileMessages.compactLayout, icon: IconLayoutRows, type: 'toggle', get value() { return settingsStore.compactLayout } },
      { id: 'lang', label: profileMessages.interfaceLanguage, icon: IconLanguage, type: 'select' },
      { id: 'font_size', label: profileMessages.baseFontSize, icon: IconTextSize, type: 'select' },
    ],
  },
  {
    id: 'sync',
    title: profileMessages.syncAndData,
    icon: IconCloud,
    items: [
      { id: 'sync_status', label: profileMessages.syncStatus, icon: IconActivity, type: 'status' },
      { id: 'auto_sync', label: profileMessages.autoSync, icon: IconRefresh, type: 'toggle', get value() { return autoSyncEnabled.value } },
    ],
  },
])

const syncButtonMessage = shallowRef(profileMessages.syncNow)
let syncFeedbackTimer: ReturnType<typeof setTimeout> | undefined
let isComponentMounted = true

const handleToggle = (item: ToggleSetting) => {
  if (item.id === 'dark') {
    settingsStore.toggleDark()
    return
  }
  if (item.id === 'compact') {
    settingsStore.compactLayout = !settingsStore.compactLayout
    return
  }
  const enabled = !item.value
  setAutoSyncEnabled(enabled)
  ElNotification({
    title: t(profileMessages.settingsUpdated),
    message: t(enabled ? profileMessages.preferenceEnabled : profileMessages.preferenceDisabled, { label: t(item.label) }),
    type: 'success',
    duration: 2000,
  })
}

const handleSyncNow = async () => {
  if (syncStore.isSyncing || syncButtonMessage.value === profileMessages.syncingButton) return
  const generation = authStore.loginGeneration
  clearTimeout(syncFeedbackTimer)
  syncButtonMessage.value = profileMessages.syncingButton
  try {
    await syncStore.flushNow()
    if (authStore.loginGeneration !== generation) return
    const assetUploadStatus = await syncStore.getUnfinishedAssetUploadStatus()
    await props.refreshStats()
    if (authStore.loginGeneration !== generation) return
    if (assetUploadStatus) {
      const failed = assetUploadStatus === 'failed'
      syncButtonMessage.value = failed ? profileMessages.syncFailedButton : profileMessages.pendingAssetUpload
      ElNotification({
        title: t(failed ? profileMessages.failedAssetUpload : profileMessages.pendingAssetUpload),
        message: t(failed ? profileMessages.failedAssetDescription : profileMessages.pendingAssetDescription),
        type: failed ? 'error' : 'warning',
        duration: 3000,
      })
      return
    }
    if (hasPendingFocusSessions.value) {
      syncButtonMessage.value = profileMessages.pendingRecordsButton
      ElNotification({ title: t(profileMessages.pendingFocusUpload), message: t(profileMessages.pendingFocusDescription), type: 'warning', duration: 3000 })
      return
    }
    if (syncStore.lastSyncError) {
      syncButtonMessage.value = profileMessages.syncFailedButton
      ElNotification({ title: t(profileMessages.syncFailed), message: syncStore.lastSyncError, type: 'error', duration: 3000 })
      return
    }
    syncButtonMessage.value = profileMessages.syncSucceededButton
    ElNotification({ title: t(profileMessages.syncCompleted), message: t(profileMessages.syncCompletedDescription), type: 'success', duration: 3000 })
  } catch (e: unknown) {
    if (authStore.loginGeneration !== generation || e instanceof SyncScopeChangedError) return
    syncButtonMessage.value = profileMessages.syncFailedButton
    const isOffline = e instanceof SyncOfflineError
      || (typeof navigator !== 'undefined' && navigator.onLine === false && isOfflineTransportFailure(e))
    const message = isOffline ? profileMessages.syncOfflineDescription : profileMessages.syncFailedDescription
    ElNotification({ title: t(profileMessages.syncFailed), message: t(message), type: 'error', duration: 3000 })
  } finally {
    if (isComponentMounted && authStore.loginGeneration === generation) {
      syncFeedbackTimer = setTimeout(() => {
        if (isComponentMounted && authStore.loginGeneration === generation) {
          syncButtonMessage.value = profileMessages.syncNow
        }
      }, 2500)
    }
  }
}

watch(() => authStore.loginGeneration, () => {
  clearTimeout(syncFeedbackTimer)
  syncButtonMessage.value = profileMessages.syncNow
}, { flush: 'sync' })

const handleOnlineStatusChange = () => {
  isNetworkOnline.value = typeof navigator !== 'undefined' ? navigator.onLine : true
}

const handleWindowPointerDown = (event: MouseEvent) => {
  if (!showLangMenu.value) return
  const target = event.target as Node | null
  if (langDropdownRef.value && target && langDropdownRef.value.contains(target)) return
  showLangMenu.value = false
}

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
  if (event.key === 'Escape' && showLangMenu.value) {
    showLangMenu.value = false
  }
}

onMounted(() => {
  window.addEventListener('online', handleOnlineStatusChange)
  window.addEventListener('offline', handleOnlineStatusChange)
  window.addEventListener('mousedown', handleWindowPointerDown)
  window.addEventListener('keydown', handleWindowKeydown)
})

onUnmounted(() => {
  isComponentMounted = false
  clearTimeout(syncFeedbackTimer)
  window.removeEventListener('online', handleOnlineStatusChange)
  window.removeEventListener('offline', handleOnlineStatusChange)
  window.removeEventListener('mousedown', handleWindowPointerDown)
  window.removeEventListener('keydown', handleWindowKeydown)
})
</script>

<style scoped>
.display-sync-stack {
  display: flex;
  flex-direction: column;
  gap: calc(16px - var(--layout-gap-reduction, 0px));
}

.group-items {
  padding: 2px 0 0;
}

.sync-status-controls {
  gap: 10px;
  min-width: 0;
  flex-shrink: 1;
  flex-wrap: wrap;
}

.sync-status-controls .status-pill-badge {
  min-width: 0;
  overflow-wrap: anywhere;
}

/* Custom Language Dropdown */
.custom-select-wrap {
  position: relative;
}

.custom-select-trigger {
  height: 34px;
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  min-width: 136px;
  padding: 0 10px 0 12px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-primary);
  font-family: inherit;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.custom-select-trigger:hover {
  border-color: var(--olive-accent);
  background: var(--surface-card);
}

.select-chevron {
  color: var(--ink-muted);
  transition: transform 0.16s ease;
}

.select-chevron.is-open {
  transform: rotate(180deg);
}

.custom-select-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  min-width: 152px;
  padding: 6px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-popover);
}

html.dark .custom-select-menu {
  background: #2A2926;
  border-color: rgba(255, 255, 255, 0.11);
}

.custom-select-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-primary);
  font-family: inherit;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.custom-select-option:hover {
  background: var(--surface-subtle);
}

.custom-select-option.is-active {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

/* Segmented Control (Font size) */
.segmented-control {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px;
  border-radius: 10px;
  background: var(--surface-subtle);
  border: none;
}

html.dark .segmented-control {
  background: rgba(0, 0, 0, 0.24);
}

.segmented-btn {
  height: 28px;
  padding: 0 11px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-family: inherit;
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.segmented-btn:hover:not(:disabled) {
  color: var(--ink-primary);
}

.segmented-btn.is-active {
  background: var(--surface-card);
  color: var(--accent-text-emphasis);
  font-weight: 600;
  box-shadow: var(--card-shadow-minimal);
}

html.dark .segmented-btn.is-active {
  background: #2E2D2A;
}

.segmented-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* Status Pill */
.status-pill-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--color-primary-light);
  border: none;
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--accent-text-emphasis);
  font-weight: 500;
}

.status-dot-indicator {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--olive-accent);
  flex-shrink: 0;
}

.status-pill-badge.is-ready {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.status-pill-badge.is-ready .status-dot-indicator {
  background: var(--olive-accent);
}

.status-pill-badge.is-warning {
  background: var(--due-tint);
  color: var(--due-accent);
}

.status-pill-badge.is-warning .status-dot-indicator {
  background: var(--due-accent);
}

.status-pill-badge.is-error {
  background: var(--danger-tint);
  color: var(--danger-accent);
}

.status-pill-badge.is-error .status-dot-indicator {
  background: var(--danger-accent);
}

.status-pill-badge.is-offline {
  background: var(--surface-subtle);
  color: var(--ink-secondary);
}

.status-pill-badge.is-offline .status-dot-indicator {
  background: var(--ink-secondary);
}

.custom-select-trigger:focus-visible,
.custom-select-option:focus-visible,
.segmented-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}
</style>
