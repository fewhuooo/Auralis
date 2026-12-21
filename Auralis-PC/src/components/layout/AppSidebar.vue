<template>
  <div
    ref="sidebarSlotRef"
    class="sidebar-rail-slot"
    :class="{ 'is-expanded': isExpanded, 'is-workspace-rail': isWorkspaceRoute }"
  >
    <aside
      class="sidebar"
      @mouseenter="handleSidebarEnter"
      @mouseleave="handleSidebarLeave"
      @focusin="handleSidebarFocusIn"
      @focusout="handleSidebarFocusOut"
    >
      <!-- Brand Logo -->
      <div
        class="sidebar-brand"
        role="button"
        tabindex="0"
        :aria-label="t(messages.backHome)"
        :title="isWorkspaceRoute ? undefined : t(messages.backHome)"
        @click="navigateTo('/')"
        @keydown.enter="navigateTo('/')"
        @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'nav', item: 'brand' })"
        @mouseleave="handleWorkspaceTooltipLeave"
      >
        <div class="brand-icon">
          <img :src="brandLogo" alt="Auralis" class="brand-logo-img" draggable="false" />
        </div>
        <span class="brand-wordmark">Auralis</span>
      </div>

      <!-- Primary Fixed Navigation (Strictly 5 Top-Level Features, Swapped In-Place Inside Workspace) -->
      <nav class="sidebar-primary-nav" :aria-label="t(messages.primaryNav)">
        <Transition :name="navTransitionName">
          <div v-if="isWorkspaceRoute" key="workspace-nav" class="sidebar-nav-group sidebar-nav-group--workspace">
            <button
              type="button"
              class="nav-item is-workspace-item"
              :aria-label="t(messages.wsBack)"
              @click="navigateTo('/subjects')"
              @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'nav', item: 'wsBack' })"
              @mouseleave="handleWorkspaceTooltipLeave"
            >
              <span class="nav-icon"><IconArrowLeft :size="18" :stroke-width="1.8" /></span>
              <span class="ws-nav-label">{{ t(messages.wsBack) }}</span>
            </button>

            <button
              type="button"
              class="nav-item is-workspace-item"
              :class="{ 'is-active': workspaceNavStore.drawerOpen && workspaceNavStore.drawerMode === 'files' }"
              :aria-label="t(messages.wsMaterials)"
              @click="handleWorkspaceDrawerClick('files')"
              @mouseenter="handleWorkspaceDrawerEnter($event, 'files', 'wsMaterials')"
              @mouseleave="handleWorkspaceDrawerLeave"
            >
              <span class="nav-active-indicator"></span>
              <span class="nav-icon"><IconFileText :size="18" :stroke-width="1.8" /></span>
              <span class="ws-nav-label">{{ t(messages.wsMaterials) }}</span>
            </button>

            <button
              type="button"
              class="nav-item is-workspace-item"
              :class="{ 'is-active': (workspaceNavStore.drawerOpen && workspaceNavStore.drawerMode === 'notes') || workspaceNavStore.activeView === 'note' }"
              :aria-label="t(messages.wsNotes)"
              @click="handleWorkspaceDrawerClick('notes')"
              @mouseenter="handleWorkspaceDrawerEnter($event, 'notes', 'wsNotes')"
              @mouseleave="handleWorkspaceDrawerLeave"
            >
              <span class="nav-active-indicator"></span>
              <span class="nav-icon"><IconNotes :size="18" :stroke-width="1.8" /></span>
              <span class="ws-nav-label">{{ t(messages.wsNotes) }}</span>
            </button>

            <button
              type="button"
              class="nav-item is-workspace-item"
              :class="{ 'is-active': workspaceNavStore.activeView === 'blocks' }"
              :aria-label="t(messages.wsBlocks)"
              @click="selectWorkspaceSection('blocks')"
              @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'nav', item: 'wsBlocks' })"
              @mouseleave="handleWorkspaceTooltipLeave"
            >
              <span class="nav-active-indicator"></span>
              <span class="nav-icon"><IconLayoutGrid :size="18" :stroke-width="1.8" /></span>
              <span class="ws-nav-label">{{ t(messages.wsBlocks) }}</span>
            </button>

            <button
              type="button"
              class="nav-item is-workspace-item"
              :class="{ 'is-active': workspaceNavStore.activeView === 'review' }"
              :aria-label="t(messages.wsReview)"
              @click="selectWorkspaceSection('review')"
              @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'nav', item: 'wsReview' })"
              @mouseleave="handleWorkspaceTooltipLeave"
            >
              <span class="nav-active-indicator"></span>
              <span class="nav-icon"><IconHistory :size="18" :stroke-width="1.8" /></span>
              <span class="ws-nav-label">{{ t(messages.wsReview) }}</span>
            </button>
          </div>

          <div v-else key="primary-nav" class="sidebar-nav-group sidebar-nav-group--primary">
            <span
              class="primary-active-indicator"
              :class="{ 'is-visible': activePrimaryNavIndex >= 0 }"
              :style="primaryIndicatorStyle"
              aria-hidden="true"
            ></span>

            <!-- Dashboard -->
            <router-link
              to="/"
              class="nav-item"
              :class="{ 'is-active': route.path === '/' }"
              :aria-label="t(navigationMessages.home)"
              @click="collapseNow"
            >
              <span class="nav-icon"><IconLayoutDashboard :size="20" :stroke-width="1.7" /></span>
              <span class="nav-label">{{ t(navigationMessages.home) }}</span>
            </router-link>

            <!-- Subject Hall -->
            <router-link
              to="/subjects"
              class="nav-item"
              :class="{ 'is-active': route.path === '/subjects' || route.path.startsWith('/subject/') }"
              :aria-label="t(navigationMessages.subjects)"
              @click="collapseNow"
            >
              <span class="nav-icon"><IconBooks :size="20" :stroke-width="1.7" /></span>
              <span class="nav-label">{{ t(navigationMessages.subjects) }}</span>
            </router-link>

            <!-- Timeline -->
            <router-link
              to="/timeline"
              class="nav-item"
              :class="{ 'is-active': route.path === '/timeline' }"
              :aria-label="t(navigationMessages.timeline)"
              @click="collapseNow"
            >
              <span class="nav-icon"><IconCalendarTime :size="20" :stroke-width="1.7" /></span>
              <span class="nav-label">{{ t(navigationMessages.timeline) }}</span>
            </router-link>

            <!-- Pomodoro -->
            <router-link
              to="/pomodoro"
              class="nav-item"
              :class="{ 'is-active': route.path === '/pomodoro' }"
              :aria-label="t(navigationMessages.focus)"
              @click="collapseNow"
            >
              <span class="nav-icon"><IconStopwatch :size="20" :stroke-width="1.7" /></span>
              <span class="nav-label">{{ t(navigationMessages.focus) }}</span>
            </router-link>

            <!-- Asset -->
            <router-link
              to="/asset"
              class="nav-item"
              :class="{ 'is-active': route.path === '/asset' }"
              :aria-label="t(navigationMessages.assets)"
              @click="collapseNow"
            >
              <span class="nav-icon"><IconDatabase :size="20" :stroke-width="1.7" /></span>
              <span class="nav-label">{{ t(navigationMessages.assets) }}</span>
            </router-link>
          </div>
        </Transition>
      </nav>

      <!-- Footer: Workspace Home + Theme Toggle + Profile (with Sync Status Dot) -->
      <div class="sidebar-footer">
        <Transition name="sidebar-footer-home">
          <router-link
            v-if="isWorkspaceRoute"
            to="/"
            class="sidebar-action-btn footer-home-btn"
            :aria-label="t(navigationMessages.home)"
            @click="collapseNow"
            @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'nav', item: 'home' })"
            @mouseleave="handleWorkspaceTooltipLeave"
          >
            <span class="action-icon"><IconHome :size="18" :stroke-width="1.8" /></span>
            <span class="footer-label">{{ t(navigationMessages.home) }}</span>
          </router-link>
        </Transition>

        <button
          type="button"
          class="sidebar-action-btn theme-toggle-btn"
          :aria-label="themeAction"
          @click="handleThemeToggle"
          @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'theme' })"
          @mouseleave="handleWorkspaceTooltipLeave"
        >
          <span class="action-icon">
            <Transition name="theme-flip" mode="out-in">
              <IconSun v-if="settingsStore.isDark" key="sun" :size="18" :stroke-width="1.8" class="theme-icon sun-icon" />
              <IconMoon v-else key="moon" :size="18" :stroke-width="1.8" class="theme-icon moon-icon" />
            </Transition>
          </span>
          <span class="footer-label">{{ t(settingsStore.isDark ? messages.lightMode : messages.darkMode) }}</span>
        </button>

        <div
          class="sidebar-avatar-entry"
          :class="{ 'is-active': route.path === '/profile' }"
          role="button"
          tabindex="0"
          :aria-label="t(navigationMessages.settings)"
          @click="navigateTo('/profile')"
          @keydown.enter="navigateTo('/profile')"
          @mouseenter="handleWorkspaceTooltipEnter($event, { type: 'profile' })"
          @mouseleave="handleWorkspaceTooltipLeave"
        >
          <div class="avatar-slot">
            <div class="avatar-visual">
              <img v-if="authStore.avatarUrl" :src="authStore.avatarUrl" class="sidebar-avatar-img" :alt="t(messages.avatar)" />
              <div v-else class="sidebar-avatar">{{ userInitial }}</div>

              <button
                type="button"
                class="avatar-sync-badge"
                :class="`status-${connectionProjection.level}`"
                :title="isWorkspaceRoute ? undefined : syncBadgeTitle"
                :aria-label="syncBadgeTitle"
                @click.stop="$emit('retrySync')"
                @keydown.enter.stop
                @keydown.space.stop
              >
                <span class="avatar-sync-ripple" :class="`status-${connectionProjection.level}`"></span>
                <span class="avatar-sync-dot" :class="`status-${connectionProjection.level}`"></span>
              </button>
            </div>
          </div>

          <div class="profile-meta">
            <span class="profile-name">{{ authStore.username || t(messages.profile) }}</span>
            <span
              class="profile-sync-text"
              :class="`status-${connectionProjection.level}`"
              :title="connectionProjection.message"
            >{{ connectionProjection.message }}</span>
          </div>
        </div>
      </div>
    </aside>

    <!-- Shared Floating Tooltip (Workspace Fixed Narrow Rail Only) -->
    <div
      v-if="isWorkspaceRoute && hoverTooltip"
      class="sidebar-tooltip-floating"
      :style="{ top: hoverTop + 'px' }"
    >
      <div class="tooltip-title">{{ hoverTooltip.title }}</div>
      <div v-if="hoverTooltip.description" class="tooltip-desc">{{ hoverTooltip.description }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  IconArrowLeft,
  IconBooks,
  IconCalendarTime,
  IconDatabase,
  IconFileText,
  IconHistory,
  IconHome,
  IconLayoutDashboard,
  IconLayoutGrid,
  IconMoon,
  IconNotes,
  IconStopwatch,
  IconSun,
} from '@tabler/icons-vue'
import { t } from '@/i18n'
import brandLogo from '@/assets/auralis-logo.png'
import { navigationMessages } from './navigationMessages'
import { useAuthStore } from '@/store/useAuthStore'
import { useSettingsStore } from '@/store/useSettingsStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useWorkspaceNavStore, type WorkspaceDrawerMode } from '@/store/useWorkspaceNavStore'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import type { ConnectionProjection } from '@/services/connectionStatusProjection'

