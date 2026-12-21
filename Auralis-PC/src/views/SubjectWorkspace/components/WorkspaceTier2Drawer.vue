<template>
  <div
    v-if="tier2Open && !drawerPinned && !drawerOpenedByHover"
    class="tier2-backdrop"
    @click="emit('closeUnpinned')"
  />

  <div
    v-if="tier2Open && !drawerPinned && drawerOpenedByHover"
    class="tier2-hover-bridge"
    @mouseenter="emit('hoverEnter')"
    @mouseleave="emit('hoverLeave')"
  />

  <aside
    class="tier2-drawer"
    :class="{ 'is-open': tier2Open, 'is-pinned': drawerPinned, 'is-resizing': isResizing }"
    :style="drawerPinned && tier2Open ? { width: tier2Width + '%' } : undefined"
    @mouseenter="emit('hoverEnter')"
    @mouseleave="emit('hoverLeave')"
  >
    <!-- Files Mode -->
    <div v-if="tier2Mode === 'files'" class="drawer-content">
      <div class="drawer-header">
        <h3 class="drawer-title">{{ t(messages.learningFiles) }}</h3>
        <div class="drawer-header-actions">
          <button
            type="button"
            class="drawer-pin-btn"
            :class="{ 'is-pinned': drawerPinned }"
            :title="drawerPinned ? t(messages.unpinDrawer) : t(messages.pinDrawer)"
            :aria-label="drawerPinned ? t(messages.unpinDrawer) : t(messages.pinDrawer)"
            @click="emit('togglePin')"
          >
            <IconPin :size="14" :stroke-width="2" />
          </button>
          <button class="drawer-action" @click="emit('openRegisterModal')" :title="t(messages.addFile)" :aria-label="t(messages.addFile)">
            <IconPlus :size="15" :stroke-width="2.4" />
          </button>
        </div>
      </div>

      <div class="drawer-list" v-if="activeSourceFiles.length > 0">
        <div
          v-for="file in activeSourceFiles"
          :key="file.id"
          class="drawer-item"
          :class="{ 'is-active': selectedFileId === file.id }"
          @click="emit('selectFile', file.id); emit('closeUnpinned')"
        >
          <div class="drawer-item-body">
            <span class="drawer-item-name">{{ file.name }}<DocumentProcessingDot :source-id="file.id" /></span>
            <span class="drawer-item-meta">{{ (file.fileSize / (1024 * 1024)).toFixed(1) }} MB</span>
          </div>
          <button
            v-if="file.ingestionStatus === 'READY'"
            class="drawer-item-note"
            type="button"
            :title="t(messages.materialNoteTooltip)"
            :aria-label="t(messages.openMaterialNote)"
            @click.stop="emit('openFileAiNote', file.id)"
          >
            <IconNotes :size="14" :stroke-width="1.9" />
          </button>
          <button
            class="drawer-item-delete"
            type="button"
            :disabled="deletingFileId === file.id"
            :aria-label="t(messages.deleteNamedFile, { name: file.name })"
            :title="t(messages.deleteFile)"
            @click.stop="emit('deleteFile', file)"
          >
            <IconX :size="14" :stroke-width="2" />
          </button>
        </div>
      </div>
      <div class="drawer-empty" v-else>
        <span>{{ t(messages.noFiles) }}</span>
      </div>
    </div>

    <!-- Notes Mode -->
    <div v-else-if="tier2Mode === 'notes'" class="drawer-content">
      <div class="drawer-header">
        <h3 class="drawer-title">{{ t(messages.notes) }}</h3>
        <div class="drawer-header-actions">
          <button
            type="button"
            class="drawer-pin-btn"
            :class="{ 'is-pinned': drawerPinned }"
            :title="drawerPinned ? t(messages.unpinDrawer) : t(messages.pinDrawer)"
            :aria-label="drawerPinned ? t(messages.unpinDrawer) : t(messages.pinDrawer)"
            @click="emit('togglePin')"
          >
            <IconPin :size="14" :stroke-width="2" />
          </button>
          <button
            type="button"
            class="drawer-action"
            :title="t(messages.createStandaloneNote)"
            :aria-label="t(messages.createStandaloneNote)"
            @click="emit('createStandaloneNote')"
          >
            <IconPlus :size="15" :stroke-width="2.4" />
          </button>
        </div>
      </div>

      <div class="notes-drawer-list">
        <section class="note-drawer-section">
          <div class="drawer-section-label">{{ t(messages.subjectOverview) }}</div>
          <div
            class="note-drawer-card"
            :class="{
              'is-active': centerView === 'note'
                && ((subjectAiNote && activeEditorNoteId === subjectAiNote.id)
                  || (!activeEditorNoteId && noteScopeContextKind === 'subject')),
            }"
            @click="emit('openSubjectAiNote')"
          >
            <div class="note-drawer-card-main">
              <div class="note-drawer-card-title">
                {{ subjectAiNote?.title || t(messages.subjectOverviewNoteTitle, { name: activeSubjectName || t(messages.thisSubject) }) }}
              </div>
              <div class="note-drawer-card-meta">
                <span v-if="subjectOverviewGenerating" class="note-drawer-badge is-generating">{{ t(messages.noteStatusGenerating) }}</span>
                <span v-else-if="subjectAiNote && subjectOverviewHasPending" class="note-drawer-badge is-pending">{{ t(messages.noteStatusPendingUpdate) }}</span>
                <span v-else-if="subjectAiNote && subjectOverviewStale" class="note-drawer-badge is-stale">{{ t(messages.noteStatusStale) }}</span>
                <span v-else-if="subjectAiNote" class="note-drawer-badge is-ready">{{ t(messages.noteStatusReady) }}</span>
                <span v-else-if="subjectOverviewError" class="note-drawer-badge is-error">{{ t(messages.noteStatusFailed) }}</span>
                <span v-else class="note-drawer-badge">{{ t(messages.noteStatusNotGenerated) }}</span>
              </div>
            </div>
          </div>
        </section>

        <section class="note-drawer-section">
          <div class="drawer-section-label">{{ t(messages.myNotesCount, { count: drawerUserNotes.length }) }}</div>
          <div v-if="drawerUserNotes.length === 0" class="note-drawer-empty">
            {{ t(messages.emptyNotesHint) }}
          </div>
          <div
            v-for="note in drawerUserNotes"
            :key="note.id"
            class="note-drawer-card"
            :class="{ 'is-active': centerView === 'note' && activeEditorNoteId === note.id }"
            @click="emit('openNote', note.id)"
          >
            <div class="note-drawer-card-main">
              <div class="note-drawer-card-title">{{ note.title }}</div>
              <div class="note-drawer-card-meta">
                <span v-if="note.noteKind === 'FILE_AI'" class="note-drawer-badge is-ready">{{ t(messages.materialNote) }}</span>
                <span class="note-drawer-time">{{ timeAgo(note.updatedAt || note.createdAt || '') }}</span>
              </div>
            </div>
            <button
              v-if="note.noteKind === 'STANDALONE'"
              type="button"
              class="note-drawer-delete"
              :title="t(messages.deleteNote)"
              :aria-label="t(messages.deleteNote)"
              @click.stop="emit('deleteNote', note.id)"
            >
              <IconTrash :size="13" :stroke-width="1.9" />
            </button>
          </div>
        </section>
      </div>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { IconNotes, IconPin, IconPlus, IconTrash, IconX } from '@tabler/icons-vue'
