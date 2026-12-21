<template>
  <div class="profile-studio">
    <div class="profile-shell">
      <!-- ===== LEFT RAIL: 身份概览与账户安全 ===== -->
      <aside class="studio-left">
      <!-- 1. 用户基本资料 -->
      <div class="user-profile-card">
        <button
          type="button"
          class="avatar-wrap"
          :disabled="isAvatarBusy"
          :title="t(profileMessages.changeAvatarTitle)"
          :aria-label="t(profileMessages.changeAvatarTitle)"
          @click="triggerAvatarUpload"
        >
          <img v-if="userAvatarUrl" :src="userAvatarUrl" class="user-avatar-img" :alt="t(profileMessages.avatar)" />
          <div v-else class="user-avatar">{{ userInitial }}</div>
          <div class="avatar-hover-overlay" aria-hidden="true">
            <IconCamera :size="14" />
          </div>
        </button>
        <div class="user-profile-meta">
          <h2 class="user-name" :title="accountName">{{ accountName }}</h2>
          <div class="user-badges">
            <span class="user-streak-pill">
              <IconFlame :size="13" :stroke-width="2.1" class="streak-icon" aria-hidden="true" />
              <span>{{ t(profileMessages.focusDays, { count: continuousStudyDays }) }}</span>
            </span>
          </div>
        </div>
      </div>

      <!-- 2. 核心学习指标 -->
      <section class="left-section-card study-stats-card" aria-labelledby="profile-metrics-title">
        <div class="left-card-header">
          <h3 id="profile-metrics-title" class="left-card-title">{{ t(profileMessages.learningMetrics) }}</h3>
          <button
            type="button"
            class="icon-action-btn"
            :disabled="statsStore.isLoading"
            :title="t(profileMessages.refresh)"
            :aria-label="t(profileMessages.refresh)"
            @click="loadStats"
          >
            <IconRefresh :size="14" :stroke-width="2" :class="{ 'is-spinning': statsStore.isLoading }" />
          </button>
        </div>

        <div v-if="statsError" class="inline-error-banner" role="alert">
          <span class="inline-error-text">{{ statsError }}</span>
          <button type="button" class="inline-retry-btn" :disabled="statsStore.isLoading" @click="loadStats">
            {{ t(profileMessages.retry) }}
          </button>
        </div>

        <div class="stats-grid">
          <div v-for="s in coreStats" :key="s.id" class="stat-cell">
            <div class="stat-top">
              <div class="stat-icon-wrap" aria-hidden="true">
                <component :is="s.icon" :size="14" :stroke-width="2" class="stat-icon" />
              </div>
              <span class="stat-label">{{ t(s.label) }}</span>
            </div>
            <span class="stat-value" :class="{ accent: s.accent }">{{ s.value }}</span>
          </div>
        </div>
      </section>

      <!-- 3. 学科知识分布 -->
      <section class="left-section-card subject-dist-card" aria-labelledby="profile-subjects-title">
        <div class="left-card-header">
          <h3 id="profile-subjects-title" class="left-card-title">{{ t(profileMessages.subjectDistribution) }}</h3>
        </div>
        <div v-if="subjects.length === 0" class="no-data-hint">
          {{ t(profileMessages.noSubjectData) }}
        </div>
        <div v-else class="subject-list">
          <div v-for="sub in subjects" :key="sub.id" class="subject-row">
            <span class="subject-dot" :style="{ backgroundColor: sub.color }"></span>
            <span class="subject-name" :title="sub.name">{{ sub.name }}</span>
            <div class="subject-bar-bg" aria-hidden="true">
              <div class="subject-bar-fill" :style="{ width: `${sub.pct}%`, backgroundColor: sub.color }"></div>
            </div>
            <span class="subject-count-badge">{{ t(profileMessages.blockCount, { count: sub.count }) }}</span>
          </div>
        </div>
      </section>

      <!-- 4. 账号与安全凭证管理 -->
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
                  @click="resetAvatar"
                >
                  {{ t(profileMessages.reset) }}
                </button>
                <button
                  type="button"
                  class="cell-btn"
                  :disabled="isAvatarBusy"
                  :aria-label="t(profileMessages.changeAvatar)"
                  @click="triggerAvatarUpload"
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
      </section>
    </aside>

    <!-- ===== RIGHT WORKSPACE: 分项设置 ===== -->
    <main class="studio-right">
      <div class="studio-right-inner">
        <h1 class="settings-title">{{ t(profileMessages.personalSettings) }}</h1>

        <!-- Display & Sync Settings Groups -->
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
                <!-- Toggle -->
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

                <!-- Custom Language Dropdown -->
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

                <!-- Segmented Font Size Control -->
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

                <!-- Sync Status Pill & Sync Now -->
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

    <!-- Password Change Modal -->
    <ChangePasswordDialog
      v-model="showPasswordModal"
      :submitting="pwdSubmitting"
      :error-message="pwdError"
      @clear-error="pwdError = ''"
      @submit="submitPasswordChange"
    />

    <!-- Avatar File Input -->
    <input
      ref="avatarFileInputRef"
      type="file"
      accept="image/png,image/jpeg"
      style="display: none"
      @change="handleAvatarFileSelected"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, reactive, computed, onMounted, onUnmounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  IconActivity,
  IconCamera,
  IconCheck,
  IconChecklist,
  IconChevronDown,
  IconClock,
  IconCloud,
  IconCpu,
  IconDeviceDesktop,
  IconDevices,
  IconEye,
  IconEyeOff,
  IconFileDescription,
  IconFlame,
  IconGauge,
  IconId,
  IconKey,
  IconLanguage,
  IconLayoutRows,
  IconLink,
  IconMessages,
  IconMoon,
  IconNotes,
  IconRefresh,
  IconServer,
  IconShieldLock,
  IconSparkles,
  IconTextSize,
  IconTrendingUp,
  type Icon,
} from '@tabler/icons-vue'
import { isCurrentUsageRequest, nextRequestGeneration } from '@/services/aiUsageGuardHelper.ts'
import type { SessionResponse } from '@/api/useAuthApi'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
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
import { SyncOfflineError, useSyncStore } from '@/store/useSyncStore'
import { isOfflineTransportFailure } from '@/services/localCore'
import { autoOverviewEnabled, autoSyncEnabled, setAutoOverviewEnabled, setAutoSyncEnabled } from '@/services/desktopPreferences'
import { useSettingsStore } from '@/store/useSettingsStore'
import { locale, localeOptions, setLocale, t, type Message } from '@/i18n'
import { profileMessages } from './profileMessages'
import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useStatsStore } from '@/store/useStatsStore'
import { useAuthStore } from '@/store/useAuthStore'
import { SyncScopeChangedError } from '@/api/request'
import { useSubjectStore } from '@/store/useSubjectStore'
import { usePomodoroStore } from '@/store/usePomodoroStore'
import { ElNotification, ElMessageBox } from 'element-plus'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message-box.css'
import ChangePasswordDialog from '@/components/profile/ChangePasswordDialog.vue'