const messages = {
  backHome: { 'zh-CN': '回到首页', en: 'Back to home', ja: 'ホームに戻る' },
  primaryNav: { 'zh-CN': '核心功能导航', en: 'Main navigation', ja: 'メインナビゲーション' },
  wsBack: { 'zh-CN': '返回', en: 'Back', ja: '戻る' },
  wsMaterials: { 'zh-CN': '材料', en: 'Files', ja: '資料' },
  wsNotes: { 'zh-CN': '笔记', en: 'Notes', ja: 'ノート' },
  wsBlocks: { 'zh-CN': '知识块', en: 'Blocks', ja: '知識ブロック' },
  wsReview: { 'zh-CN': '复习', en: 'Review', ja: '復習' },
  switchLight: { 'zh-CN': '切换浅色模式', en: 'Switch to light mode', ja: 'ライトモードに切り替える' },
  switchDark: { 'zh-CN': '切换深色模式', en: 'Switch to dark mode', ja: 'ダークモードに切り替える' },
  lightMode: { 'zh-CN': '浅色模式', en: 'Light mode', ja: 'ライトモード' },
  darkMode: { 'zh-CN': '深色模式', en: 'Dark mode', ja: 'ダークモード' },
  switchTheme: { 'zh-CN': '点击切换主题界面', en: 'Switch the appearance theme', ja: '外観テーマを切り替える' },
  profile: { 'zh-CN': '个人中心', en: 'Profile', ja: 'プロフィール' },
  avatar: { 'zh-CN': '用户头像', en: 'User avatar', ja: 'ユーザーのアバター' },
  syncNow: { 'zh-CN': '{status}（点击立即同步）', en: '{status} (click to sync now)', ja: '{status}（クリックして今すぐ同期）' },
  retrySync: { 'zh-CN': '{status} (点击重试)', en: '{status} (click to retry)', ja: '{status}（クリックして再試行）' },
}