import DocumentProcessingDot from '@/components/documentProcessing/DocumentProcessingDot.vue'
import type { SourceFileModel } from '@/services/domainMappers'
import type { useNoteStore } from '@/store/useNoteStore'
import { messages } from '../workspaceMessages'
import { timeAgo } from '../workspaceTime'

type NoteItemModel = ReturnType<typeof useNoteStore>['notes'][number]

defineProps<{
  tier2Open: boolean
  drawerPinned: boolean
  drawerOpenedByHover: boolean
  tier2Mode: 'files' | 'notes'
  tier2Width: number
  isResizing: boolean
  centerView: 'blocks' | 'preview' | 'note' | 'overview' | 'review' | 'stats'
  activeSourceFiles: SourceFileModel[]
  selectedFileId: string | null
  deletingFileId: string | null
  activeSubjectName: string
  subjectAiNote: NoteItemModel | null
  subjectOverviewGenerating: boolean
  subjectOverviewHasPending: boolean
  subjectOverviewStale: boolean
  subjectOverviewError: string | null
  drawerUserNotes: NoteItemModel[]
  activeEditorNoteId: string | null
  noteScopeContextKind: 'subject' | 'file' | null
}>()

const emit = defineEmits<{
  closeUnpinned: []
  hoverEnter: []
  hoverLeave: []
  togglePin: []
  openRegisterModal: []
  selectFile: [fileId: string]
  openFileAiNote: [fileId: string]
  deleteFile: [file: SourceFileModel]
  createStandaloneNote: []
  openSubjectAiNote: []
  openNote: [noteId: string]
  deleteNote: [noteId: string]
}>()
</script>

