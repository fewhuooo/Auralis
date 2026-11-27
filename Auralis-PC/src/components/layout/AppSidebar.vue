<template>
  <aside class="sidebar">
    <!-- Brand Logo -->
    <div
      class="sidebar-brand"
      role="button"
      tabindex="0"
      :aria-label="t(messages.backHome)"
      @click="router.push('/')"
      @keydown.enter="router.push('/')"
      @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'brand' })"
      @mouseleave="handleMouseLeave"
    >
      <div class="brand-icon">
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none">
          <rect width="28" height="28" rx="8" fill="url(#brand-grad)" class="brand-rect" />
          <path d="M7.5 14L11.5 10L16.5 14L20.5 10" stroke="white" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" class="brand-wave-1" />
          <path d="M7.5 18L11.5 14L16.5 18L20.5 14" stroke="white" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.6" class="brand-wave-2" />
          <defs>
            <linearGradient id="brand-grad" x1="0" y1="0" x2="28" y2="28" gradientUnits="userSpaceOnUse">
              <stop stop-color="#6B7B5C" />
              <stop offset="1" stop-color="#5B6B4D" />
            </linearGradient>
          </defs>
        </svg>
      </div>
    </div>

    <!-- Primary Fixed Navigation (Strictly 5 Top-Level Features, Swapped In-Place Inside Workspace) -->
    <nav class="sidebar-primary-nav" :aria-label="t(messages.primaryNav)">
      <template v-if="isWorkspaceRoute">
        <button
          type="button"
          class="nav-item is-workspace-item"
          :aria-label="t(messages.wsBack)"
          @click="router.push('/subjects')"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'wsBack' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-icon"><IconArrowLeft :size="18" :stroke-width="1.8" /></span>
          <span class="ws-nav-label">{{ t(messages.wsBack) }}</span>
        </button>

        <button
          type="button"
          class="nav-item is-workspace-item"
          :class="{ 'is-active': workspaceNavStore.drawerOpen && workspaceNavStore.drawerMode === 'files' }"
          :aria-label="t(messages.wsMaterials)"
          @click="workspaceNavStore.requestDrawer('files')"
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
          @click="workspaceNavStore.requestDrawer('notes')"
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
          @click="workspaceNavStore.requestSection('blocks')"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'wsBlocks' })"
          @mouseleave="handleMouseLeave"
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
          @click="workspaceNavStore.requestSection('review')"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'wsReview' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconHistory :size="18" :stroke-width="1.8" /></span>
          <span class="ws-nav-label">{{ t(messages.wsReview) }}</span>
        </button>
      </template>

      <template v-else>
        <!-- Dashboard -->
        <router-link
          to="/"
          class="nav-item"
          :class="{ 'is-active': route.path === '/' }"
          :aria-label="t(navigationMessages.home)"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'home' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconLayoutDashboard :size="20" :stroke-width="1.7" /></span>
        </router-link>

        <!-- Subject Hall -->
        <router-link
          to="/subjects"
          class="nav-item"
          :class="{ 'is-active': route.path === '/subjects' || route.path.startsWith('/subject/') }"
          :aria-label="t(navigationMessages.subjects)"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'subjects' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconBooks :size="20" :stroke-width="1.7" /></span>
        </router-link>

        <!-- Timeline -->
        <router-link
          to="/timeline"
          class="nav-item"
          :class="{ 'is-active': route.path === '/timeline' }"
          :aria-label="t(navigationMessages.timeline)"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'timeline' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconCalendarTime :size="20" :stroke-width="1.7" /></span>
        </router-link>

        <!-- Pomodoro -->
        <router-link
          to="/pomodoro"
          class="nav-item"
          :class="{ 'is-active': route.path === '/pomodoro' }"
          :aria-label="t(navigationMessages.focus)"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'focus' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconStopwatch :size="20" :stroke-width="1.7" /></span>
        </router-link>

        <!-- Asset -->
        <router-link
          to="/asset"
          class="nav-item"
          :class="{ 'is-active': route.path === '/asset' }"
          :aria-label="t(navigationMessages.assets)"
          @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'assets' })"
          @mouseleave="handleMouseLeave"
        >
          <span class="nav-active-indicator"></span>
          <span class="nav-icon"><IconDatabase :size="20" :stroke-width="1.7" /></span>
        </router-link>
      </template>
    </nav>

    <!-- Footer: Workspace Home + Theme Toggle + Profile (with Sync Status Dot) -->
    <div class="sidebar-footer">
      <router-link
        v-if="isWorkspaceRoute"
        to="/"
        class="sidebar-action-btn"
        :aria-label="t(navigationMessages.home)"
        @mouseenter="handleMouseEnter($event, { type: 'nav', item: 'home' })"
        @mouseleave="handleMouseLeave"
      >
        <IconHome :size="17" :stroke-width="1.8" />
      </router-link>

      <button
        type="button"
        class="sidebar-action-btn theme-toggle-btn"
        :aria-label="themeAction"
        @click="handleThemeToggle"
        @mouseenter="handleMouseEnter($event, { type: 'theme' })"
        @mouseleave="handleMouseLeave"
      >
        <Transition name="theme-flip" mode="out-in">
          <IconSun v-if="settingsStore.isDark" key="sun" :size="17" :stroke-width="1.8" class="theme-icon sun-icon" />
          <IconMoon v-else key="moon" :size="17" :stroke-width="1.8" class="theme-icon moon-icon" />
        </Transition>
      </button>

      <div
        class="sidebar-avatar-entry"
        :class="{ 'is-active': route.path === '/profile' }"
        role="button"
        tabindex="0"
        :aria-label="t(navigationMessages.settings)"
        @click="router.push('/profile')"
        @keydown.enter="router.push('/profile')"
        @mouseenter="handleMouseEnter($event, { type: 'profile' })"
        @mouseleave="handleMouseLeave"
      >
        <img v-if="authStore.avatarUrl" :src="authStore.avatarUrl" class="sidebar-avatar-img" :alt="t(messages.avatar)" />
        <div v-else class="sidebar-avatar">{{ userInitial }}</div>

        <button
          type="button"
          class="avatar-sync-badge"
          :class="`status-${connectionProjection.level}`"
          :aria-label="syncBadgeTitle"
          @click.stop="$emit('retrySync')"
        >
          <span class="avatar-sync-ripple" :class="`status-${connectionProjection.level}`"></span>
          <span class="avatar-sync-dot" :class="`status-${connectionProjection.level}`"></span>
        </button>
      </div>
    </div>

    <!-- Shared Floating Tooltip -->
    <div
      v-if="hoverTooltip"
      class="sidebar-tooltip-floating"
      :style="{ top: hoverTop + 'px' }"
    >
      <div class="tooltip-title">{{ hoverTooltip.title }}</div>
      <div v-if="hoverTooltip.description" class="tooltip-desc">{{ hoverTooltip.description }}</div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, onMounted, onUnmounted } from 'vue'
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
import { navigationMessages } from './navigationMessages'
import { useAuthStore } from '@/store/useAuthStore'
import { useSettingsStore } from '@/store/useSettingsStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useWorkspaceNavStore, type WorkspaceDrawerMode } from '@/store/useWorkspaceNavStore'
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
  subjects: { 'zh-CN': '浏览与管理学科', en: 'Browse and manage subjects', ja: '科目の閲覧と管理' },
  timeline: { 'zh-CN': '日程规划与任务安排', en: 'Plan your schedule and tasks', ja: '予定とタスクの管理' },
  focus: { 'zh-CN': '番茄钟专注与休息', en: 'Pomodoro focus sessions and breaks', ja: 'ポモドーロによる集中と休憩' },
  assets: { 'zh-CN': '文件资料与解析队列', en: 'Study files and document processing queue', ja: '資料ファイルと解析キュー' },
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