interface ApiErrorShape {
  message?: string
  problem?: {
    detail?: string
  }
}

interface SubjectDistributionItem {
  id: string
  name: string
  color: string
  count: number
  pct: number
}

function extractErrorDetail(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const candidate = error as ApiErrorShape
    if (candidate.problem?.detail) return candidate.problem.detail
    if (candidate.message) return candidate.message
  }
  return fallback
}

const settingsStore = useSettingsStore()
const knowledgeStore = useKnowledgeStore()
const statsStore = useStatsStore()
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const pomodoroStore = usePomodoroStore()
const router = useRouter()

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

const sessions = ref<SessionResponse[]>([])
const sessionsLoading = ref(false)
const sessionsError = ref<string | null>(null)
const revokingSessionIds = ref<Set<string>>(new Set())

const accountName = computed(() => authStore.username || t(profileMessages.notSignedIn))
const userInitial = computed(() => authStore.username?.charAt(0).toUpperCase() || 'A')

const continuousStudyDays = ref(0)
const statsError = ref<string | null>(null)

// === Avatar State & Methods ===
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

// === Stats ===
const coreStats = ref([
  { id: 'blocks', label: profileMessages.knowledgeBlocks, value: '0', accent: false, icon: IconNotes },
  { id: 'tasks', label: profileMessages.activeTasks, value: '0', accent: false, icon: IconChecklist },
  { id: 'focus', label: profileMessages.totalFocus, value: '0h', accent: true, icon: IconClock },
  { id: 'pomodoros', label: profileMessages.completedPomodoros, value: '0', accent: false, icon: IconFlame },
  { id: 'weekly_new', label: profileMessages.newThisWeek, value: '0', accent: false, icon: IconTrendingUp },
])

