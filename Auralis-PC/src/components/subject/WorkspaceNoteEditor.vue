<template>
  <section class="workspace-note-editor">
    <div v-if="!note" class="note-empty-state">
      <div class="note-empty-card">
        <div class="note-empty-badge">学习笔记</div>
        <h3 class="note-empty-title">{{ contextTitle || '开始整理你的结构化笔记' }}</h3>
        <p class="note-empty-desc">
          {{
            aiError
              ? aiError
              : isAiGenerating
                ? '正在结合学习材料生成总览笔记，完成后会自动载入此处…'
                : '当前范围还没有对应笔记。你可以一键自动梳理生成笔记，或从空白画布直接撰写。'
          }}
        </p>
        <div class="note-empty-actions">
          <button
            v-if="canTriggerAiGenerate && !isAiGenerating"
            type="button"
            class="note-primary-btn"
            @click="emit('trigger-ai')"
          >
            <IconRefresh :size="15" :stroke-width="1.8" />
            <span>{{ aiError ? '重试生成笔记' : '一键生成笔记' }}</span>
          </button>
          <button
            v-else-if="isAiGenerating"
            type="button"
            class="note-secondary-btn"
            @click="emit('stop-ai')"
          >
            <IconRefresh :size="15" :stroke-width="1.8" class="is-spinning" />
            <span>停止生成</span>
          </button>
          <button
            type="button"
            class="note-secondary-btn"
            @click="emit('create-blank')"
          >
            <IconPlus :size="15" :stroke-width="1.8" />
            <span>新建空白笔记</span>
          </button>
        </div>
      </div>
    </div>

    <template v-else>
      <header class="note-toolbar">
        <div class="note-toolbar-left">
          <span class="note-kind-pill" :class="`kind-${note.noteKind.toLowerCase()}`">
            {{ kindLabel }}
          </span>
          <input
            v-model="draftTitle"
            type="text"
            class="note-title-input"
            maxlength="240"
            placeholder="输入笔记标题…"
            aria-label="笔记标题"
          />
        </div>

        <div class="note-toolbar-right">
          <span class="note-save-status" :class="{ 'is-dirty': isDirty, 'is-saving': isSaving }">
            {{ saveStatusLabel }}
          </span>

          <div class="note-mode-group" role="tablist" aria-label="笔记视图模式">
            <button
              type="button"
              role="tab"
              class="note-mode-btn"
              :class="{ 'is-active': viewMode === 'split' }"
              :aria-selected="viewMode === 'split'"
              @click="viewMode = 'split'"
            >
              分栏编辑
            </button>
            <button
              type="button"
              role="tab"
              class="note-mode-btn"
              :class="{ 'is-active': viewMode === 'preview' }"
              :aria-selected="viewMode === 'preview'"
              @click="viewMode = 'preview'"
            >
              预览
            </button>
          </div>

          <button
            v-if="canTriggerAiGenerate && !isAiGenerating"
            type="button"
            class="note-tool-btn"
            title="执行全部重新生成"
            @click="emit('trigger-ai')"
          >
            <IconRefresh :size="14" :stroke-width="1.8" />
            <span>{{ draftContent.trim() ? '重新生成' : '生成笔记' }}</span>
          </button>
          <button
            v-else-if="isAiGenerating"
            type="button"
            class="note-tool-btn is-generating"
            @click="emit('stop-ai')"
          >
            <IconRefresh :size="14" :stroke-width="1.8" class="is-spinning" />
            <span>停止生成</span>
          </button>

          <button
            type="button"
            class="note-tool-btn"
            title="立即保存 (Ctrl+S)"
            @click="flushSave()"
          >
            <IconCheck :size="14" :stroke-width="1.8" />
            <span>保存</span>
          </button>

          <button
            v-if="note.noteKind === 'STANDALONE'"
            type="button"
            class="note-icon-btn is-danger"
            title="删除笔记"
            aria-label="删除笔记"
            @click="emit('delete-note', note.id)"
          >
            <IconTrash :size="15" :stroke-width="1.8" />
          </button>
        </div>
      </header>

      <div v-if="pendingAiUpdate" class="note-ai-banner" role="status">
        <div class="note-ai-banner-text">
          <IconInfoCircle :size="15" :stroke-width="1.8" class="banner-icon" />
          <span>已生成新的笔记版本；为保护你的手动修改，系统未直接覆盖当前正文。</span>
        </div>
        <div class="note-ai-banner-actions">
          <button
            type="button"
            class="banner-btn banner-btn-primary"
            @click="emit('apply-ai-update', { noteId: note.id, mode: 'APPEND' })"
          >
            追加到末尾
          </button>
          <button
            type="button"
            class="banner-btn"
            @click="emit('apply-ai-update', { noteId: note.id, mode: 'REPLACE' })"
          >
            替换正文
          </button>
          <button
            type="button"
            class="banner-btn banner-btn-muted"
            @click="emit('dismiss-ai-update', note.id)"
          >
            忽略
          </button>
        </div>
      </div>

      <div v-if="hasNoteConflict" class="note-error-banner note-conflict-banner" role="alert">
        <span>该笔记存在多端同步冲突，请确认保留云端版本或用本机内容覆盖云端。</span>
        <div class="note-ai-banner-actions">
          <button
            type="button"
            class="banner-btn"
            @click="emit('resolve-conflict', { noteId: note.id, mode: 'ACCEPT_REMOTE' })"
          >
            使用云端版本
          </button>
          <button
            type="button"
            class="banner-btn banner-btn-primary"
            @click="emit('resolve-conflict', { noteId: note.id, mode: 'KEEP_LOCAL' })"
          >
            保留本机覆盖云端
          </button>
        </div>
      </div>

      <div
        v-for="conflict in overviewConflicts"
        :key="conflict.clientWriteId"
        class="note-ai-banner"
        role="alert"
      >
        <div class="note-ai-banner-text">
          <IconAlertCircle :size="15" :stroke-width="1.8" class="banner-icon" />
          <span>总览生成结果存在冲突更新，请选择保留当前版本或采用最新版本。</span>
        </div>
        <div class="note-ai-banner-actions">
          <button
            type="button"
            class="banner-btn"
            @click="emit('resolve-overview-conflict', { clientWriteId: conflict.clientWriteId, choice: 'KEEP_LOCAL' })"
          >
            保留
          </button>
          <button
            type="button"
            class="banner-btn banner-btn-primary"
            @click="emit('resolve-overview-conflict', { clientWriteId: conflict.clientWriteId, choice: 'USE_AI' })"
          >
            采用最新
          </button>
        </div>
      </div>

      <div v-if="aiError" class="note-error-banner" role="alert">
        <span>{{ aiError }}</span>
        <button
          v-if="canTriggerAiGenerate && !isAiGenerating"
          type="button"
          class="banner-btn"
          @click="emit('trigger-ai')"
        >
          重试
        </button>
      </div>

      <div class="note-workspace-body" :class="`mode-${viewMode}`">
        <div v-if="viewMode === 'split'" class="note-pane note-pane-editor">
          <textarea
            v-model="draftContent"
            class="note-markdown-textarea"
            placeholder="使用 Markdown 撰写学习笔记，支持公式 ($E=mc^2$ / $$...$$)、代码块与任务列表…&#10;&#10;支持 Ctrl+S 立即保存，停止输入后也会自动保存。"
            aria-label="Markdown 笔记正文"
            @keydown.ctrl.s.prevent="flushSave()"
            @keydown.meta.s.prevent="flushSave()"
          />
        </div>

        <div class="note-pane note-pane-preview">
          <article
            v-if="draftContent.trim()"
            class="note-markdown-preview markdown-body"
            v-html="renderedHtml"
          />
          <div v-else class="note-preview-placeholder">
            左侧输入 Markdown 内容后，将在这里实时渲染公式与排版效果。
          </div>
        </div>
      </div>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { IconAlertCircle, IconCheck, IconInfoCircle, IconPlus, IconRefresh, IconTrash } from '@tabler/icons-vue'