const navDescriptions = {
  brand: { 'zh-CN': '智能学习与知识工作台', en: 'Workspace for learning and knowledge', ja: '学習と知識のワークスペース' },
  home: { 'zh-CN': '日程与知识总览', en: 'Schedule and knowledge overview', ja: '予定と知識の概要' },
  wsBack: { 'zh-CN': '返回学科空间列表', en: 'Return to subjects overview', ja: '科目一覧に戻る' },
  wsMaterials: { 'zh-CN': '展开或收起材料列表抽屉', en: 'Toggle source materials drawer', ja: '資料リストドロワーを開閉' },
  wsNotes: { 'zh-CN': '展开笔记目录或编写笔记', en: 'Browse and edit subject notes', ja: 'ノート一覧・編集を開く' },
  wsBlocks: { 'zh-CN': '查看、筛选与整理知识块', en: 'Browse and curate knowledge blocks', ja: '知識ブロックの一覧と整理' },
  wsReview: { 'zh-CN': '进入学科间隔复习模式', en: 'Start subject spaced review', ja: '科目の間隔復習を開始' },
}

const workspaceLabelMap = {
  wsBack: messages.wsBack,
  wsMaterials: messages.wsMaterials,
  wsNotes: messages.wsNotes,
  wsBlocks: messages.wsBlocks,
  wsReview: messages.wsReview,
} as const

type HoverTarget =
  | { type: 'nav'; item: keyof typeof navDescriptions }
  | { type: 'profile' }
  | { type: 'theme' }

const route = useRoute()
const router = useRouter()
const { connectionProjection } = defineProps<{ connectionProjection: ConnectionProjection }>()
defineEmits<{ retrySync: [] }>()
const authStore = useAuthStore()
const settingsStore = useSettingsStore()
const subjectStore = useSubjectStore()
const workspaceNavStore = useWorkspaceNavStore()
const isWorkspaceRoute = computed(() => route.name === 'SubjectWorkspace')
const navTransitionName = computed(() => (isWorkspaceRoute.value ? 'sidebar-nav-in' : 'sidebar-nav-out'))

const PRIMARY_NAV_ITEM_STRIDE = 50
const PRIMARY_NAV_INDICATOR_OFFSET = 12

const activePrimaryNavIndex = computed(() => {
  if (route.path === '/') return 0
  if (route.path === '/subjects' || route.path.startsWith('/subject/')) return 1
  if (route.path === '/timeline') return 2
  if (route.path === '/pomodoro') return 3
  if (route.path === '/asset') return 4
  return -1
})