const subjects = ref<SubjectDistributionItem[]>([])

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

const hasLoadedDashboardStats = ref(false)

const resetCoreStats = () => {
  hasLoadedDashboardStats.value = false
  continuousStudyDays.value = 0
  statsError.value = null
  coreStats.value[0].value = '0'
  coreStats.value[1].value = '0'
  coreStats.value[2].value = '0h'
  coreStats.value[3].value = '0'
  coreStats.value[4].value = '0'
  subjects.value = []
}

const applyDashboardCoreStats = () => {
  const overview = statsStore.overview
  const weekly = statsStore.weekly
  const activeDayKeys = new Set(weekly.days.filter((day) => day.focusSeconds > 0).map((day) => day.date))

  continuousStudyDays.value = activeDayKeys.size
  coreStats.value[0].value = String(overview.activeKnowledgeBlocks ?? 0)
  coreStats.value[1].value = String(overview.activeTasks ?? 0)
  coreStats.value[2].value = `${((overview.focusSeconds ?? 0) / 3600).toFixed(1)}h`
  coreStats.value[3].value = String(overview.focusCompletedCount ?? 0)
  coreStats.value[4].value = String(weekly.days.reduce((sum, day) => sum + day.createdKnowledgeCount, 0))
}

let statsLoadGeneration = 0