import type { NoteModel } from '@/services/domainMappers'
import type { PendingAiNoteUpdate } from '@/store/useNoteStore'
import { renderMarkdown } from '@/utils/markdown'

const AUTO_SAVE_DELAY_MS = 800

const props = withDefaults(defineProps<{
  note: NoteModel | null
  pendingAiUpdate?: PendingAiNoteUpdate | null
  overviewConflicts?: ReadonlyArray<{ clientWriteId: string }>
  hasConflict?: boolean
  isAiGenerating?: boolean
  aiError?: string | null
  canTriggerAiGenerate?: boolean
  contextTitle?: string
  isSaving?: boolean
  externalSyncVersion?: number
}>(), {
  pendingAiUpdate: null,
  overviewConflicts: () => [],
  hasConflict: false,
  isAiGenerating: false,
  aiError: null,
  canTriggerAiGenerate: false,
  contextTitle: '',
  isSaving: false,
  externalSyncVersion: 0,
})

const emit = defineEmits<{
  save: [payload: { noteId: string; title: string; contentMarkdown: string }]
  'create-blank': []
  'trigger-ai': []
  'stop-ai': []
  'delete-note': [noteId: string]
  'apply-ai-update': [payload: { noteId: string; mode: 'APPEND' | 'REPLACE' }]
  'dismiss-ai-update': [noteId: string]
  'resolve-overview-conflict': [payload: { clientWriteId: string; choice: 'KEEP_LOCAL' | 'USE_AI' }]
  'resolve-conflict': [payload: { noteId: string; mode: 'ACCEPT_REMOTE' | 'KEEP_LOCAL' }]
}>()