<style scoped>
/* ===== Tier-2 Backdrop & Floating/Pinned Drawer ===== */
.tier2-backdrop {
  position: absolute;
  inset: 0;
  z-index: 24;
  background: rgba(24, 24, 22, 0.16);
  backdrop-filter: blur(2px);
}

.tier2-hover-bridge {
  position: absolute;
  top: 16px;
  left: 0;
  bottom: 20px;
  width: 24px;
  z-index: 29;
  background: transparent;
}

.tier2-drawer {
  height: 100%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-card);
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  overflow: hidden;
  transition: width 0.26s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease, transform 0.22s ease, border-width 0.22s ease;
  box-sizing: border-box;
}

.tier2-drawer.is-resizing {
  transition: none !important;
}

.tier2-drawer:not(.is-pinned) {
  position: absolute;
  top: 16px;
  left: 20px;
  bottom: 20px;
  height: auto;
  width: 320px;
  max-width: calc(100% - 40px);
  z-index: 30;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.09), 0 2px 8px rgba(0, 0, 0, 0.04);
}

.tier2-drawer:not(.is-pinned):not(.is-open) {
  transform: translateX(-16px);
  opacity: 0;
  pointer-events: none;
  border-width: 0;
}

.tier2-drawer.is-pinned:not(.is-open) {
  width: 0 !important;
  opacity: 0;
  border-width: 0;
  pointer-events: none;
}

html.dark .tier2-drawer {
  background: var(--surface-card);
  border-color: var(--card-border-subtle);
}

html.dark .tier2-drawer:not(.is-pinned) {
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.drawer-pin-btn {
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.08));
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.16s ease;
}

.drawer-pin-btn:hover {
  color: var(--text-primary);
  border-color: var(--border-default);
}

.drawer-pin-btn.is-pinned {
  background: var(--color-primary-light);
  border-color: rgba(139, 154, 110, 0.4);
  color: var(--color-primary-accent);
}

.notes-drawer-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scrollbar-width: none;
}

.notes-drawer-list::-webkit-scrollbar {
  display: none;
}

.note-drawer-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.drawer-section-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  padding: 4px 4px 2px;
  letter-spacing: 0.02em;
}

.note-drawer-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: var(--surface-subtle);
  cursor: pointer;
  transition: all 0.15s ease;
}

.note-drawer-card:hover {
  border-color: var(--card-border-subtle);
  background: #EFEDE8;
}

.note-drawer-card.is-active {
  border-color: rgba(107, 123, 92, 0.35);
  background: var(--color-primary-light);
}

html.dark .note-drawer-card {
  background: var(--surface-subtle);
}

html.dark .note-drawer-card:hover {
  background: rgba(255, 255, 255, 0.08);
}

html.dark .note-drawer-card.is-active {
  background: var(--color-primary-light);
}

.note-drawer-card-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.note-drawer-card-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.note-drawer-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.note-drawer-badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(120, 120, 114, 0.12);
  color: var(--text-muted);
}