const loadLocalSubjectDistribution = async (generation: symbol, requestGen: number) => {
  try {
    await knowledgeStore.loadLocalBlocks()
  } catch {
    // Keep going so subject headers still appear if blocks cache is empty.
  }
  if (subjectStore.subjects.length === 0) {
    try {
      await subjectStore.loadSubjects()
    } catch {
      // Ignore offline subject list refresh errors.
    }
  }
  if (generation !== authStore.loginGeneration || requestGen !== statsLoadGeneration) return

  const blocks = knowledgeStore.recentBlocks || []
  const blockCountBySubject = new Map<string, number>()
  for (const b of blocks) {
    if (b.deletedAt) continue
    if (b.subjectId) {
      blockCountBySubject.set(b.subjectId, (blockCountBySubject.get(b.subjectId) || 0) + 1)
    } else if (b.subject) {
      blockCountBySubject.set(b.subject, (blockCountBySubject.get(b.subject) || 0) + 1)
    }
  }

  if (subjectStore.subjects.length === 0) {
    subjects.value = []
    return
  }

  const colors = ['#6B7B5C', '#C49A6C', '#6B8290', '#8A7B96', '#94A684']
  const subjectList = subjectStore.subjects
    .map((subj) => ({
      id: subj.id,
      name: subj.name,
      count: blockCountBySubject.get(subj.id) ?? blockCountBySubject.get(subj.name) ?? 0,
    }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 5)
  const maxCount = Math.max(...subjectList.map((s) => s.count), 1)

  subjects.value = subjectList.map((subj, idx) => ({
    id: subj.id,
    name: subj.name,
    color: colors[idx % colors.length],
    count: subj.count,
    pct: subj.count > 0 ? Math.max(10, Math.round((subj.count * 100) / maxCount)) : 0,
  }))
}

const loadStats = async () => {
  const generation = authStore.loginGeneration
  const requestGen = ++statsLoadGeneration
  statsError.value = null

  const localDistributionPromise = loadLocalSubjectDistribution(generation, requestGen)
  try {
    await statsStore.loadDashboard()
    if (generation !== authStore.loginGeneration || requestGen !== statsLoadGeneration) return
    hasLoadedDashboardStats.value = true
    applyDashboardCoreStats()
  } catch (error: unknown) {
    if (
      generation !== authStore.loginGeneration
      || requestGen !== statsLoadGeneration
      || error instanceof SyncScopeChangedError
    ) {
      return
    }
    statsError.value = extractErrorDetail(error, t(profileMessages.statsLoadFailed))
    applyDashboardCoreStats()
  }
  await localDistributionPromise
}

// === Settings ===
type ToggleSetting = { id: 'dark' | 'compact' | 'auto_sync' | 'auto_overview'; label: Message; type: 'toggle'; value: boolean }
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

const autoOverviewSetting = reactive({
  id: 'auto_overview',
  label: profileMessages.autoOverview,
  type: 'toggle',
  get value() { return autoOverviewEnabled.value },
} satisfies ToggleSetting)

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
  if (item.id === 'auto_sync') setAutoSyncEnabled(enabled)
  if (item.id === 'auto_overview') setAutoOverviewEnabled(enabled)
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
    await loadStats()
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
    await loadStats()
  } catch (error: unknown) {
    if (authStore.loginGeneration !== generation || error instanceof SyncScopeChangedError) return
    await loadStats().catch(() => undefined)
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
  sessionsLoadGeneration += 1
  statsLoadGeneration += 1
  aiSettingsLoadGeneration += 1
  sessions.value = []
  sessionsError.value = null
  sessionsLoading.value = false
  revokingSessionIds.value = new Set()
  isLoggingOut.value = false
  isAvatarBusy.value = false
  isResettingOffline.value = false
  isDeletingAccount.value = false
  pwdError.value = ''
  pwdSubmitting.value = false
  showPasswordModal.value = false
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
  resetCoreStats()
  currentUsageRequestGeneration = nextRequestGeneration()
  aiUsage.value = null
  aiUsageError.value = ''
  loadingAiUsage.value = false
  clearTimeout(syncFeedbackTimer)
  syncButtonMessage.value = profileMessages.syncNow
}, { flush: 'sync' })

watch(() => authStore.loginGeneration, () => {
  if (!isComponentMounted || !authStore.token) return
  void fetchAiUsage()
  void loadAiSettings()
  void loadSessions()
  void loadStats()
})

watch(() => pomodoroStore.syncRevision, (revision, previous) => {
  if (revision > previous) void loadStats()
})

watch(
  [
    () => statsStore.overview.focusSeconds,
    () => statsStore.overview.focusCompletedCount,
    () => statsStore.weekly.days,
  ],
  () => {
    if (!hasLoadedDashboardStats.value) {
      return
    }
    applyDashboardCoreStats()
  },
)

watch(() => pomodoroStore.localSessions?.length ?? 0, () => {
  if (hasLoadedDashboardStats.value) void loadStats()
})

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