const route = useRoute()
const router = useRouter()
const { connectionProjection } = defineProps<{ connectionProjection: ConnectionProjection }>()
defineEmits<{ retrySync: [] }>()
const authStore = useAuthStore()
const settingsStore = useSettingsStore()
const subjectStore = useSubjectStore()
const workspaceNavStore = useWorkspaceNavStore()
const isWorkspaceRoute = computed(() => route.name === 'SubjectWorkspace')

const userInitial = computed(() => {
  return authStore.username ? authStore.username.charAt(0).toUpperCase() : 'U'
})

const handleThemeToggle = (event?: MouseEvent) => {
  settingsStore.toggleDark(event)
}

type HoverTarget =
  | { type: 'nav'; item: keyof typeof navDescriptions }
  | { type: 'profile' }
  | { type: 'theme' }

const hoverState = ref<HoverTarget | null>(null)
const hoverTop = ref(0)
let closeTimeout: ReturnType<typeof setTimeout> | null = null

const themeAction = computed(() => t(settingsStore.isDark ? messages.switchLight : messages.switchDark))
const syncBadgeTitle = computed(() => connectionProjection.retryable
  ? t(connectionProjection.level === 'paused' ? messages.syncNow : messages.retrySync, { status: connectionProjection.message })
  : connectionProjection.message)