const viewMode = ref<'split' | 'preview'>('split')
const loadedNoteId = ref<string | null>(props.note?.id ?? null)
const draftTitle = ref(props.note?.title ?? '')
const draftContent = ref(props.note?.contentMarkdown ?? '')
const baselineTitle = ref(props.note?.title ?? '')
const baselineContent = ref(props.note?.contentMarkdown ?? '')
const pendingEmittedSaves = ref<Array<{ noteId: string; title: string; contentMarkdown: string }>>([])

let saveTimer: ReturnType<typeof setTimeout> | null = null

const clearSaveTimer = () => {
  if (saveTimer !== null) {
    clearTimeout(saveTimer)
    saveTimer = null
  }
}

const getNormalizedDraftTitle = () =>
  draftTitle.value.trim() || baselineTitle.value.trim() || '未命名笔记'

const hasUnconfirmedEmittedSaveDrift = computed(() => {
  const targetId = loadedNoteId.value
  if (!targetId || pendingEmittedSaves.value.length === 0) return false
  const latest = pendingEmittedSaves.value[pendingEmittedSaves.value.length - 1]
  if (!latest || latest.noteId !== targetId) return false
  return latest.title !== getNormalizedDraftTitle() || latest.contentMarkdown !== draftContent.value
})

const isDirty = computed(() =>
  Boolean(loadedNoteId.value)
  && (draftTitle.value.trim() !== baselineTitle.value.trim()
    || draftContent.value !== baselineContent.value
    || hasUnconfirmedEmittedSaveDrift.value),
)

const kindLabel = computed(() => {
  if (!props.note) return ''
  if (props.note.noteKind === 'SUBJECT_AI') return '学科总览'
  if (props.note.noteKind === 'FILE_AI') return '材料笔记'
  return '独立笔记'
})

const hasNoteConflict = computed(() =>
  Boolean(props.hasConflict || (props.note && 'sync_status' in props.note && props.note.sync_status === 'conflict')),
)

const saveStatusLabel = computed(() => {
  if (props.isSaving) return '保存中…'
  if (hasNoteConflict.value) return '存在同步冲突'
  if (isDirty.value) return '未保存'
  return '已保存'
})

const renderedHtml = computed(() => renderMarkdown(draftContent.value))

const emitSaveForLoaded = () => {
  const targetId = loadedNoteId.value
  if (!targetId || !isDirty.value) return
  const normalizedTitle = getNormalizedDraftTitle()
  if (!draftTitle.value.trim()) {
    draftTitle.value = normalizedTitle
  }
  const payload = {
    noteId: targetId,
    title: normalizedTitle,
    contentMarkdown: draftContent.value,
  }
  pendingEmittedSaves.value = [...pendingEmittedSaves.value, payload]
  emit('save', payload)
}