const lastPrimaryNavIndex = ref(Math.max(0, activePrimaryNavIndex.value))

watch(activePrimaryNavIndex, (next) => {
  if (next >= 0) {
    lastPrimaryNavIndex.value = next
  }
})

const primaryIndicatorStyle = computed(() => ({
  transform: `translateY(${lastPrimaryNavIndex.value * PRIMARY_NAV_ITEM_STRIDE + PRIMARY_NAV_INDICATOR_OFFSET}px)`,
}))

const userInitial = computed(() => {
  return authStore.username ? authStore.username.charAt(0).toUpperCase() : 'U'
})

const themeAction = computed(() => t(settingsStore.isDark ? messages.switchLight : messages.switchDark))
const syncBadgeTitle = computed(() => connectionProjection.retryable
  ? t(connectionProjection.level === 'paused' ? messages.syncNow : messages.retrySync, { status: connectionProjection.message })
  : connectionProjection.message)

const sidebarSlotRef = ref<HTMLElement | null>(null)
const sidebarHovered = ref(false)
const sidebarFocused = ref(false)
const hoverState = ref<HoverTarget | null>(null)
const hoverTop = ref(0)
let expandTimer: ReturnType<typeof setTimeout> | null = null
let collapseTimer: ReturnType<typeof setTimeout> | null = null
let tooltipCloseTimer: ReturnType<typeof setTimeout> | null = null

const isExpanded = computed(
  () => !isWorkspaceRoute.value && (sidebarHovered.value || sidebarFocused.value),
)

const hoverTooltip = computed(() => {
  if (!isWorkspaceRoute.value) return null
  const target = hoverState.value
  if (target?.type === 'nav') {
    if (target.item === 'brand') {
      return {
        title: 'Auralis',
        description: t(navDescriptions.brand),
      }
    }
    const workspaceMsg = target.item in workspaceLabelMap
      ? workspaceLabelMap[target.item as keyof typeof workspaceLabelMap]
      : null
    return {
      title: workspaceMsg ? t(workspaceMsg) : t(navigationMessages[target.item as keyof typeof navigationMessages]),
      description: t(navDescriptions[target.item]),
    }
  }
  if (target?.type === 'theme') {
    return {
      title: t(settingsStore.isDark ? messages.lightMode : messages.darkMode),
      description: t(messages.switchTheme),
    }
  }
  if (target?.type === 'profile') {
    return {
      title: authStore.username || t(messages.profile),
      description: syncBadgeTitle.value,
    }
  }
  return null
})

const clearTimers = () => {
  if (expandTimer) {
    clearTimeout(expandTimer)
    expandTimer = null
  }
  if (collapseTimer) {
    clearTimeout(collapseTimer)
    collapseTimer = null
  }
}

const clearTooltipNow = () => {
  if (tooltipCloseTimer) {
    clearTimeout(tooltipCloseTimer)
    tooltipCloseTimer = null
  }
  hoverState.value = null
}

const collapseNow = () => {
  clearTimers()
  clearTooltipNow()
  sidebarHovered.value = false
  sidebarFocused.value = false
}

const handleThemeToggle = (event?: MouseEvent) => {
  settingsStore.toggleDark(event)
}

const navigateTo = (path: string) => {
  collapseNow()
  void router.push(path)
}

const selectWorkspaceSection = (section: 'blocks' | 'review') => {
  workspaceNavStore.requestSection(section)
  collapseNow()
}

const handleWorkspaceDrawerClick = (mode: WorkspaceDrawerMode) => {
  workspaceNavStore.requestDrawer(mode)
  collapseNow()
}

const handleWorkspaceTooltipEnter = (event: MouseEvent, target: HoverTarget) => {
  if (!isWorkspaceRoute.value) return
  if (tooltipCloseTimer) {
    clearTimeout(tooltipCloseTimer)
    tooltipCloseTimer = null
  }
  const element = event.currentTarget as HTMLElement | null
  const slotEl = sidebarSlotRef.value ?? element?.closest('.sidebar-rail-slot') ?? null
  if (!element || !slotEl) return
  const slotRect = slotEl.getBoundingClientRect()
  const targetRect = element.getBoundingClientRect()
  hoverTop.value = targetRect.top - slotRect.top + (targetRect.height / 2)
  hoverState.value = target
}

const handleWorkspaceTooltipLeave = () => {
  if (!isWorkspaceRoute.value) return
  if (tooltipCloseTimer) clearTimeout(tooltipCloseTimer)
  tooltipCloseTimer = setTimeout(() => {
    tooltipCloseTimer = null
    hoverState.value = null
  }, 100)
}

const handleWorkspaceDrawerEnter = (event: MouseEvent, mode: WorkspaceDrawerMode, item: 'wsMaterials' | 'wsNotes') => {
  if (workspaceNavStore.drawerPinned) {
    handleWorkspaceTooltipEnter(event, { type: 'nav', item })
    return
  }
  clearTooltipNow()
  workspaceNavStore.beginDrawerHover(mode)
}

const handleWorkspaceDrawerLeave = () => {
  if (workspaceNavStore.drawerPinned) {
    handleWorkspaceTooltipLeave()
    return
  }
  workspaceNavStore.scheduleDrawerHoverClose(220)
}

