<template>
  <div class="profile-studio">
    <div class="profile-shell">
      <!-- ===== LEFT RAIL: 身份概览与账户安全 ===== -->
      <aside class="studio-left">
      <!-- 1. 用户基本资料 -->
      <ProfileIdentityCard
        :account-name="accountName"
        :user-initial="userInitial"
        :user-avatar-url="userAvatarUrl"
        :continuous-study-days="continuousStudyDays"
        :is-avatar-busy="isAvatarBusy"
        @change-avatar="triggerAvatarUpload"
      />

      <!-- 2–3. 核心学习指标与学科知识分布 -->
      <ProfileLearningStatsSection
        :core-stats="coreStats"
        :subjects="subjects"
        :stats-error="statsError"
        :loading="statsStore.isLoading"
        @refresh="loadStats"
      />

      <!-- 4. 账号与安全凭证管理 -->
      <ProfileAccountSecurityCard
        :account-name="accountName"
        :user-initial="userInitial"
        :user-avatar-url="userAvatarUrl"
        :is-avatar-busy="isAvatarBusy"
        :refresh-stats="loadStats"
        @change-avatar="triggerAvatarUpload"
        @reset-avatar="resetAvatar"
      />
    </aside>

    <!-- ===== RIGHT WORKSPACE: 分项设置 ===== -->
    <main class="studio-right">
      <div class="studio-right-inner">
        <h1 class="settings-title">{{ t(profileMessages.personalSettings) }}</h1>

        <!-- Display & Sync Settings Groups -->
        <ProfileDisplaySyncSection :refresh-stats="loadStats" />

        <!-- AI Settings & Usage -->
        <section id="profile-section-ai" class="settings-group" aria-labelledby="profile-ai-title">
          <div class="group-header">
            <h3 id="profile-ai-title" class="group-title setting-label-with-icon">
              <IconSparkles class="setting-icon" aria-hidden="true" />
              {{ t(profileMessages.aiSettings) }}
            </h3>
          </div>

          <div class="settings-row ai-overview-row">
            <div class="row-info">
              <span class="row-label setting-label-with-icon">
                <IconFileDescription class="setting-icon" aria-hidden="true" />
                {{ t(autoOverviewSetting.label) }}
              </span>
              <span id="profile-auto-overview-desc" class="row-desc">{{ t(profileMessages.autoOverviewDescription) }}</span>
            </div>
            <div class="row-control">
              <button
                class="toggle-btn"
                type="button"
                role="switch"
                :aria-checked="autoOverviewSetting.value"
                :aria-label="t(autoOverviewSetting.label)"
                aria-describedby="profile-auto-overview-desc"
                :class="{ 'is-on': autoOverviewSetting.value }"
                @click="handleToggle(autoOverviewSetting)"
              >
                <span class="toggle-knob"></span>
              </button>
            </div>
          </div>

          <div class="ai-settings-section" role="group" aria-labelledby="profile-ai-model-title">
            <div class="ai-subheader">
              <h4 id="profile-ai-model-title" class="group-title ai-subtitle setting-label-with-icon">
                <IconCpu class="setting-icon" aria-hidden="true" />
                {{ t(profileMessages.modelsAndServices) }}
              </h4>
            </div>

            <div class="ai-section-content">
              <div class="settings-row byok-field-row">
                <div class="row-info">
                  <label class="row-label setting-label-with-icon" for="profile-ai-provider">
                    <IconServer class="setting-icon" aria-hidden="true" />
                    {{ t(profileMessages.aiProvider) }}
                  </label>
                </div>
                <div class="row-control byok-control-wrap">
                  <input
                    id="profile-ai-provider"
                    v-model.lazy="customProvider"
                    type="text"
                    class="settings-input byok-input"
                    :placeholder="t(profileMessages.providerPlaceholder)"
                    :disabled="aiSettingsBusy"
                  />
                </div>
              </div>

              <div class="settings-row byok-field-row">
                <div class="row-info">
                  <label class="row-label setting-label-with-icon" for="profile-ai-base-url">
                    <IconLink class="setting-icon" aria-hidden="true" />
                    Base URL
                  </label>
                  <span id="profile-ai-base-url-hint" class="row-desc">
                    {{ t(canonicalAiProvider === 'OPENAI_COMPATIBLE' ? profileMessages.compatibleUrlRequired : profileMessages.defaultUrl) }}
                  </span>
                </div>
                <div class="row-control byok-control-wrap">
                  <input
                    id="profile-ai-base-url"
                    v-model="customBaseUrl"
                    type="text"
                    class="settings-input byok-input"
                    :placeholder="baseUrlPlaceholder"
                    :disabled="aiSettingsLoading"
                    aria-describedby="profile-ai-base-url-hint"
                  />
                </div>
              </div>

              <div class="settings-row byok-field-row">
                <div class="row-info">
                  <label class="row-label setting-label-with-icon" for="profile-ai-key">
                    <IconKey class="setting-icon" aria-hidden="true" />
                    API Key
                  </label>
                  <span v-if="!aiSettingsInitializing" id="profile-ai-key-status" class="row-desc">
                    {{ t(currentProviderHasKey ? profileMessages.keyConfigured : profileMessages.keyNotConfigured) }}
                  </span>
                </div>
                <div class="row-control byok-control-wrap">
                  <div class="api-key-input-wrapper">
                    <input
                      id="profile-ai-key"
                      v-model="customApiKey"
                      :type="showApiKey ? 'text' : 'password'"
                      class="settings-input byok-input byok-key-input"
                      :placeholder="t(currentProviderHasKey ? profileMessages.apiKeyConfiguredPlaceholder : profileMessages.apiKeyPlaceholder)"
                      :disabled="aiSettingsLoading"
                      :aria-describedby="aiSettingsInitializing ? undefined : 'profile-ai-key-status'"
                      autocomplete="new-password"
                    />
                    <button
                      type="button"
                      class="eye-toggle-btn"
                      :title="t(showApiKey ? profileMessages.hideKey : profileMessages.showKey)"
                      :aria-label="t(showApiKey ? profileMessages.hideKey : profileMessages.showKey)"
                      @click="showApiKey = !showApiKey"
                    >
                      <IconEyeOff v-if="showApiKey" :size="15" />
                      <IconEye v-else :size="15" />
                    </button>
                  </div>
                </div>
              </div>

              <div class="settings-row byok-field-row">
                <div class="row-info">
                  <label class="row-label setting-label-with-icon" for="profile-ai-model">
                    <IconMessages class="setting-icon" aria-hidden="true" />
                    {{ t(profileMessages.chatModel) }}
                  </label>
                </div>
                <div class="row-control byok-control-wrap">
                  <div class="byok-model-detect-group">
                    <input
                      id="profile-ai-model"
                      v-model="customChatModel"
                      type="text"
                      class="settings-input byok-input byok-model-input"
                      :placeholder="t(profileMessages.modelPlaceholder)"
                      :disabled="aiSettingsLoading"
                    />
                    <button
                      type="button"
                      class="action-btn byok-detect-btn"
                      :disabled="detectingModels || aiSettingsBusy"
                      @click="handleDetectModels"
                    >
                      {{ t(detectingModels ? profileMessages.detectingModels : profileMessages.detectModels) }}
                    </button>
                  </div>
                  <div v-if="detectedModels.length > 0" class="detected-models-tray">
                    <span class="tray-label">{{ t(profileMessages.modelCandidates, { count: detectedModels.length }) }}</span>
                    <div class="tray-chips">
                      <button
                        v-for="m in detectedModels"
                        :key="m"
                        type="button"
                        class="model-chip"
                        :class="{ 'is-selected': customChatModel === m }"
                        :aria-pressed="customChatModel === m"
                        @click="selectDetectedModel(m)"
                      >
                        {{ m }}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="byok-action-footer ai-section-content">
              <span v-if="aiSettingsLoadError" class="byok-tip is-error" role="alert">{{ aiSettingsLoadError }}</span>
              <span v-else class="byok-tip">{{ t(aiSettingsInitializing ? profileMessages.loadingAiSettings : profileMessages.saveBeforeTest) }}</span>
              <div class="byok-btn-group">
                <button
                  type="button"
                  class="action-btn"
                  :disabled="testingConnection || aiSettingsBusy"
                  @click="handleTestConnection"
                >
                  {{ t(testingConnection ? profileMessages.testingConnection : profileMessages.testConnection) }}
                </button>
                <button
                  type="button"
                  class="action-btn primary"
                  :disabled="aiSettingsBusy"
                  @click="handleSaveAiSettings"
                >
                  {{ t(aiSettingsLoading ? profileMessages.saving : profileMessages.saveAiSettings) }}
                </button>
              </div>
            </div>
          </div>

          <div class="ai-settings-section" role="group" aria-labelledby="profile-ai-usage-title">
            <div class="ai-subheader">
              <div class="ai-subheader-title-wrap">
                <h4 id="profile-ai-usage-title" class="group-title ai-subtitle setting-label-with-icon">
                  <IconGauge class="setting-icon" aria-hidden="true" />
                  {{ t(profileMessages.aiUsage) }}
                </h4>
                <span class="ai-usage-scope-note">{{ t(profileMessages.aiUsageScopeHint) }}</span>
              </div>
              <button
                type="button"
                class="icon-action-btn"
                :disabled="loadingAiUsage || !authStore.token"
                :title="t(profileMessages.refresh)"
                :aria-label="t(profileMessages.refresh)"
                @click="fetchAiUsage"
              >
                <IconRefresh :size="14" :stroke-width="2" :class="{ 'is-spinning': loadingAiUsage }" />
              </button>
            </div>

            <div class="ai-section-content">
              <div v-if="aiUsageError && aiUsage" class="inline-error-banner usage-inline-error" role="alert">
                <span class="inline-error-text">{{ aiUsageError }}</span>
                <button type="button" class="inline-retry-btn" :disabled="loadingAiUsage" @click="fetchAiUsage">
                  {{ t(profileMessages.retry) }}
                </button>
              </div>

              <div v-if="loadingAiUsage && !aiUsage" class="usage-loading">{{ t(profileMessages.loading) }}</div>
              <div v-else-if="aiUsageError && !aiUsage" class="usage-error" role="alert">
                <span>{{ aiUsageError }}</span>
                <button type="button" class="action-btn" @click="fetchAiUsage">{{ t(profileMessages.retry) }}</button>
              </div>
              <div v-else-if="!aiUsage" class="usage-empty">{{ t(profileMessages.aiUsageEmpty) }}</div>
              <div v-else class="usage-content">
                <!-- Hourly -->
                <div class="usage-card">
                  <div class="usage-card-header">
                    <div class="usage-header-left">
                      <span class="usage-plan-name">{{ t(profileMessages.hourlyLimit) }}</span>
                      <span class="usage-percent-badge" :class="{ 'is-low': hourlyUsagePercent < 20 }">
                        {{ t(profileMessages.remainingPercent, { percent: hourlyUsagePercent }) }}
                      </span>
                    </div>
                    <span class="usage-reset-tag">
                      {{ t(profileMessages.resetTime, { time: formatResetTime(aiUsage.hourly.resetAt, true) }) }}
                    </span>
                  </div>
                  <div
                    class="usage-progress-bar-wrap"
                    role="progressbar"
                    :aria-label="t(profileMessages.hourlyLimit)"
                    :aria-valuenow="hourlyUsagePercent"
                    aria-valuemin="0"
                    aria-valuemax="100"
                  >
                    <div
                      class="usage-progress-bar-fill"
                      :style="{ width: `${hourlyUsagePercent}%` }"
                      :class="{ 'is-low': hourlyUsagePercent < 20 }"
                    ></div>
                  </div>
                  <div class="usage-grid">
                    <div class="usage-stat-box">
                      <span class="usage-stat-label">{{ t(profileMessages.totalLimit) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.hourly.limitTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box">
                      <span class="usage-stat-label">{{ t(profileMessages.remainingLimit) }}</span>
                      <span class="usage-stat-val accent">{{ formatTokenCount(aiUsage.hourly.remainingTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box" :title="t(profileMessages.usageEstimation)">
                      <span class="usage-stat-label">{{ t(profileMessages.settledEstimate) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.hourly.chargedTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box" :title="t(profileMessages.reservedEstimation)">
                      <span class="usage-stat-label">{{ t(profileMessages.reservedEstimate) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.hourly.reservedTokens) }} token</span>
                    </div>
                  </div>
                </div>

                <!-- Daily -->
                <div class="usage-card">
                  <div class="usage-card-header">
                    <div class="usage-header-left">
                      <span class="usage-plan-name">{{ t(profileMessages.dailyLimit) }}</span>
                      <span class="usage-percent-badge" :class="{ 'is-low': dailyUsagePercent < 20 }">
                        {{ t(profileMessages.remainingPercent, { percent: dailyUsagePercent }) }}
                      </span>
                    </div>
                    <span class="usage-reset-tag">
                      {{ t(profileMessages.resetTime, { time: formatResetTime(aiUsage.daily.resetAt, false) }) }}
                    </span>
                  </div>
                  <div
                    class="usage-progress-bar-wrap"
                    role="progressbar"
                    :aria-label="t(profileMessages.dailyLimit)"
                    :aria-valuenow="dailyUsagePercent"
                    aria-valuemin="0"
                    aria-valuemax="100"
                  >
                    <div
                      class="usage-progress-bar-fill"
                      :style="{ width: `${dailyUsagePercent}%` }"
                      :class="{ 'is-low': dailyUsagePercent < 20 }"
                    ></div>
                  </div>
                  <div class="usage-grid">
                    <div class="usage-stat-box">
                      <span class="usage-stat-label">{{ t(profileMessages.totalLimit) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.daily.limitTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box">
                      <span class="usage-stat-label">{{ t(profileMessages.remainingLimit) }}</span>
                      <span class="usage-stat-val accent">{{ formatTokenCount(aiUsage.daily.remainingTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box" :title="t(profileMessages.usageEstimation)">
                      <span class="usage-stat-label">{{ t(profileMessages.settledEstimate) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.daily.chargedTokens) }} token</span>
                    </div>
                    <div class="usage-stat-box" :title="t(profileMessages.reservedEstimation)">
                      <span class="usage-stat-label">{{ t(profileMessages.reservedEstimate) }}</span>
                      <span class="usage-stat-val">{{ formatTokenCount(aiUsage.daily.reservedTokens) }} token</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </main>
    </div>

    <!-- Avatar File Input -->
    <input
      :ref="setAvatarFileInputRef"
      type="file"
      accept="image/png,image/jpeg"
      style="display: none"
      @change="handleAvatarFileSelected"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, reactive, watch } from 'vue'
import {
  IconCpu,
  IconEye,
  IconEyeOff,
  IconFileDescription,
  IconGauge,
  IconKey,
  IconLink,
  IconMessages,
  IconRefresh,
  IconServer,
  IconSparkles,
} from '@tabler/icons-vue'
import { isCurrentUsageRequest, nextRequestGeneration } from '@/services/aiUsageGuardHelper.ts'
import {
  getAiSettings,
  getAiUsage,
  updateAiSettings,
  listAiModels,
  testAiConnection,
  normalizeProvider,
  type AiSettingsView,
  type AiUsageView,
  type CanonicalAiProvider,
} from '@/api/aiClient'
import { useSyncStore } from '@/store/useSyncStore'
import { autoOverviewEnabled, setAutoOverviewEnabled } from '@/services/desktopPreferences'
import { locale, t, type Message } from '@/i18n'
import { profileMessages } from './profileMessages'
import { extractErrorDetail } from './profileErrors'
import { useProfileAvatar } from './useProfileAvatar'
import { useProfileStats } from './useProfileStats'
import ProfileIdentityCard from './components/ProfileIdentityCard.vue'
import ProfileLearningStatsSection from './components/ProfileLearningStatsSection.vue'
import ProfileAccountSecurityCard from './components/ProfileAccountSecurityCard.vue'
import ProfileDisplaySyncSection from './components/ProfileDisplaySyncSection.vue'
import { useStatsStore } from '@/store/useStatsStore'
import { useAuthStore } from '@/store/useAuthStore'
import { SyncScopeChangedError } from '@/api/request'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { ElNotification } from 'element-plus'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message-box.css'
import './profileShared.css'

const statsStore = useStatsStore()
const authStore = useAuthStore()
const pomodoroStore = usePomodoroStore()
const { coreStats, subjects, continuousStudyDays, statsError, loadStats } = useProfileStats()
const {
  userAvatarUrl,
  avatarFileInputRef,
  isAvatarBusy,
  loadAvatar,
  triggerAvatarUpload,
  handleAvatarFileSelected,
  resetAvatar,
} = useProfileAvatar()

function setAvatarFileInputRef(el: unknown) {
  avatarFileInputRef.value = el && typeof el === 'object' && 'click' in el
    ? (el as HTMLInputElement)
    : null
}

function formatTokenCount(count: number | undefined): string {
  const safe = typeof count === 'number' && Number.isFinite(count) ? count : 0
  return safe.toLocaleString(locale.value)
}

function formatResetTime(iso: string | undefined, timeOnly: boolean): string {
  if (!iso) return t(profileMessages.unknownDate)
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return t(profileMessages.unknownDate)
  return timeOnly ? parsed.toLocaleTimeString(locale.value) : parsed.toLocaleString(locale.value)
}

const hourlyUsagePercent = computed(() => {
  const limit = aiUsage.value?.hourly?.limitTokens ?? 0
  if (limit <= 0) return 0
  const remaining = aiUsage.value?.hourly?.remainingTokens ?? 0
  return Math.min(100, Math.max(0, Math.round((remaining / limit) * 100)))
})

const dailyUsagePercent = computed(() => {
  const limit = aiUsage.value?.daily?.limitTokens ?? 0
  if (limit <= 0) return 0
  const remaining = aiUsage.value?.daily?.remainingTokens ?? 0
  return Math.min(100, Math.max(0, Math.round((remaining / limit) * 100)))
})

const accountName = computed(() => authStore.username || t(profileMessages.notSignedIn))
const userInitial = computed(() => authStore.username?.charAt(0).toUpperCase() || 'A')

// === BYOK AI Settings ===
const defaultAiBaseUrls: Record<CanonicalAiProvider, string> = {
  DEEPSEEK: 'https://api.deepseek.com',
  SILICONFLOW: 'https://api.siliconflow.cn/v1',
  OPENAI_COMPATIBLE: '',
}

const defaultDeepSeekModel = 'deepseek-chat'
const customProvider = ref('DEEPSEEK')
const customChatModel = ref<string>(defaultDeepSeekModel)
const customBaseUrl = ref('')
const customApiKey = ref('')
const showApiKey = ref(false)
const aiSettingsList = ref<AiSettingsView[]>([])
const aiSettingsInitializing = ref(true)
const aiSettingsLoadError = ref<string | null>(null)
const aiSettingsLoading = ref(false)
const detectingModels = ref(false)
const detectedModels = ref<string[]>([])
const testingConnection = ref(false)

const aiSettingsBusy = computed(() => aiSettingsInitializing.value || aiSettingsLoading.value)
const canonicalAiProvider = computed(() => normalizeProvider(customProvider.value))
const currentProviderSetting = computed(() =>
  aiSettingsList.value.find((item) => item.provider === canonicalAiProvider.value),
)
const currentProviderHasKey = computed(() => Boolean(currentProviderSetting.value?.hasApiKey))
const effectiveAiBaseUrl = computed(() => customBaseUrl.value.trim() || defaultAiBaseUrls[canonicalAiProvider.value])
const baseUrlPlaceholder = computed(() => defaultAiBaseUrls[canonicalAiProvider.value] || t(profileMessages.baseUrlCompatiblePlaceholder))

const loadAiProviderForm = (provider: CanonicalAiProvider) => {
  const saved = currentProviderSetting.value
  customApiKey.value = ''
  showApiKey.value = false
  customBaseUrl.value = saved?.baseUrl ?? ''
  customChatModel.value = saved?.chatModel ?? (provider === 'DEEPSEEK' ? defaultDeepSeekModel : '')
}

watch(canonicalAiProvider, (provider) => loadAiProviderForm(provider), { flush: 'sync' })

let aiConnectionGeneration = 0
watch(
  [canonicalAiProvider, effectiveAiBaseUrl, customApiKey, currentProviderSetting],
  () => {
    aiConnectionGeneration++
    detectedModels.value = []
    detectingModels.value = false
    testingConnection.value = false
  },
  { flush: 'sync' },
)

const getAiSettingsValidationError = (provider: CanonicalAiProvider): string | null => {
  if (provider !== 'DEEPSEEK' && !customChatModel.value.trim()) {
    return t(profileMessages.providerNeedsModel)
  }
  if (provider === 'OPENAI_COMPATIBLE' && !customBaseUrl.value.trim()) {
    return t(profileMessages.providerNeedsBaseUrl)
  }
  return null
}

const notifyAiSettingsValidationError = (message: string) => {
  ElNotification({ title: t(profileMessages.incompleteAiSettings), message, type: 'warning', duration: 3500 })
}

const requireSavedAiSettingsForProbe = (chatModel?: string): boolean => {
  const saved = currentProviderSetting.value
  if (saved?.hasApiKey && !customApiKey.value.trim() && saved.baseUrl === effectiveAiBaseUrl.value
    && (chatModel === undefined || saved.chatModel === chatModel)) {
    return true
  }
  ElNotification({
    title: t(profileMessages.saveAiBeforeProbe),
    message: t(profileMessages.saveAiBeforeProbeDescription),
    type: 'warning',
    duration: 3500,
  })
  return false
}

const handleDetectModels = async () => {
  if (detectingModels.value || aiSettingsBusy.value || !requireSavedAiSettingsForProbe()) return
  const canonical = canonicalAiProvider.value
  const generation = aiConnectionGeneration
  const loginGen = authStore.loginGeneration

  detectingModels.value = true
  try {
    const res = await listAiModels(canonical)
    if (authStore.loginGeneration !== loginGen || generation !== aiConnectionGeneration || res.provider !== canonical) return
    const models = res.models || []
    detectedModels.value = models
    if (models.length === 0) {
      ElNotification({
        title: t(profileMessages.detectionEmpty),
        message: t(profileMessages.detectionFailedDescription),
        type: 'info',
        duration: 3000,
      })
      return
    }
    if (!customChatModel.value) {
      customChatModel.value = models[0]
    }
    ElNotification({
      title: t(profileMessages.detectionComplete),
      message: t(profileMessages.detectionResult, { count: models.length }),
      type: 'success',
      duration: 3000,
    })
  } catch (error) {
    if (authStore.loginGeneration !== loginGen || generation !== aiConnectionGeneration || error instanceof SyncScopeChangedError) return
    ElNotification({
      title: t(profileMessages.detectionFailed),
      message: error instanceof Error ? error.message : t(profileMessages.detectionFailedDescription),
      type: 'error',
      duration: 4000,
    })
  } finally {
    if (authStore.loginGeneration === loginGen && generation === aiConnectionGeneration) detectingModels.value = false
  }
}

const handleTestConnection = async () => {
  if (testingConnection.value || aiSettingsBusy.value) return
  const canonical = canonicalAiProvider.value
  const chatModel = customChatModel.value.trim() || (canonical === 'DEEPSEEK' ? defaultDeepSeekModel : '')
  if (!requireSavedAiSettingsForProbe(chatModel)) return
  const generation = aiConnectionGeneration
  const loginGen = authStore.loginGeneration

  testingConnection.value = true
  try {
    const res = await testAiConnection(canonical)
    if (authStore.loginGeneration !== loginGen || generation !== aiConnectionGeneration || res.provider !== canonical) return
    if (res.reachable) {
      ElNotification({
        title: t(profileMessages.connectionSucceeded),
        message: t(profileMessages.verifiedModel, { provider: canonical, model: res.chatModel ?? '' }),
        type: 'success',
        duration: 3500,
      })
    } else {
      ElNotification({
        title: t(profileMessages.connectionFailed),
        message: t(profileMessages.connectionFailedDescription),
        type: 'warning',
        duration: 4000,
      })
    }
  } catch (error) {
    if (authStore.loginGeneration !== loginGen || generation !== aiConnectionGeneration || error instanceof SyncScopeChangedError) return
    ElNotification({
      title: t(profileMessages.connectionTestFailed),
      message: error instanceof Error ? error.message : t(profileMessages.connectionTestFailedDescription),
      type: 'error',
      duration: 4500,
    })
  } finally {
    if (authStore.loginGeneration === loginGen && generation === aiConnectionGeneration) testingConnection.value = false
  }
}

const selectDetectedModel = (model: string) => {
  customChatModel.value = model
}

let aiSettingsLoadGeneration = 0

const loadAiSettings = async () => {
  const loginGen = authStore.loginGeneration
  const requestGen = ++aiSettingsLoadGeneration
  aiSettingsInitializing.value = true
  aiSettingsLoadError.value = null
  try {
    const list = await getAiSettings()
    if (authStore.loginGeneration !== loginGen || requestGen !== aiSettingsLoadGeneration) return
    aiSettingsList.value = list || []
    if (customChatModel.value !== defaultDeepSeekModel || customBaseUrl.value || customApiKey.value) return

    const saved = aiSettingsList.value[0] ?? currentProviderSetting.value
    if (saved?.provider) customProvider.value = saved.provider
    loadAiProviderForm(canonicalAiProvider.value)
  } catch (error) {
    if (authStore.loginGeneration !== loginGen || requestGen !== aiSettingsLoadGeneration || error instanceof SyncScopeChangedError) return
    aiSettingsLoadError.value = t(profileMessages.aiSettingsLoadFailed)
  } finally {
    if (authStore.loginGeneration === loginGen && requestGen === aiSettingsLoadGeneration) {
      aiSettingsInitializing.value = false
    }
  }
}

const handleSaveAiSettings = async () => {
  if (aiSettingsBusy.value) return
  const loginGen = authStore.loginGeneration
  const canonical = canonicalAiProvider.value
  const validationError = getAiSettingsValidationError(canonical)
  if (validationError) {
    notifyAiSettingsValidationError(validationError)
    return
  }
  const key = customApiKey.value.trim()
  const submittedBaseUrl = customBaseUrl.value
  const submittedChatModel = customChatModel.value
  aiSettingsLoading.value = true
  try {
    const updated = await updateAiSettings({
      provider: canonical,
      baseUrl: effectiveAiBaseUrl.value,
      chatModel: customChatModel.value.trim() || defaultDeepSeekModel,
      apiKey: key || undefined,
    })
    if (authStore.loginGeneration !== loginGen) return
    if (canonical === canonicalAiProvider.value) {
      if (customBaseUrl.value === submittedBaseUrl && updated.baseUrl !== undefined) {
        customBaseUrl.value = updated.baseUrl
      }
      if (customChatModel.value === submittedChatModel && updated.chatModel !== undefined) {
        customChatModel.value = updated.chatModel
      }
      if (key === customApiKey.value.trim()) customApiKey.value = ''
    }
    aiSettingsList.value = [updated, ...aiSettingsList.value.filter((item) => item.provider !== canonical)]
    aiSettingsLoadError.value = null
    ElNotification({ title: t(profileMessages.aiSettingsSaved), message: t(profileMessages.providerSaved, { provider: canonical }), type: 'success', duration: 3000 })
  } catch (error) {
    if (authStore.loginGeneration !== loginGen || error instanceof SyncScopeChangedError) return
    ElNotification({ title: t(profileMessages.saveFailed), message: error instanceof Error ? error.message : t(profileMessages.retryLater), type: 'error', duration: 3000 })
  } finally {
    if (authStore.loginGeneration === loginGen) aiSettingsLoading.value = false
  }
}

const syncStore = useSyncStore()
let isComponentMounted = true

type ToggleSetting = { id: 'auto_overview'; label: Message; type: 'toggle'; value: boolean }

const autoOverviewSetting = reactive({
  id: 'auto_overview',
  label: profileMessages.autoOverview,
  type: 'toggle',
  get value() { return autoOverviewEnabled.value },
} satisfies ToggleSetting)

const handleToggle = (item: ToggleSetting) => {
  const enabled = !item.value
  if (item.id === 'auto_overview') setAutoOverviewEnabled(enabled)
  ElNotification({
    title: t(profileMessages.settingsUpdated),
    message: t(enabled ? profileMessages.preferenceEnabled : profileMessages.preferenceDisabled, { label: t(item.label) }),
    type: 'success',
    duration: 2000,
  })
}

// === AI Usage Guard B Logic ===
const aiUsage = ref<AiUsageView | null>(null)
const loadingAiUsage = ref(false)
const aiUsageError = ref<string>('')
let currentUsageRequestGeneration = 0
let loginGenerationSeq = 0
const currentUsageAccountIdentity = () => (authStore.token ? `${authStore.user?.id || ''}:${authStore.sessionId || ''}:${loginGenerationSeq}` : '')

const fetchAiUsage = async () => {
  if (!authStore.token) {
    aiUsage.value = null
    aiUsageError.value = ''
    loadingAiUsage.value = false
    return
  }
  const gen = nextRequestGeneration()
  const requestIdentity = currentUsageAccountIdentity()
  currentUsageRequestGeneration = gen
  loadingAiUsage.value = true
  aiUsageError.value = ''
  try {
    const res = await getAiUsage()
    if (!isCurrentUsageRequest(gen, currentUsageRequestGeneration, requestIdentity, currentUsageAccountIdentity())) return
    aiUsage.value = res
  } catch (err: unknown) {
    if (!isCurrentUsageRequest(gen, currentUsageRequestGeneration, requestIdentity, currentUsageAccountIdentity())
      || err instanceof SyncScopeChangedError) return
    aiUsageError.value = extractErrorDetail(err, t(profileMessages.aiUsageLoadFailed))
  } finally {
    if (isCurrentUsageRequest(gen, currentUsageRequestGeneration, requestIdentity, currentUsageAccountIdentity())) {
      loadingAiUsage.value = false
    }
  }
}

watch(() => authStore.loginGeneration, () => {
  loginGenerationSeq += 1
  aiSettingsLoadGeneration += 1
  aiSettingsList.value = []
  aiSettingsLoadError.value = null
  aiSettingsInitializing.value = Boolean(authStore.token)
  aiSettingsLoading.value = false
  customProvider.value = 'DEEPSEEK'
  customBaseUrl.value = ''
  customChatModel.value = defaultDeepSeekModel
  customApiKey.value = ''
  showApiKey.value = false
  aiConnectionGeneration += 1
  detectedModels.value = []
  detectingModels.value = false
  testingConnection.value = false
  currentUsageRequestGeneration = nextRequestGeneration()
  aiUsage.value = null
  aiUsageError.value = ''
  loadingAiUsage.value = false
}, { flush: 'sync' })

watch(() => authStore.loginGeneration, () => {
  if (!isComponentMounted || !authStore.token) return
  void fetchAiUsage()
  void loadAiSettings()
})

onMounted(async () => {
  void loadAiSettings()
  if (authStore.token) {
    void fetchAiUsage()
  }
  void pomodoroStore.initialize().then(() => {
    if (pomodoroStore.pendingSessions.length > 0) syncStore.requestBackgroundSync('write', ['focus'])
  }).catch((error) => console.error('Failed to initialize focus sessions:', error))

  await Promise.all([
    authStore.fetchMe().catch(() => undefined).then(() => loadAvatar()),
    loadStats(),
  ])
})

onUnmounted(() => {
  isComponentMounted = false
})
</script>

<style scoped>
/* Unified Auralis-PC Editorial Design Tokens */
.profile-studio {
  --canvas-bg: #F7F6F3;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --surface-hover: #ECEAE4;
  --hairline-divider: #F2F1EC;
  --card-border-subtle: #ECEAE4;
  --card-border-strong: #DFDCD4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --card-shadow-popover: 0 10px 28px rgba(0, 0, 0, 0.08), 0 2px 6px rgba(0, 0, 0, 0.03);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #6F6E68;
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --olive-ring: rgba(107, 123, 92, 0.32);
  --due-accent: #8F602B;
  --due-tint: rgba(196, 154, 108, 0.14);
  --danger-accent: #B84A43;
  --danger-tint: rgba(184, 74, 67, 0.09);
  --danger-ring: rgba(184, 74, 67, 0.24);
  --bar-track: rgba(44, 46, 43, 0.15);
  --track-off: #D9D6CE;

  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--canvas-bg);
  color: var(--ink-primary);
  overflow: hidden;
  padding-inline: calc(clamp(24px, 3vw, 48px) - var(--card-padding-reduction, 0px));
  box-sizing: border-box;
}

html.dark .profile-studio {
  --canvas-bg: #181816;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --surface-hover: rgba(255, 255, 255, 0.09);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-border-strong: rgba(255, 255, 255, 0.14);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --card-shadow-popover: 0 12px 32px rgba(0, 0, 0, 0.42), 0 2px 8px rgba(0, 0, 0, 0.24);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #9D9A91;
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --olive-ring: rgba(139, 154, 110, 0.38);
  --due-accent: #D7AE7E;
  --due-tint: rgba(215, 174, 126, 0.16);
  --danger-accent: #E2857E;
  --danger-tint: rgba(226, 133, 126, 0.14);
  --danger-ring: rgba(226, 133, 126, 0.30);
  --bar-track: rgba(255, 255, 255, 0.16);
  --track-off: #3B3A35;
}

.profile-shell {
  width: 100%;
  max-width: 1340px;
  height: 100%;
  min-height: 0;
  margin: 0 auto;
  display: grid;
  grid-template-columns: minmax(360px, 430px) minmax(0, 1fr);
  gap: calc(clamp(24px, 2.8vw, 42px) - var(--layout-gap-reduction, 0px));
  box-sizing: border-box;
}

/* Shared scrollbar styling */
.profile-studio::-webkit-scrollbar,
.studio-left::-webkit-scrollbar,
.studio-right::-webkit-scrollbar {
  width: 5px;
}

.profile-studio::-webkit-scrollbar-track,
.studio-left::-webkit-scrollbar-track,
.studio-right::-webkit-scrollbar-track {
  background: transparent;
}

.profile-studio::-webkit-scrollbar-thumb,
.studio-left::-webkit-scrollbar-thumb,
.studio-right::-webkit-scrollbar-thumb {
  background: var(--card-border-strong);
  border-radius: 999px;
}

/* ===== Left Column: Identity, Metrics & Account ===== */
.studio-left {
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  background: transparent;
  border-right: none;
  padding: calc(clamp(22px, 2.8vh, 32px) - var(--card-padding-reduction, 0px)) 6px 32px 4px;
  display: flex;
  flex-direction: column;
  gap: calc(16px - var(--layout-gap-reduction, 0px));
  box-sizing: border-box;
}

.studio-left > * {
  flex-shrink: 0;
  max-width: 100%;
  box-sizing: border-box;
}

/* ===== Right Column: Personal Settings Cards ===== */
.studio-right {
  min-width: 0;
  height: 100%;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: calc(clamp(22px, 2.8vh, 32px) - var(--card-padding-reduction, 0px)) 6px 36px 4px;
  box-sizing: border-box;
}

.studio-right-inner {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: calc(16px - var(--layout-gap-reduction, 0px));
}

.settings-title {
  margin: 0;
  padding: 4px 2px 6px;
  font-size: calc(24px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.02em;
  line-height: 1.2;
}

.setting-label-with-icon + .row-desc {
  margin-left: 24px;
}

/* Inputs & Action Buttons */
.settings-input {
  background: var(--surface-subtle);
  border: 1px solid var(--card-border-subtle);
  border-radius: 9px;
  color: var(--ink-primary);
  font-family: inherit;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  padding: 7px 12px;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}

.settings-input::placeholder {
  color: var(--ink-muted);
}

.settings-input:hover:not(:disabled):not(:focus) {
  border-color: var(--card-border-strong);
}

.settings-input:focus {
  background: var(--surface-card);
  border-color: var(--olive-accent);
  box-shadow: 0 0 0 3px var(--color-primary-light);
}

.settings-input:disabled {
  opacity: 0.55;
  cursor: default;
}

/* ===== AI Settings & Usage ===== */
.ai-overview-row {
  border-bottom: none;
}

.ai-settings-section {
  padding: 16px 0 0;
  margin-top: 4px;
  border-top: 1px solid var(--hairline-divider);
}

.ai-subheader {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
}

.ai-subheader-title-wrap {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.ai-subtitle {
  font-size: calc(13.5px + var(--ui-font-size-adjustment, 0px));
}

.ai-subtitle .setting-icon {
  color: var(--olive-accent);
}

.ai-usage-scope-note {
  margin-left: 0;
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  line-height: 1.45;
}

.ai-section-content {
  border-left: none;
  margin-left: 0;
  padding-left: 0;
}

.ai-settings-section .byok-field-row {
  padding: 10px 0;
}

.ai-settings-section .byok-field-row .row-info {
  flex: 1 1 170px;
}

.byok-control-wrap {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  flex: 1.5 1 280px;
  max-width: 390px;
}

.byok-input {
  width: 100%;
  max-width: 390px;
}

.byok-model-detect-group {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
}

.byok-model-input {
  flex: 1;
  min-width: 0;
}

.byok-detect-btn {
  padding: 0 12px;
}

.detected-models-tray {
  margin-top: 8px;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
}

.tray-label {
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  font-weight: 500;
}

.tray-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.model-chip {
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-secondary);
  border-radius: 8px;
  padding: 4px 10px;
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.model-chip:hover {
  border-color: var(--olive-accent);
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
}

.model-chip.is-selected {
  border-color: transparent;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-weight: 600;
}

.byok-action-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  row-gap: 8px;
  column-gap: 14px;
  margin-top: 2px;
  padding-top: 14px;
  border-top: 1px solid var(--hairline-divider);
}

.byok-tip {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
}

.byok-tip.is-error {
  color: var(--danger-accent);
}

.byok-btn-group {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}

/* API Key Eye Button */
.api-key-input-wrapper {
  position: relative;
  width: 100%;
  max-width: 390px;
  display: flex;
  align-items: center;
}

.byok-key-input {
  padding-right: 36px;
}

.eye-toggle-btn {
  position: absolute;
  right: 6px;
  top: 50%;
  transform: translateY(-50%);
  width: 26px;
  height: 26px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  cursor: pointer;
  padding: 0;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.14s ease, color 0.14s ease;
}

.eye-toggle-btn:hover {
  color: var(--ink-primary);
  background: var(--surface-hover);
}

/* AI Usage Cards */
.usage-inline-error {
  margin-bottom: 10px;
}

.usage-loading,
.usage-empty {
  color: var(--ink-muted);
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  padding: 10px 0;
}

.usage-error {
  color: var(--danger-accent);
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 0;
}

.usage-content {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.usage-card {
  background: var(--surface-subtle);
  border: none;
  border-radius: 12px;
  padding: 14px 16px;
}

.usage-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 6px 12px;
  margin-bottom: 10px;
}

.usage-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
}

.usage-plan-name {
  font-size: calc(13px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.usage-percent-badge {
  font-size: calc(11px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  border: none;
  padding: 2px 9px;
  border-radius: 999px;
  font-variant-numeric: tabular-nums;
}

.usage-percent-badge.is-low {
  color: var(--due-accent);
  background: var(--due-tint);
}

.usage-reset-tag {
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  background: transparent;
  border: none;
  padding: 0;
  font-variant-numeric: tabular-nums;
}

.usage-progress-bar-wrap {
  width: 100%;
  height: 5px;
  background: var(--bar-track);
  border-radius: 999px;
  overflow: hidden;
  margin-bottom: 12px;
}

.usage-progress-bar-fill {
  height: 100%;
  border-radius: 999px;
  background: var(--olive-accent);
  transition: width 0.4s ease;
}

.usage-progress-bar-fill.is-low {
  background: var(--due-accent);
}

.usage-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 10px;
}

.usage-stat-box {
  display: flex;
  flex-direction: column;
  gap: 3px;
  background: transparent;
  border: none;
  border-radius: 0;
  padding: 2px 0;
  min-width: 0;
}

.usage-stat-label {
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
}

.usage-stat-val {
  font-size: calc(13px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.usage-stat-val.accent {
  color: var(--accent-text-emphasis);
}

/* Focus rings across AI interactive controls */
.model-chip:focus-visible,
.eye-toggle-btn:focus-visible {
  outline: 2px solid var(--olive-accent);
  outline-offset: 2px;
}

/* Responsive Narrow Windows */
@media (max-width: 1080px) {
  .profile-studio {
    padding-inline: calc(20px - var(--card-padding-reduction, 0px));
  }

  .profile-shell {
    grid-template-columns: minmax(310px, 356px) minmax(0, 1fr);
    gap: calc(22px - var(--layout-gap-reduction, 0px));
  }

  .byok-field-row {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
  }

  .ai-settings-section .byok-field-row .row-info {
    flex: none;
  }

  .byok-control-wrap,
  .byok-input,
  .api-key-input-wrapper {
    flex: none;
    max-width: none;
    width: 100%;
  }

  .usage-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 960px) {
  .profile-studio {
    overflow-y: auto;
    overflow-x: hidden;
    padding-inline: 16px;
  }

  .profile-shell {
    grid-template-columns: minmax(0, 1fr);
    height: auto;
    gap: 18px;
    padding-block: 18px 32px;
  }

  .studio-left,
  .studio-right {
    height: auto;
    overflow: visible;
    padding: 0;
  }
}
</style>