const flushSave = () => {
  clearSaveTimer()
  emitSaveForLoaded()
}

const consumePendingDraft = () => {
  clearSaveTimer()
  const targetId = loadedNoteId.value
  if (!targetId || !isDirty.value) return null
  const normalizedTitle = getNormalizedDraftTitle()
  if (!draftTitle.value.trim()) {
    draftTitle.value = normalizedTitle
  }
  return {
    noteId: targetId,
    title: normalizedTitle,
    contentMarkdown: draftContent.value,
  }
}

const discardPendingSave = () => {
  clearSaveTimer()
  pendingEmittedSaves.value = []
  if (!props.note || props.note.id !== loadedNoteId.value) return
  draftTitle.value = props.note.title
  draftContent.value = props.note.contentMarkdown
  baselineTitle.value = props.note.title
  baselineContent.value = props.note.contentMarkdown
}

defineExpose({
  flushSave,
  consumePendingDraft,
  discardPendingSave,
})

const scheduleAutoSave = () => {
  clearSaveTimer()
  if (!isDirty.value) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    emitSaveForLoaded()
  }, AUTO_SAVE_DELAY_MS)
}

watch([draftTitle, draftContent], () => {
  scheduleAutoSave()
})

watch(
  () => props.isSaving,
  (saving, wasSaving) => {
    if (
      wasSaving
      && !saving
      && pendingEmittedSaves.value.length > 0
      && draftTitle.value.trim() === baselineTitle.value.trim()
      && draftContent.value === baselineContent.value
    ) {
      pendingEmittedSaves.value = []
    }
  },
)

watch(
  () => props.note,
  (nextNote) => {
    const nextId = nextNote?.id ?? null
    if (nextId !== loadedNoteId.value) {
      clearSaveTimer()
      emitSaveForLoaded()
      pendingEmittedSaves.value = []
      loadedNoteId.value = nextId
      const title = nextNote?.title ?? ''
      const content = nextNote?.contentMarkdown ?? ''
      draftTitle.value = title
      draftContent.value = content
      baselineTitle.value = title
      baselineContent.value = content
      return
    }
    if (!nextNote) return
    const nextTitleTrimmed = nextNote.title.trim()
    const matchIdx = pendingEmittedSaves.value.findIndex(
      (item) =>
        item.noteId === nextId
        && item.title === nextTitleTrimmed
        && item.contentMarkdown === nextNote.contentMarkdown,
    )
    if (matchIdx >= 0) {
      pendingEmittedSaves.value = pendingEmittedSaves.value.slice(matchIdx + 1)
      baselineTitle.value = nextNote.title
      baselineContent.value = nextNote.contentMarkdown
      if (isDirty.value) {
        scheduleAutoSave()
      }
      return
    }
    if (!isDirty.value) {
      draftTitle.value = nextNote.title
      draftContent.value = nextNote.contentMarkdown
      baselineTitle.value = nextNote.title
      baselineContent.value = nextNote.contentMarkdown
      return
    }
    if (nextTitleTrimmed === draftTitle.value.trim()) {
      baselineTitle.value = nextNote.title
    }
    if (nextNote.contentMarkdown === draftContent.value) {
      baselineContent.value = nextNote.contentMarkdown
    }
  },
  { deep: true },
)

watch(
  () => props.externalSyncVersion,
  () => {
    clearSaveTimer()
    pendingEmittedSaves.value = []
    if (!props.note || props.note.id !== loadedNoteId.value) return
    draftTitle.value = props.note.title
    draftContent.value = props.note.contentMarkdown
    baselineTitle.value = props.note.title
    baselineContent.value = props.note.contentMarkdown
  },
)

const handleGlobalKeydown = (event: KeyboardEvent) => {
  if (event.defaultPrevented) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    if (!loadedNoteId.value) return
    event.preventDefault()
    flushSave()
  }
}

onMounted(() => {
  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleGlobalKeydown)
  }
})

onBeforeUnmount(() => {
  clearSaveTimer()
  emitSaveForLoaded()
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', handleGlobalKeydown)
  }
})
</script>