onMounted(async () => {
  window.addEventListener('online', handleOnlineStatusChange)
  window.addEventListener('offline', handleOnlineStatusChange)
  window.addEventListener('mousedown', handleWindowPointerDown)
  window.addEventListener('keydown', handleWindowKeydown)

  void loadAiSettings()
  if (authStore.token) {
    void fetchAiUsage()
  }
  void pomodoroStore.initialize().then(() => {
    if (hasPendingFocusSessions.value) syncStore.requestBackgroundSync('write', ['focus'])
  }).catch((error) => console.error('Failed to initialize focus sessions:', error))

  await Promise.all([
    authStore.fetchMe().catch(() => undefined).then(() => loadAvatar()),
    loadStats(),
    loadSessions(),
  ])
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

.user-profile-card {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 2px 2px 6px;
  background: transparent;
  border: none;
  border-radius: 0;
}

.avatar-wrap {
  position: relative;
  width: 54px;
  height: 54px;
  padding: 0;
  border: none;
  background: transparent;
  flex-shrink: 0;
  cursor: pointer;
  border-radius: 50%;
  box-shadow: 0 0 0 2px var(--color-primary-light);
  transition: box-shadow 0.16s ease, opacity 0.16s ease;
}

.avatar-wrap:hover:not(:disabled) {
  box-shadow: 0 0 0 3px var(--olive-accent);
}

.avatar-wrap:disabled {
  opacity: 0.6;
  cursor: wait;
}

.user-avatar-img {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  object-fit: cover;
  display: block;
}

.user-avatar {
  width: 54px;
  height: 54px;
  border-radius: 50%;
  background: var(--olive-solid-bg);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: calc(20px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: #FFFFFF;
}

.avatar-hover-overlay {
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: rgba(17, 17, 15, 0.48);
  color: #FFFFFF;
  display: flex;
  align-items: center;
  justify-content: center;
  opacity: 0;
  transition: opacity 0.16s ease;
  pointer-events: none;
}

.avatar-wrap:hover:not(:disabled) .avatar-hover-overlay,
.avatar-wrap:focus-visible .avatar-hover-overlay {
  opacity: 1;
}

.user-profile-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.user-name {
  margin: 0;
  font-size: calc(22px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.015em;
  line-height: 1.2;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-badges {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.user-streak-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  background: var(--due-tint);
  border: none;
  padding: 3px 10px;
  border-radius: 999px;
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  color: var(--due-accent);
  font-weight: 500;
}

.streak-icon {
  color: var(--due-accent);
}

.left-section-card {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: calc(18px - var(--card-padding-reduction, 0px)) calc(20px - var(--card-padding-reduction, 0px));
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.left-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.left-card-title {
  margin: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.icon-action-btn {
  width: 28px;
  height: 28px;
  padding: 0;
  border-radius: 7px;
  border: none;
  background: transparent;
  color: var(--ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.icon-action-btn:hover:not(:disabled) {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.icon-action-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.is-spinning {
  animation: profile-spin 0.85s linear infinite;
}

@keyframes profile-spin {
  to {
    transform: rotate(360deg);
  }
}

.inline-error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: var(--danger-tint);
  border: 1px solid var(--danger-ring);
  color: var(--danger-accent);
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
}

.inline-error-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

.inline-retry-btn {
  padding: 3px 9px;
  border-radius: 6px;
  border: 1px solid var(--danger-ring);
  background: transparent;
  color: var(--danger-accent);
  font-size: calc(11.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  font-family: inherit;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.inline-retry-btn:hover:not(:disabled) {
  background: var(--danger-tint);
}

.stats-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.stat-cell {
  background: var(--surface-subtle);
  border: none;
  border-radius: 10px;
  padding: 11px 13px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.stat-cell:last-child:nth-child(odd) {
  grid-column: 1 / -1;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  padding: 10px 14px;
}

.stat-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.stat-icon-wrap {
  width: auto;
  height: auto;
  border-radius: 0;
  background: transparent;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--olive-accent);
  flex-shrink: 0;
}

.stat-icon {
  color: var(--olive-accent);
}

.stat-label {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-muted);
}

.stat-value {
  font-size: calc(20px + var(--ui-font-size-adjustment, 0px));
  font-weight: 650;
  color: var(--ink-primary);
  line-height: 1.1;
  letter-spacing: -0.015em;
  font-variant-numeric: tabular-nums;
}

.stat-value.accent {
  color: var(--accent-text-emphasis);
}

.no-data-hint {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  text-align: center;
  padding: 10px 0;
}

.subject-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.subject-row {
  display: grid;
  grid-template-columns: 8px minmax(88px, 118px) minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
}

.subject-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.subject-name {
  width: auto;
  min-width: 0;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.subject-bar-bg {
  width: 100%;
  height: 5px;
  background: var(--bar-track);
  border-radius: 999px;
  overflow: hidden;
}

.subject-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s ease;
}

.subject-count-badge {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
  min-width: 40px;
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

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

/* Settings Groups & Rows */
.settings-group {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: calc(18px - var(--card-padding-reduction, 0px)) calc(22px - var(--card-padding-reduction, 0px));
  overflow: visible;
}

.group-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 0 12px;
  border-bottom: 1px solid var(--hairline-divider);
  background: transparent;
  border-radius: 0;
}

.group-title {
  margin: 0;
  font-size: calc(14px + var(--ui-font-size-adjustment, 0px));
  font-weight: 600;
  color: var(--ink-primary);
}

.group-items {
  padding: 2px 0 0;
}

.settings-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: calc(13px - var(--card-padding-reduction, 0px)) 0;
  border-bottom: 1px solid var(--hairline-divider);
  gap: 16px;
  min-height: 50px;
  box-sizing: border-box;
}

.settings-row:last-child {
  border-bottom: none;
  padding-bottom: 2px;
}

.row-info {
  display: flex;
  flex-direction: column;
  gap: 3px;
  flex: 1;
  min-width: 0;
}

.row-label {
  font-size: calc(13.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  color: var(--ink-primary);
}

.row-desc {
  font-size: calc(12px + var(--ui-font-size-adjustment, 0px));
  color: var(--ink-muted);
  line-height: 1.45;
}

.setting-label-with-icon {
  display: flex;
  align-items: center;
  gap: 8px;
}

.setting-icon {
  width: 16px;
  height: 16px;
  flex-shrink: 0;
  color: var(--ink-muted);
  stroke-width: 1.85;
}

.group-header .setting-icon {
  color: var(--olive-accent);
}

.setting-label-with-icon + .row-desc {
  margin-left: 24px;
}

.row-control {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  flex-shrink: 0;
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

/* Toggle Switch */
.toggle-btn {
  width: 44px;
  height: 24px;
  border-radius: 999px;
  background: var(--track-off);
  border: none;
  cursor: pointer;
  position: relative;
  transition: background-color 0.2s ease;
  flex-shrink: 0;
  padding: 0;
}

.toggle-btn.is-on {
  background: var(--olive-solid-bg);
}

.toggle-knob {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #FFFFFF;
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.2);
}

.toggle-btn.is-on .toggle-knob {
  transform: translateX(20px);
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

.action-btn {
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: calc(12.5px + var(--ui-font-size-adjustment, 0px));
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  color: var(--ink-primary);
  font-family: inherit;
  white-space: nowrap;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, opacity 0.15s ease;
}

.action-btn:hover:not(:disabled) {
  border-color: var(--olive-accent);
  background: var(--surface-card);
  color: var(--accent-text-emphasis);
}

.action-btn:disabled {
  opacity: 0.48;
  cursor: default;
}

.action-btn.primary {
  background: var(--olive-solid-bg);
  border-color: transparent;
  color: #FFFFFF;
}

.action-btn.primary:hover:not(:disabled) {
  background: var(--olive-solid-hover);
  border-color: transparent;
  color: #FFFFFF;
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

/* Focus rings across all interactive controls */
.avatar-wrap:focus-visible,
.icon-action-btn:focus-visible,
.inline-retry-btn:focus-visible,
.cell-btn:focus-visible,
.toggle-btn:focus-visible,
.custom-select-trigger:focus-visible,
.custom-select-option:focus-visible,
.segmented-btn:focus-visible,
.action-btn:focus-visible,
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

  .settings-row {
    flex-wrap: wrap;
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