const handleSidebarEnter = () => {
  if (isWorkspaceRoute.value) return
  if (collapseTimer) {
    clearTimeout(collapseTimer)
    collapseTimer = null
  }
  if (sidebarHovered.value) return
  if (expandTimer) clearTimeout(expandTimer)
  expandTimer = setTimeout(() => {
    expandTimer = null
    sidebarHovered.value = true
  }, 55)
}

const handleSidebarLeave = () => {
  if (isWorkspaceRoute.value) return
  if (expandTimer) {
    clearTimeout(expandTimer)
    expandTimer = null
  }
  if (collapseTimer) clearTimeout(collapseTimer)
  collapseTimer = setTimeout(() => {
    collapseTimer = null
    sidebarHovered.value = false
  }, 180)
}

const handleSidebarFocusIn = (event: FocusEvent) => {
  if (isWorkspaceRoute.value) return
  const target = event.target as HTMLElement | null
  if (!target?.matches?.(':focus-visible')) return
  clearTimers()
  sidebarFocused.value = true
}

const handleSidebarFocusOut = (event: FocusEvent) => {
  if (isWorkspaceRoute.value) return
  const next = event.relatedTarget as Node | null
  if (next && sidebarSlotRef.value?.contains(next)) return
  sidebarFocused.value = false
}

const handleWindowKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
  if (event.key !== 'Escape') return
  const wasExpanded = isExpanded.value
  clearTooltipNow()
  if (workspaceNavStore.drawerHoverActive) {
    workspaceNavStore.clearDrawerHover()
  }
  if (!wasExpanded) return
  collapseNow()
  const active = document.activeElement as HTMLElement | null
  if (active && sidebarSlotRef.value?.contains(active)) {
    active.blur()
  }
}

const handleWindowBlur = () => {
  collapseNow()
  workspaceNavStore.clearDrawerHover()
}

watch(() => route.fullPath, () => {
  collapseNow()
})