.note-drawer-badge.is-ready {
  background: rgba(139, 154, 110, 0.18);
  color: var(--color-primary-accent);
}

.note-drawer-badge.is-pending,
.note-drawer-badge.is-stale {
  background: rgba(200, 155, 109, 0.18);
  color: #a66f34;
}

.note-drawer-badge.is-generating {
  background: rgba(139, 154, 110, 0.22);
  color: var(--color-primary-accent);
}

.note-drawer-badge.is-error {
  background: rgba(208, 92, 92, 0.14);
  color: #b44343;
}

.note-drawer-time {
  font-size: 11px;
  color: var(--text-muted);
}

.note-drawer-delete {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.note-drawer-delete:hover {
  background: rgba(208, 92, 92, 0.14);
  color: #c24b4b;
}

.note-drawer-empty {
  padding: 12px 10px;
  border-radius: 10px;
  border: 1px dashed var(--border-subtle);
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
}

.drawer-content { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

.drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: calc(20px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)) calc(14px - var(--card-padding-reduction));
  flex-shrink: 0;
}

.drawer-title {
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 750;
  color: var(--text-primary, #1C1C1A);
  margin: 0;
  letter-spacing: -0.01em;
}

html.dark .drawer-title {
  color: var(--text-primary, #e6dfd8);
}

.drawer-action {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 50%;
  background: var(--accent-gradient);
  color: #ffffff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.24s ease, opacity 0.2s ease;
}

.drawer-action:hover {
  transform: rotate(90deg) scale(1.08);
  box-shadow: 0 4px 14px rgba(139, 154, 110, 0.5);
  opacity: 0.95;
}

.drawer-action:active {
  transform: scale(0.92);
  box-shadow: 0 1px 3px rgba(139, 154, 110, 0.25);
}

html.dark .drawer-action {
  background: var(--accent-gradient);
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.4);
}

.drawer-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.drawer-list::-webkit-scrollbar {
  display: none;
}

.drawer-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 12px;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
  position: relative;
  user-select: none;
  background: transparent;
}

.drawer-item:hover {
  background: var(--surface-subtle);
}

html.dark .drawer-item:hover {
  background: rgba(255, 255, 255, 0.06);
}

.drawer-item.is-active {
  background: var(--color-primary-light);
  font-weight: 600;
  color: var(--accent-text-emphasis);
  box-shadow: none;
}

.drawer-item.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 3px;
  background: var(--color-primary-accent);
  border-radius: 1.5px;
}

.drawer-item-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.drawer-item-name { font-size: calc(13.5px + var(--ui-font-size-adjustment)); color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; }
.drawer-item-meta { font-size: calc(12px + var(--ui-font-size-adjustment)); color: var(--text-muted); font-feature-settings: "tnum"; }

.drawer-item-note,
.drawer-item-delete {
  display: flex;
  flex: none;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--text-muted);
  background: transparent;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--transition-fast), background var(--transition-fast), color var(--transition-fast);
}

.drawer-item:hover .drawer-item-note,
.drawer-item:hover .drawer-item-delete { opacity: 1; }
.drawer-item-note:focus-visible,
.drawer-item-delete:focus-visible { opacity: 1; outline: 2px solid var(--color-primary-accent); outline-offset: 2px; }
.drawer-item-note:hover { color: var(--color-primary-accent); background: rgba(139, 154, 110, 0.12); }
.drawer-item-delete:hover:not(:disabled) { color: var(--error, #b4534b); background: rgba(239, 68, 68, 0.1); }
.drawer-item-delete:disabled { cursor: wait; opacity: 0.5; }

.drawer-empty { padding: 32px 16px; text-align: center; color: var(--text-muted); font-size: 12px; display: flex; flex-direction: column; gap: 12px; align-items: center; }

@media (max-width: 1280px) {
  .tier2-drawer.is-open {
    max-width: 280px;
  }
}

@media (max-width: 1080px) {
  .tier2-drawer.is-open {
    max-width: 240px;
  }
}

@media (max-width: 960px) {
  .tier2-drawer.is-open {
    max-width: 200px;
  }
}
</style>