<style scoped>
.workspace-note-editor {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: var(--surface-card, #FFFFFF);
  color: var(--ink-primary, #2C2E2B);
}

:global(html.dark) .workspace-note-editor {
  background: var(--surface-card, #22211F);
  color: var(--ink-primary, #ECEAE4);
}

.note-empty-state {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 28px;
}

.note-empty-card {
  max-width: 460px;
  width: 100%;
  padding: 28px 30px;
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  background: var(--canvas-bg, #F7F6F3);
  box-shadow: var(--card-shadow-minimal);
  display: flex;
  flex-direction: column;
  gap: 12px;
}

:global(html.dark) .note-empty-card {
  background: #282724;
  border-color: rgba(255, 255, 255, 0.07);
}

.note-empty-badge {
  align-self: flex-start;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--color-primary-light, rgba(139, 154, 110, 0.14));
  color: var(--color-primary-accent, #6B7B5C);
  font-size: 11px;
  font-weight: 700;
}

.note-empty-title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.note-empty-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.65;
  color: var(--text-muted, #7A7A75);
}

.note-empty-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 6px;
}

.note-primary-btn,
.note-secondary-btn,
.note-ghost-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border-radius: 9px;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
}

.note-primary-btn {
  border: 1px solid transparent;
  background: var(--color-primary-accent, #6B7B5C);
  color: #ffffff;
}

.note-primary-btn:hover {
  opacity: 0.92;
}

.note-secondary-btn {
  border: 1px solid var(--border-default, rgba(0, 0, 0, 0.12));
  background: transparent;
  color: var(--text-primary);
}

.note-secondary-btn:hover {
  background: rgba(139, 154, 110, 0.08);
}

.note-ghost-btn {
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
}

.note-ghost-btn:hover {
  color: var(--text-primary);
}

.note-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 48px;
  padding: 8px 24px;
  border-bottom: 1px solid var(--hairline-divider, #F2F1EC);
  background: var(--surface-card, #FFFFFF);
  box-shadow: none;
  flex-shrink: 0;
  flex-wrap: wrap;
}

:global(html.dark) .note-toolbar {
  background: var(--surface-card, #22211F);
  border-bottom-color: var(--hairline-divider, rgba(255, 255, 255, 0.06));
}

.note-toolbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  flex: 1 1 240px;
  min-width: 0;
}

.note-kind-pill {
  flex-shrink: 0;
  padding: 3px 9px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 650;
  background: var(--color-primary-light, rgba(139, 154, 110, 0.14));
  color: var(--color-primary-accent, #6B7B5C);
}

.note-kind-pill.kind-standalone {
  background: rgba(140, 140, 134, 0.14);
  color: var(--text-muted);
}

.note-title-input {
  flex: 1;
  min-width: 120px;
  border: 1px solid transparent;
  border-radius: 7px;
  padding: 5px 8px;
  background: transparent;
  color: var(--text-primary);
  font-size: 15px;
  font-weight: 700;
  font-family: inherit;
  outline: none;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.note-title-input:focus {
  border-color: var(--border-accent, rgba(107, 123, 92, 0.5));
  background: var(--surface-subtle, #F4F3EF);
}

:global(html.dark) .note-title-input:focus {
  background: rgba(255, 255, 255, 0.05);
}

.note-toolbar-right {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}

.note-save-status {
  font-size: 11.5px;
  color: var(--text-muted);
  padding-right: 4px;
}

.note-save-status.is-dirty {
  color: #b4783c;
  font-weight: 600;
}

.note-save-status.is-saving {
  color: var(--color-primary-accent);
}

.note-mode-group {
  display: inline-flex;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--card-border-subtle, #ECEAE4);
  background: var(--surface-subtle, #F4F3EF);
}

:global(html.dark) .note-mode-group {
  background: rgba(255, 255, 255, 0.04);
  border-color: rgba(255, 255, 255, 0.09);
}

.note-mode-btn {
  border: none;
  background: transparent;
  color: var(--text-muted);
  padding: 4px 10px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.note-mode-btn.is-active {
  background: var(--color-primary-accent, #6B7B5C);
  color: #ffffff;
}

.note-tool-btn,
.note-icon-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--border-default, rgba(0, 0, 0, 0.1));
  background: transparent;
  color: var(--text-secondary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.note-icon-btn {
  width: 28px;
  padding: 0;
  justify-content: center;
}

.note-tool-btn:hover,
.note-icon-btn:hover {
  background: rgba(139, 154, 110, 0.1);
  border-color: rgba(139, 154, 110, 0.35);
}

.note-icon-btn.is-danger:hover {
  background: rgba(208, 92, 92, 0.12);
  border-color: rgba(208, 92, 92, 0.35);
  color: #c24b4b;
}

.note-ai-banner,
.note-error-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 20px;
  font-size: 12px;
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
  flex-wrap: wrap;
}

.note-ai-banner {
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
}

.note-error-banner {
  background: rgba(208, 92, 92, 0.1);
  color: #b44343;
}

.note-ai-banner-text {
  display: flex;
  align-items: center;
  gap: 7px;
}

.banner-icon {
  color: var(--color-primary-accent);
  flex-shrink: 0;
}

.note-ai-banner-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.banner-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--surface-card, #FFFFFF);
  color: var(--text-primary);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
}

.banner-btn-primary {
  border-color: transparent;
  background: var(--color-primary-accent, #6B7B5C);
  color: #ffffff;
}

.banner-btn-muted {
  background: transparent;
  color: var(--text-muted);
}

.note-workspace-body {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: 1fr;
}

.note-workspace-body.mode-split {
  grid-template-columns: 1fr 1fr;
}

.note-pane {
  min-width: 0;
  min-height: 0;
  height: 100%;
  overflow-y: auto;
}

.note-pane-editor {
  display: flex;
  flex-direction: column;
  background: var(--surface-card, #FFFFFF);
  border-right: 1px solid var(--hairline-divider, #F2F1EC);
}

:global(html.dark) .note-pane-editor {
  background: var(--surface-card, #22211F);
  border-right-color: var(--hairline-divider, rgba(255, 255, 255, 0.06));
}

.note-markdown-textarea {
  flex: 1;
  width: 100%;
  height: 100%;
  border: none;
  outline: none;
  resize: none;
  padding: 24px 28px;
  background: transparent;
  color: var(--text-primary);
  font-family: var(--font-family-mono, monospace);
  font-size: 13.5px;
  line-height: 1.75;
  box-sizing: border-box;
}

.note-pane-preview {
  padding: 24px 32px;
  background: var(--canvas-bg, #F7F6F3);
}

:global(html.dark) .note-pane-preview {
  background: #1C1B19;
}

.note-markdown-preview {
  max-width: 780px;
  margin: 0 auto;
  font-size: 14px;
  line-height: 1.8;
  color: var(--text-secondary);
}

.note-markdown-preview :deep(h1),
.note-markdown-preview :deep(h2),
.note-markdown-preview :deep(h3) {
  color: var(--text-primary);
  margin: 1.2em 0 0.5em;
  line-height: 1.35;
}

.note-markdown-preview :deep(h1:first-child),
.note-markdown-preview :deep(h2:first-child) {
  margin-top: 0;
}

.note-markdown-preview :deep(p),
.note-markdown-preview :deep(ul),
.note-markdown-preview :deep(ol) {
  margin: 0.6em 0;
}

.note-markdown-preview :deep(pre) {
  padding: 12px 14px;
  border-radius: 10px;
  overflow-x: auto;
  background: rgba(0, 0, 0, 0.05);
}

:global(html.dark) .note-markdown-preview :deep(pre) {
  background: rgba(255, 255, 255, 0.06);
}

.note-markdown-preview :deep(code) {
  font-family: var(--font-family-mono, monospace);
  font-size: 0.9em;
}

.note-preview-placeholder {
  color: var(--text-muted);
  font-size: 13px;
}

.is-spinning {
  animation: note-spin 1s linear infinite;
}

@keyframes note-spin {
  to { transform: rotate(360deg); }
}

@media (max-width: 960px) {
  .note-workspace-body.mode-split {
    grid-template-columns: 1fr;
    grid-template-rows: 1fr 1fr;
  }
  .note-pane-editor {
    border-right: none;
    border-bottom: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.07));
  }
}
</style>
