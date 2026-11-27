import { ref } from 'vue'
import { defineStore } from 'pinia'

export type WorkspaceNavCenterView = 'preview' | 'note' | 'blocks' | 'review' | 'stats' | 'overview' | 'summary'
export type WorkspaceDrawerMode = 'files' | 'notes'
export type WorkspaceSection = 'blocks' | 'review' | 'stats'

export type WorkspaceNavCommand =
  | { type: 'drawer'; mode: WorkspaceDrawerMode; seq: number }
  | { type: 'section'; section: WorkspaceSection; seq: number }

/** Coordinates in-place workspace sidebar navigation and header context across layout and workspace views. */
export const useWorkspaceNavStore = defineStore('workspaceNav', () => {
  const subjectId = ref<string | null>(null)
  const subjectName = ref('')
  const activeView = ref<WorkspaceNavCenterView>('overview')
  const drawerOpen = ref(false)
  const drawerMode = ref<WorkspaceDrawerMode>('files')
  const drawerPinned = ref(false)
  const command = ref<WorkspaceNavCommand | null>(null)
  let commandSeq = 0

  const enterWorkspace = (id: string, name: string): void => {
    subjectId.value = id
    subjectName.value = name
  }

  const leaveWorkspace = (): void => {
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

  return {
    subjectId,
    subjectName,
    activeView,
    drawerOpen,
    drawerMode,
    drawerPinned,
    command,
    enterWorkspace,
    leaveWorkspace,
    syncState,
    requestDrawer,
    requestSection,
    togglePin,
    setDrawerOpen,
  }
})