const hoverTooltip = computed(() => {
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

const handleMouseEnter = (event: MouseEvent, target: HoverTarget) => {
  if (closeTimeout) {
    clearTimeout(closeTimeout)
    closeTimeout = null
  }
  const element = event.currentTarget as HTMLElement
  const sidebarEl = element.closest('.sidebar')
  if (!sidebarEl) return
  const sidebarRect = sidebarEl.getBoundingClientRect()
  const targetRect = element.getBoundingClientRect()
  hoverTop.value = targetRect.top - sidebarRect.top + (targetRect.height / 2)
  hoverState.value = target
}

const handleMouseLeave = () => {
  if (closeTimeout) clearTimeout(closeTimeout)
  closeTimeout = setTimeout(() => {
    hoverState.value = null
  }, 100)
}

const handleWorkspaceDrawerEnter = (event: MouseEvent, mode: WorkspaceDrawerMode, item: 'wsMaterials' | 'wsNotes') => {
  if (workspaceNavStore.drawerPinned) {
    handleMouseEnter(event, { type: 'nav', item })
    return
  }
  if (closeTimeout) {
    clearTimeout(closeTimeout)
    closeTimeout = null
  }
  hoverState.value = null
  workspaceNavStore.beginDrawerHover(mode)
}

const handleWorkspaceDrawerLeave = () => {
  if (workspaceNavStore.drawerPinned) {
    handleMouseLeave()
    return
  }
  workspaceNavStore.scheduleDrawerHoverClose(220)
}

onMounted(async () => {
  if (!authStore.isAuthenticated) return
  void authStore.loadAvatar()
  try {
    await subjectStore.loadSubjects()
  } catch (error) {
    console.warn('[AppSidebar] subjects load failed', error)
  }
})

onUnmounted(() => {
  if (closeTimeout) clearTimeout(closeTimeout)
  workspaceNavStore.clearDrawerHover()
})
</script>

<style scoped>
.sidebar {
  width: var(--sidebar-width);
  height: 100vh;
  background: #F7F6F3;
  border-right: 1px solid #ECEAE4;
  display: flex;
  flex-direction: column;
  position: relative;
  z-index: 10;
  align-items: center;
  user-select: none;
  flex-shrink: 0;
  box-sizing: border-box;
}

/* Brand */
.sidebar-brand {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 22px 0 18px;
  width: 100%;
  position: relative;
  cursor: pointer;
  outline: none;
  border-bottom: 1px solid #ECEAE4;
  margin-bottom: 16px;
}

.brand-icon {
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

.brand-rect {
  transition: all 0.25s ease;
}

/* Fixed Primary Navigation (Strictly 5 Items) */
.sidebar-primary-nav {
  flex-shrink: 0;
  padding: 2px 0 0;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.nav-item {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  flex-shrink: 0;
  border-radius: 11px;
  color: #5C5B56;
  text-decoration: none;
  transition: background-color 0.16s ease, color 0.16s ease, transform 0.16s ease;
  position: relative;
  margin-bottom: 8px;
  cursor: pointer;
  outline: none;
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
  background: rgba(0, 0, 0, 0.04);
  color: #2C2E2B;
}

.nav-item:active {
  transform: scale(0.96);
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
  font-size: 19px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.nav-item.is-workspace-item {
  width: 52px;
  height: 48px;
  flex-direction: column;
  gap: 3px;
  padding: 0;
  border: none;
  background: transparent;
  font-family: inherit;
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

/* Footer Section: Theme Toggle + Profile */
.sidebar-footer {
  margin-top: auto;
  padding: 14px 0 18px;
  width: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  border-top: 1px solid #ECEAE4;
  flex-shrink: 0;
}

.sidebar-action-btn {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: transparent;
  border: 1px solid transparent;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
  outline: none;
  color: #5C5B56;
}

.sidebar-action-btn:hover {
  background: rgba(0, 0, 0, 0.04);
  border-color: #ECEAE4;
  color: #2C2E2B;
}

.sidebar-action-btn:active {
  transform: scale(0.92);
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
  position: relative;
  cursor: pointer;
  outline: none;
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
  transition: transform 0.18s ease;
}

.avatar-sync-badge:hover {
  transform: scale(1.22);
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

/* Custom Light Tooltip */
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

html.dark .sidebar-brand {
  border-bottom-color: rgba(255, 255, 255, 0.07);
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

html.dark .nav-active-indicator {
  background: #8B9A6E;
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
</style>