onMounted(async () => {
  window.addEventListener('keydown', handleWindowKeydown)
  window.addEventListener('blur', handleWindowBlur)
  if (!authStore.isAuthenticated) return
  void authStore.loadAvatar()
  try {
    await subjectStore.loadSubjects()
  } catch (error) {
    console.warn('[AppSidebar] subjects load failed', error)
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', handleWindowKeydown)
  window.removeEventListener('blur', handleWindowBlur)
  clearTimers()
  clearTooltipNow()
  workspaceNavStore.clearDrawerHover()
})
</script>

<style scoped>
.sidebar-rail-slot {
  width: var(--sidebar-width);
  height: 100vh;
  flex-shrink: 0;
  position: relative;
  z-index: 60;
  -webkit-app-region: no-drag;
}

.sidebar {
  position: absolute;
  top: 0;
  left: 0;
  bottom: 0;
  width: var(--sidebar-width);
  background: #F7F6F3;
  border-right: 1px solid #ECEAE4;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  overflow: hidden;
  user-select: none;
  box-sizing: border-box;
  transition:
    width 0.24s cubic-bezier(0.16, 1, 0.3, 1),
    background-color 0.2s ease,
    border-color 0.2s ease,
    border-radius 0.22s ease,
    box-shadow 0.22s ease;
}

.sidebar-rail-slot.is-expanded .sidebar {
  width: var(--sidebar-expanded-width);
  background: rgba(255, 255, 255, 0.97);
  backdrop-filter: blur(16px);
  border-right-color: #E6E3DC;
  border-radius: 0 16px 16px 0;
  box-shadow: 12px 0 36px rgba(28, 30, 26, 0.10), 2px 0 8px rgba(28, 30, 26, 0.04);
}

/* Brand */
.sidebar-brand {
  height: var(--header-height);
  padding: 0 12px;
  width: 100%;
  display: flex;
  align-items: center;
  gap: 4px;
  position: relative;
  cursor: pointer;
  outline: none;
  border-bottom: 1px solid #ECEAE4;
  margin-bottom: 12px;
  box-sizing: border-box;
  flex-shrink: 0;
}

.sidebar-brand:focus-visible {
  outline: 2px solid #6B7B5C;
  outline-offset: -3px;
  border-radius: 10px;
}

.brand-icon {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  border-radius: 8px;
}

.sidebar-brand:hover .brand-icon {
  transform: scale(1.06);
}

.sidebar-brand:active .brand-icon {
  transform: scale(0.96);
}

.brand-logo-img {
  width: 34px;
  height: 34px;
  object-fit: contain;
  display: block;
  filter: drop-shadow(0 1px 2px rgba(44, 46, 43, 0.14));
}

html.dark .brand-logo-img {
  filter: drop-shadow(0 1px 3px rgba(0, 0, 0, 0.35));
}

.brand-wordmark {
  flex: 1;
  min-width: 0;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: #2C2E2B;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

/* Fixed Primary Navigation (Strictly 5 Items) */
.sidebar-primary-nav {
  position: relative;
  flex-shrink: 0;
  padding: 2px 0 0;
  width: 100%;
  box-sizing: border-box;
}

.sidebar-nav-group {
  width: 100%;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
}

.sidebar-nav-group--primary {
  position: relative;
  padding: 0 12px;
  gap: 6px;
  align-items: stretch;
}

.sidebar-nav-group--workspace {
  padding: 0;
  gap: 8px;
  align-items: center;
}

.primary-active-indicator {
  position: absolute;
  left: 0;
  top: 0;
  width: 3px;
  height: 20px;
  border-radius: 0 3px 3px 0;
  background: #6B7B5C;
  opacity: 0;
  pointer-events: none;
  transition:
    transform 0.26s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease;
}

.primary-active-indicator.is-visible {
  opacity: 1;
}

.sidebar-nav-in-enter-active,
.sidebar-nav-out-enter-active {
  transition:
    opacity 0.22s ease,
    transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.sidebar-nav-in-leave-active,
.sidebar-nav-out-leave-active {
  position: absolute;
  top: 2px;
  left: 0;
  right: 0;
  pointer-events: none;
  transition:
    opacity 0.15s ease,
    transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.sidebar-nav-in-enter-from {
  opacity: 0;
  transform: translateX(12px);
}

.sidebar-nav-in-leave-to {
  opacity: 0;
  transform: translateX(-10px);
}

.sidebar-nav-out-enter-from {
  opacity: 0;
  transform: translateX(-12px);
}

.sidebar-nav-out-leave-to {
  opacity: 0;
  transform: translateX(10px);
}

.nav-item {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  width: 100%;
  height: 44px;
  flex-shrink: 0;
  padding: 0;
  border-radius: 11px;
  border: none;
  background: transparent;
  color: #5C5B56;
  text-decoration: none;
  font-family: inherit;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
  position: relative;
  cursor: pointer;
  outline: none;
  box-sizing: border-box;
}

.nav-active-indicator {
  position: absolute;
  left: -12px;
  top: 50%;
  transform: translateY(-50%);
  width: 3px;
  height: 0;
  background: #6B7B5C;
  border-radius: 0 3px 3px 0;
  transition: height 0.22s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.18s ease;
  opacity: 0;
}

.nav-item:hover {
  background: rgba(0, 0, 0, 0.045);
  color: #2C2E2B;
}

.nav-item:active {
  transform: scale(0.98);
}

.nav-item:focus-visible {
  outline: 2px solid #6B7B5C;
  outline-offset: 1px;
}

.nav-item.is-active {
  background: rgba(107, 123, 92, 0.12);
  color: #4F6338;
}

.nav-item.is-active .nav-active-indicator {
  height: 20px;
  opacity: 1;
}

.nav-icon {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.nav-label {
  flex: 1;
  min-width: 0;
  padding-right: 12px;
  font-size: 13.5px;
  font-weight: 500;
  line-height: 1.25;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.nav-item.is-active .nav-label {
  font-weight: 600;
}

.sidebar-rail-slot.is-expanded .brand-wordmark,
.sidebar-rail-slot.is-expanded .nav-label,
.sidebar-rail-slot.is-expanded .footer-label,
.sidebar-rail-slot.is-expanded .profile-meta {
  opacity: 1;
  transform: translateX(0);
}

/* Workspace Fixed Narrow Rail Overrides */
.sidebar-rail-slot.is-workspace-rail .brand-wordmark,
.sidebar-rail-slot.is-workspace-rail .footer-label,
.sidebar-rail-slot.is-workspace-rail .profile-meta {
  display: none;
}

.sidebar-rail-slot.is-workspace-rail .sidebar-brand {
  justify-content: center;
  padding: 0;
  gap: 0;
}

.nav-item.is-workspace-item {
  width: 52px;
  height: 48px;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  padding: 0;
  margin-bottom: 0;
}

.nav-item.is-workspace-item .nav-icon {
  width: auto;
  height: auto;
}

.nav-item.is-workspace-item .nav-active-indicator {
  left: -8px;
}

.ws-nav-label {
  font-size: 11px;
  font-weight: 600;
  line-height: 1;
  letter-spacing: -0.01em;
}

.sidebar-rail-slot.is-workspace-rail .sidebar-footer {
  --footer-gap: 12px;
  padding: 14px 0 18px;
  align-items: center;
}

.sidebar-rail-slot.is-workspace-rail .sidebar-action-btn {
  width: 34px;
  height: 34px;
  justify-content: center;
}

.sidebar-rail-slot.is-workspace-rail .action-icon {
  width: auto;
  height: auto;
}

.sidebar-rail-slot.is-workspace-rail .sidebar-avatar-entry {
  width: auto;
  height: auto;
  justify-content: center;
}

.sidebar-rail-slot.is-workspace-rail .avatar-slot {
  width: auto;
  height: auto;
}

/* Footer Section: Workspace Home + Theme Toggle + Profile */
.sidebar-footer {
  --footer-gap: 6px;
  margin-top: auto;
  padding: 10px 12px 12px;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--footer-gap);
  border-top: 1px solid #ECEAE4;
  flex-shrink: 0;
  box-sizing: border-box;
  transition: padding 0.22s ease, gap 0.22s ease;
}

.sidebar-footer-home-enter-active,
.sidebar-footer-home-leave-active {
  overflow: hidden;
  transition:
    max-height 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    margin-bottom 0.22s cubic-bezier(0.22, 1, 0.36, 1),
    opacity 0.18s ease,
    transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
}

.sidebar-footer-home-enter-from,
.sidebar-footer-home-leave-to {
  max-height: 0;
  margin-bottom: calc(var(--footer-gap) * -1);
  opacity: 0;
  transform: translateY(4px) scale(0.92);
}

.sidebar-footer-home-enter-to,
.sidebar-footer-home-leave-from {
  max-height: 40px;
  margin-bottom: 0;
  opacity: 1;
  transform: translateY(0) scale(1);
}

.sidebar-action-btn {
  width: 100%;
  height: 40px;
  padding: 0;
  border-radius: 10px;
  background: transparent;
  border: 1px solid transparent;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
  outline: none;
  color: #5C5B56;
  text-decoration: none;
  font-family: inherit;
  box-sizing: border-box;
}

.sidebar-action-btn:hover {
  background: rgba(0, 0, 0, 0.045);
  border-color: #ECEAE4;
  color: #2C2E2B;
}

.sidebar-action-btn:active {
  transform: scale(0.98);
}

.sidebar-action-btn:focus-visible {
  outline: 2px solid #6B7B5C;
  outline-offset: 1px;
}

.action-icon {
  width: 42px;
  height: 38px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.footer-label {
  flex: 1;
  min-width: 0;
  padding-right: 10px;
  font-size: 13px;
  font-weight: 500;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.theme-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  transition: transform 0.25s ease, color 0.2s ease;
}

.sun-icon {
  color: #D49B42;
}

.moon-icon {
  color: #5C6B4D;
}

.theme-toggle-btn:hover .sun-icon {
  transform: rotate(25deg);
}

.theme-toggle-btn:hover .moon-icon {
  transform: rotate(-18deg);
  color: #4F6338;
}

/* Profile Avatar Entry */
.sidebar-avatar-entry {
  width: 100%;
  height: 44px;
  border-radius: 11px;
  position: relative;
  cursor: pointer;
  outline: none;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  box-sizing: border-box;
  transition: background-color 0.16s ease;
}

.sidebar-avatar-entry:focus-visible {
  outline: 2px solid #6B7B5C;
  outline-offset: 1px;
}

.sidebar-rail-slot.is-expanded .sidebar-avatar-entry:hover {
  background: rgba(0, 0, 0, 0.045);
}

.sidebar-rail-slot.is-expanded .sidebar-avatar-entry.is-active {
  background: rgba(107, 123, 92, 0.12);
}

.avatar-slot {
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.avatar-visual {
  position: relative;
  width: 34px;
  height: 34px;
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
}

.sidebar-avatar {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: #6B7B5C;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 13.5px;
  font-weight: 600;
  color: #FFFFFF;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  transition: transform 0.18s ease, background-color 0.18s ease;
}

.sidebar-avatar-entry:hover .sidebar-avatar {
  background: #5B6B4D;
  transform: scale(1.04);
}

.sidebar-avatar-entry.is-active .sidebar-avatar,
.sidebar-avatar-entry.is-active .sidebar-avatar-img {
  box-shadow: 0 0 0 2px #6B7B5C;
}

.sidebar-avatar-img {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  object-fit: cover;
  display: block;
  border: 1px solid #ECEAE4;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06);
  transition: transform 0.18s ease, border-color 0.18s ease;
}

.sidebar-avatar-entry:hover .sidebar-avatar-img {
  transform: scale(1.04);
  border-color: #6B7B5C;
}

.profile-meta {
  flex: 1;
  min-width: 0;
  padding-right: 10px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 1px;
  overflow: hidden;
  opacity: 0;
  transform: translateX(-6px);
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.profile-name {
  width: 100%;
  font-size: 13px;
  font-weight: 600;
  color: #2C2E2B;
  line-height: 1.25;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.profile-sync-text {
  width: 100%;
  font-size: 11px;
  line-height: 1.25;
  color: #8A8882;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.profile-sync-text.status-ready {
  color: #5C6F47;
}

.profile-sync-text.status-error {
  color: #C45E5E;
}

.profile-sync-text.status-syncing,
.profile-sync-text.status-offline,
.profile-sync-text.status-reconnecting,
.profile-sync-text.status-paused {
  color: #A87C4F;
}

/* Sync Status Dot */
.avatar-sync-badge {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 12px;
  height: 12px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: #F7F6F3;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 2;
  box-shadow: 0 0 0 2px #F7F6F3;
  transition: transform 0.18s ease, background-color 0.2s ease, box-shadow 0.2s ease;
}

.sidebar-rail-slot.is-expanded .avatar-sync-badge {
  background: #FFFFFF;
  box-shadow: 0 0 0 2px #FFFFFF;
}

.avatar-sync-badge:hover {
  transform: scale(1.22);
}

.avatar-sync-badge:focus-visible {
  outline: 2px solid #6B7B5C;
  outline-offset: 2px;
}

.avatar-sync-ripple {
  position: absolute;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  opacity: 0.25;
  pointer-events: none;
}

.avatar-sync-ripple.status-ready {
  background: #6B7B5C;
  animation: ripple-spread 3s ease-out infinite;
}

.avatar-sync-ripple.status-syncing {
  background: #C89B6D;
  animation: ripple-spread 1.4s ease-out infinite;
}

.avatar-sync-ripple.status-error {
  background: #D47B7B;
  animation: ripple-spread 1.8s ease-out infinite;
}

@keyframes ripple-spread {
  0% { transform: scale(0.7); opacity: 0.55; }
  100% { transform: scale(1.65); opacity: 0; }
}

.avatar-sync-dot {
  width: 7.5px;
  height: 7.5px;
  border-radius: 50%;
  position: relative;
  z-index: 1;
}

.avatar-sync-dot.status-ready {
  background: #6B7B5C;
}

.avatar-sync-dot.status-syncing {
  background: #C89B6D;
}

.avatar-sync-dot.status-error {
  background: #D47B7B;
}

.avatar-sync-dot.status-offline,
.avatar-sync-dot.status-reconnecting,
.avatar-sync-dot.status-paused {
  background: #C89B6D;
}

/* Custom Light Tooltip (Workspace Fixed Narrow Rail Only) */
.sidebar-tooltip-floating {
  position: absolute;
  left: calc(var(--sidebar-width) + 10px);
  transform: translateY(-50%);
  background: #FFFFFF;
  border: 1px solid #ECEAE4;
  border-radius: 10px;
  padding: 8px 12px;
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  white-space: nowrap;
  z-index: 1000;
  display: flex;
  flex-direction: column;
  gap: 2px;
  text-align: left;
  pointer-events: none;
  animation: fade-slide-in 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes fade-slide-in {
  from { opacity: 0; transform: translateY(-50%) translateX(-4px); }
  to { opacity: 1; transform: translateY(-50%) translateX(0); }
}

.tooltip-title {
  font-size: 12px;
  font-weight: 600;
  color: #2C2E2B;
}

.tooltip-desc {
  font-size: 11px;
  color: #8A8882;
}

/* Dark Mode Overrides */
html.dark .sidebar {
  background: #181816;
  border-right-color: rgba(255, 255, 255, 0.07);
}

html.dark .sidebar-rail-slot.is-expanded .sidebar {
  background: rgba(34, 33, 31, 0.97);
  border-right-color: rgba(255, 255, 255, 0.09);
  box-shadow: 16px 0 44px rgba(0, 0, 0, 0.46), 2px 0 10px rgba(0, 0, 0, 0.26);
}

html.dark .sidebar-brand {
  border-bottom-color: rgba(255, 255, 255, 0.07);
}

html.dark .brand-wordmark,
html.dark .profile-name {
  color: #ECEAE4;
}

html.dark .nav-item {
  color: #8E8B83;
}

html.dark .nav-item:hover {
  background: rgba(255, 255, 255, 0.06);
  color: #ECEAE4;
}

html.dark .nav-item.is-active {
  background: rgba(139, 154, 110, 0.18);
  color: #C5D4B7;
}

html.dark .nav-active-indicator,
html.dark .primary-active-indicator {
  background: #8B9A6E;
}

html.dark .profile-sync-text {
  color: #8E8B83;
}

html.dark .profile-sync-text.status-ready {
  color: #A6BA90;
}

html.dark .profile-sync-text.status-error {
  color: #DF8E8E;
}

html.dark .profile-sync-text.status-syncing,
html.dark .profile-sync-text.status-offline,
html.dark .profile-sync-text.status-reconnecting,
html.dark .profile-sync-text.status-paused {
  color: #D4A87E;
}

html.dark .sidebar-brand:focus-visible,
html.dark .nav-item:focus-visible,
html.dark .sidebar-action-btn:focus-visible,
html.dark .sidebar-avatar-entry:focus-visible,
html.dark .avatar-sync-badge:focus-visible {
  outline-color: #8B9A6E;
}

html.dark .sidebar-footer {
  border-top-color: rgba(255, 255, 255, 0.07);
}

html.dark .sidebar-action-btn {
  color: #8E8B83;
}

html.dark .sidebar-action-btn:hover {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.08);
  color: #ECEAE4;
}

html.dark .moon-icon {
  color: #C5D4B7;
}

html.dark .sidebar-rail-slot.is-expanded .sidebar-avatar-entry:hover {
  background: rgba(255, 255, 255, 0.06);
}

html.dark .sidebar-rail-slot.is-expanded .sidebar-avatar-entry.is-active {
  background: rgba(139, 154, 110, 0.18);
}

html.dark .sidebar-avatar {
  background: #5E6E4F;
}

html.dark .sidebar-avatar-entry:hover .sidebar-avatar {
  background: #6D7E5C;
}

html.dark .sidebar-avatar-entry.is-active .sidebar-avatar,
html.dark .sidebar-avatar-entry.is-active .sidebar-avatar-img {
  box-shadow: 0 0 0 2px #8B9A6E;
}

html.dark .sidebar-avatar-img {
  border-color: rgba(255, 255, 255, 0.1);
}

html.dark .avatar-sync-badge {
  background: #181816;
  box-shadow: 0 0 0 2px #181816;
}

html.dark .sidebar-rail-slot.is-expanded .avatar-sync-badge {
  background: #22211F;
  box-shadow: 0 0 0 2px #22211F;
}

html.dark .sidebar-tooltip-floating {
  background: #2C2B28;
  border-color: rgba(255, 255, 255, 0.08);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
}

html.dark .tooltip-title {
  color: #ECEAE4;
}

html.dark .tooltip-desc {
  color: #8E8B83;
}

@media (prefers-reduced-motion: reduce) {
  .sidebar,
  .brand-wordmark,
  .nav-label,
  .footer-label,
  .profile-meta,
  .primary-active-indicator,
  .sidebar-nav-in-enter-active,
  .sidebar-nav-in-leave-active,
  .sidebar-nav-out-enter-active,
  .sidebar-nav-out-leave-active,
  .sidebar-footer,
  .sidebar-footer-home-enter-active,
  .sidebar-footer-home-leave-active {
    transition: none !important;
  }

  .sidebar-tooltip-floating {
    animation: none;
  }
}
</style>
