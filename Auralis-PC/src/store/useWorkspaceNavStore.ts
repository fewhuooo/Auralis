import { onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from '@/store/useAuthStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'

export type WorkspaceNavCenterView = 'preview' | 'note' | 'blocks' | 'review' | 'stats' | 'overview' | 'summary'
export type WorkspaceDrawerMode = 'files' | 'notes'
export type WorkspaceSection = 'blocks' | 'review' | 'stats'

export type WorkspaceNavCommand =
  | { type: 'drawer'; mode: WorkspaceDrawerMode; seq: number }
  | { type: 'section'; section: WorkspaceSection; seq: number }

/** Coordinates in-place workspace sidebar navigation and header context across layout and workspace views. */
export const useWorkspaceNavStore = defineStore('workspaceNav', () => {
  const authStore = useAuthStore()
  const subjectId = ref<string | null>(null)
  const subjectName = ref('')
  const activeView = ref<WorkspaceNavCenterView>('overview')
  const drawerOpen = ref(false)
  const drawerMode = ref<WorkspaceDrawerMode>('files')
  const drawerPinned = ref(false)
  const drawerHoverActive = ref(false)
  const drawerHoverMode = ref<WorkspaceDrawerMode | null>(null)
  const command = ref<WorkspaceNavCommand | null>(null)
  let commandSeq = 0
  let hoverCloseTimer: ReturnType<typeof setTimeout> | null = null

  const clearDrawerHover = (): void => {
    if (hoverCloseTimer) {
      clearTimeout(hoverCloseTimer)
      hoverCloseTimer = null
    }
    drawerHoverActive.value = false
    drawerHoverMode.value = null
  }

  const beginDrawerHover = (mode: WorkspaceDrawerMode): void => {
    if (hoverCloseTimer) {
      clearTimeout(hoverCloseTimer)
      hoverCloseTimer = null
    }
    drawerHoverActive.value = true
    drawerHoverMode.value = mode
  }

  const keepDrawerHover = (): void => {
    if (hoverCloseTimer) {
      clearTimeout(hoverCloseTimer)
      hoverCloseTimer = null
    }
    drawerHoverActive.value = true
  }

  const scheduleDrawerHoverClose = (delayMs = 200): void => {
    if (hoverCloseTimer) clearTimeout(hoverCloseTimer)
    hoverCloseTimer = setTimeout(() => {
      hoverCloseTimer = null
      drawerHoverActive.value = false
      drawerHoverMode.value = null
    }, delayMs)
  }

  const enterWorkspace = (id: string, name: string): void => {
    subjectId.value = id
    subjectName.value = name
  }

  const leaveWorkspace = (): void => {
    clearDrawerHover()
    subjectId.value = null
    subjectName.value = ''
    activeView.value = 'overview'
    drawerOpen.value = false
    drawerMode.value = 'files'
    drawerPinned.value = false
    command.value = null
  }

  const syncState = (partial: {
    subjectName?: string
    activeView?: WorkspaceNavCenterView
    drawerOpen?: boolean
    drawerMode?: WorkspaceDrawerMode
    drawerPinned?: boolean
  }): void => {
    if (partial.subjectName !== undefined) subjectName.value = partial.subjectName
    if (partial.activeView !== undefined) activeView.value = partial.activeView
    if (partial.drawerOpen !== undefined) drawerOpen.value = partial.drawerOpen
    if (partial.drawerMode !== undefined) drawerMode.value = partial.drawerMode
    if (partial.drawerPinned !== undefined) drawerPinned.value = partial.drawerPinned
  }

  const requestDrawer = (mode: WorkspaceDrawerMode): void => {
    command.value = { type: 'drawer', mode, seq: ++commandSeq }
  }

  const requestSection = (section: WorkspaceSection): void => {
    command.value = { type: 'section', section, seq: ++commandSeq }
  }

  const togglePin = (): void => {
    drawerPinned.value = !drawerPinned.value
  }

  const setDrawerOpen = (open: boolean): void => {
    drawerOpen.value = open
  }

  watch(
    () => [authStore.isAuthenticated, authStore.loginGeneration] as const,
    () => {
      leaveWorkspace()
    },
    { flush: 'sync' },
  )

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') leaveWorkspace()
  })

  onScopeDispose(() => {
    clearDrawerHover()
    unsubscribeProjection()
  })

  return {
    subjectId,
    subjectName,
    activeView,
    drawerOpen,
    drawerMode,
    drawerPinned,
    drawerHoverActive,
    drawerHoverMode,
    command,
    enterWorkspace,
    leaveWorkspace,
    syncState,
    requestDrawer,
    requestSection,
    togglePin,
    setDrawerOpen,
    beginDrawerHover,
    keepDrawerHover,
    scheduleDrawerHoverClose,
    clearDrawerHover,
  }
})
