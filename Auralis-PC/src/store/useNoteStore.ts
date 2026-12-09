import { onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import type { NoteCreateRequest, NoteKind, NoteUpdateRequest, NoteView } from '@/api/useNoteApi'
import {
  composeInitialNoteMarkdown,
  isCanonicalNoteKind,
  mapNoteView,
  type NoteModel,
} from '@/services/domainMappers'
import { getLocalRepository } from '@/services/localDb'
import { publishProjectionChange, subscribeProjectionChange } from '@/services/localProjectionEvents'
import { asNoteConflictSnapshot, type LocalRepository } from '@/services/localRepository'
import { createStableMutation } from '@/services/offlineWritePolicy'
import { useAuthStore } from '@/store/useAuthStore'
import { useSyncStore } from '@/store/useSyncStore'
import { SyncScopeChangedError } from '@/api/request'
import { uuidv7 } from '@/utils/uuid'

export interface NoteItem extends NoteModel {
  sync_status: 'synced' | 'pending_create' | 'pending_update' | 'pending_delete' | 'conflict'
}

export interface PendingAiNoteUpdate {
  noteId: string
  title: string
  contentMarkdown: string
  sourceIngestionRevision: string | null
  generatedAt: string | null
}

export interface NoteConflictState {
  noteId: string
  clientMutationId: string
  local: NoteView
  remote: NoteView & { id: string; version: number; deletedAt?: string | null }
}

export interface CreateNoteInput {
  id?: string
  subjectId: string
  sourceId?: string | null
  noteKind: NoteKind
  title: string
  contentMarkdown?: string
  sourceIngestionRevision?: string | null
}

export interface OverviewNoteBridgeInput {
  subjectId: string
  scope: 'FILE' | 'SUBJECT'
  sourceId?: string | null
  title: string
  outlineMarkdown?: string | null
  summaryMarkdown?: string | null
  sourceIngestionRevision?: string | null
  generatedAt?: string | null
}

interface AiBaselineEntry {
  baselineMarkdown: string
  generatedAt: string | null
  sourceIngestionRevision: string | null
  dismissedHash?: string | null
}

const NOTE_KIND_ORDER: Record<NoteKind, number> = {
  SUBJECT_AI: 0,
  FILE_AI: 1,
  STANDALONE: 2,
}

const memoryBaselines = new Map<string, Record<string, AiBaselineEntry>>()

function baselineStorageKey(userId: string, serverDeviceId: string): string {
  return `auralis:note-ai-baselines:${userId}:${serverDeviceId}`
}

function readBaselines(userId: string, serverDeviceId: string): Record<string, AiBaselineEntry> {
  const key = baselineStorageKey(userId, serverDeviceId)
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(key)
      if (raw) {
        const parsed = JSON.parse(raw) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as Record<string, AiBaselineEntry>
        }
      }
    } catch {
      // Fallback to in-memory map if storage is restricted.
    }
  }
  return { ...(memoryBaselines.get(key) ?? {}) }
}

function writeBaselines(userId: string, serverDeviceId: string, next: Record<string, AiBaselineEntry>): void {
  const key = baselineStorageKey(userId, serverDeviceId)
  memoryBaselines.set(key, next)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, JSON.stringify(next))
    } catch {
      // Non-fatal in quota-limited or SSR environments.
    }
  }
}

function clearBaselines(userId: string, serverDeviceId: string): void {
  const key = baselineStorageKey(userId, serverDeviceId)
  memoryBaselines.delete(key)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(key)
    } catch {
      // Non-fatal in quota-limited or SSR environments.
    }
  }
}

export const clearNoteAiBaselines = clearBaselines

function hashMarkdown(value: string): string {
  let hash = 0x811c9dc5
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return `${value.length}:${(hash >>> 0).toString(16)}`
}

function noteDto(model: NoteModel): NoteView {
  return {
    id: model.id,
    subjectId: model.subjectId,
    sourceId: model.sourceId,
    noteKind: model.noteKind,
    title: model.title,
    contentMarkdown: model.contentMarkdown,
    sourceIngestionRevision: model.sourceIngestionRevision,
    version: model.version,
    createdAt: model.createdAt,
    updatedAt: model.updatedAt,
    deletedAt: model.deletedAt || undefined,
  }
}

function createPayload(model: NoteModel): NoteCreateRequest {
  return {
    baseVersion: 0,
    subjectId: model.subjectId,
    sourceId: model.sourceId,
    noteKind: model.noteKind,
    title: model.title,
    contentMarkdown: model.contentMarkdown,
    sourceIngestionRevision: model.sourceIngestionRevision,
  }
}

function updatePayload(model: NoteModel): NoteUpdateRequest {
  return {
    ...createPayload(model),
    baseVersion: model.version,
  }
}

function dtoFromLocal(value: unknown): NoteModel | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as NoteView
  if (typeof candidate.id !== 'string' || typeof candidate.subjectId !== 'string') return null
  if (!isCanonicalNoteKind(candidate.noteKind)) return null
  return mapNoteView(candidate)
}

function toNoteItem(model: NoteModel, syncStatus: NoteItem['sync_status'] = 'synced'): NoteItem {
  return {
    ...model,
    sync_status: syncStatus,
  }
}

function mapRepoSyncStatus(status: string, mutationType?: 'CREATE' | 'UPDATE' | 'DELETE'): NoteItem['sync_status'] {
  if (status === 'conflict') return 'conflict'
  if (status === 'pending' || status === 'error') {
    if (mutationType === 'CREATE') return 'pending_create'
    if (mutationType === 'DELETE') return 'pending_delete'
    return 'pending_update'
  }
  return 'synced'
}

function sortNotes(items: NoteItem[]): NoteItem[] {
  return [...items].sort((a, b) => {
    const kindDiff = NOTE_KIND_ORDER[a.noteKind] - NOTE_KIND_ORDER[b.noteKind]
    if (kindDiff !== 0) return kindDiff
    const aTime = a.updatedAt ? Date.parse(a.updatedAt) : 0
    const bTime = b.updatedAt ? Date.parse(b.updatedAt) : 0
    const timeDiff = (Number.isFinite(bTime) ? bTime : 0) - (Number.isFinite(aTime) ? aTime : 0)
    if (timeDiff !== 0) return timeDiff
    return a.title.localeCompare(b.title)
  })
}

function clientMutation(
  resourceId: string,
  mutationType: 'CREATE' | 'UPDATE' | 'DELETE',
  baseVersion: number,
  payload: Record<string, unknown>,
) {
  return createStableMutation({
    clientMutationId: uuidv7(),
    resourceType: 'NOTE' as const,
    resourceId,
    mutationType,
    baseVersion,
    payload,
  })
}

/** Local-first Note store synchronized via `NOTE` Sync mutations and bridged from Overview AI results. */
export const useNoteStore = defineStore('note', () => {
  const notes = ref<NoteItem[]>([])
  const pendingAiUpdates = ref<Record<string, PendingAiNoteUpdate>>({})
  const noteConflicts = ref<Record<string, NoteConflictState>>({})
  const isLoading = ref(false)
  const isSaving = ref(false)
  const activeSaveTokens = new Set<symbol>()
  const lastError = ref<string | null>(null)
  const writeQueues = new Map<string, Promise<void>>()

  function startSave(): symbol {
    const token = Symbol('note-save')
    activeSaveTokens.add(token)
    isSaving.value = true
    return token
  }

  function finishSave(token: symbol): void {
    activeSaveTokens.delete(token)
    isSaving.value = activeSaveTokens.size > 0
  }

  function withSerializedKey<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const previous = writeQueues.get(key) ?? Promise.resolve()
    const current = previous.then(operation, operation)
    const settled = current.then(() => undefined, () => undefined)
    writeQueues.set(key, settled)
    void settled.then(() => {
      if (writeQueues.get(key) === settled) writeQueues.delete(key)
    })
    return current
  }

  let noteLoadSeq = 0
  let loadRequestSeq = 0

  async function resolveScope(): Promise<{ repo: LocalRepository; userId: string; serverDeviceId: string }> {
    const authStore = useAuthStore()
    if (!authStore.user?.id || !authStore.serverDeviceId) {
      throw new Error('Notes require an authenticated user and device')
    }
    const repo = await getLocalRepository(authStore.user.id, authStore.serverDeviceId)
    return { repo, userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
  }

  function upsertInMemory(item: NoteItem): void {
    const idx = notes.value.findIndex((existing) => existing.id === item.id)
    const next = [...notes.value]
    if (idx >= 0) next[idx] = item
    else next.push(item)
    notes.value = sortNotes(next)
  }

  function aiSlotKey(subjectId: string, noteKind: NoteKind, sourceId?: string | null): string | null {
    if (noteKind === 'SUBJECT_AI') return `ai:${subjectId}:SUBJECT`
    if (noteKind === 'FILE_AI' && sourceId) return `ai:${subjectId}:FILE:${sourceId}`
    return null
  }

  async function findAiNoteInRepo(
    repo: LocalRepository,
    subjectId: string,
    noteKind: Extract<NoteKind, 'SUBJECT_AI' | 'FILE_AI'>,
    sourceId?: string | null,
    generation?: symbol,
  ): Promise<NoteItem | null> {
    const authStore = useAuthStore()
    const [rows, unresolved] = await Promise.all([
      repo.list<NoteView>('NOTE', { includeDeleted: false }),
      repo.listUnresolved('NOTE'),
    ])
    if (generation !== undefined && authStore.loginGeneration !== generation) {
      throw new SyncScopeChangedError()
    }
    const pendingTypes = new Map(unresolved.map((m) => [m.resourceId, m.mutationType as 'CREATE' | 'UPDATE' | 'DELETE']))
    for (const row of rows) {
      const model = dtoFromLocal(row.value)
      if (!model || model.deletedAt || model.subjectId !== subjectId || model.noteKind !== noteKind) continue
      if (noteKind === 'FILE_AI' && model.sourceId !== sourceId) continue
      const item = toNoteItem(model, mapRepoSyncStatus(row.syncStatus, pendingTypes.get(model.id)))
      upsertInMemory(item)
      return item
    }
    return null
  }

  async function commitNewNote(repo: LocalRepository, input: CreateNoteInput, generation: symbol): Promise<NoteItem> {
    const authStore = useAuthStore()
    if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
    const id = input.id || uuidv7()
    const nowIso = new Date().toISOString()
    const normalizedSourceId = input.noteKind === 'FILE_AI'
      ? (input.sourceId || undefined)
      : input.noteKind === 'STANDALONE'
        ? (input.sourceId || undefined)
        : undefined
    const model: NoteModel = {
      id,
      subjectId: input.subjectId,
      sourceId: normalizedSourceId,
      noteKind: input.noteKind,
      title: input.title.trim() || '未命名笔记',
      contentMarkdown: input.contentMarkdown ?? '',
      sourceIngestionRevision: input.sourceIngestionRevision || undefined,
      version: 0,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    }
    const saveToken = startSave()
    try {
      await repo.commitMutation({
        resourceType: 'NOTE',
        resourceId: model.id,
        value: noteDto(model),
        version: 0,
        deletedAt: null,
        mutation: clientMutation(model.id, 'CREATE', 0, createPayload(model) as unknown as Record<string, unknown>),
      })
      if (authStore.loginGeneration !== generation) return toNoteItem(model, 'synced')
      const created = toNoteItem(model, 'pending_create')
      noteLoadSeq += 1
      upsertInMemory(created)
      publishProjectionChange({ resourceTypes: new Set(['NOTE']), origin: 'note', subjectId: model.subjectId })
      useSyncStore().requestBackgroundSync('write')
      return created
    } catch (error) {
      if (!(error instanceof SyncScopeChangedError) && authStore.loginGeneration === generation) {
        lastError.value = error instanceof Error ? error.message : '创建笔记失败'
      }
      throw error
    } finally {
      finishSave(saveToken)
    }
  }

  async function writeNoteUpdate(
    repo: LocalRepository,
    noteId: string,
    patch: { title?: string; contentMarkdown?: string; sourceIngestionRevision?: string | null; subjectId?: string },
    generation: symbol,
  ): Promise<NoteItem | null> {
    const authStore = useAuthStore()
    if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
    const existingRow = await repo.read<NoteView>('NOTE', noteId)
    if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
    if (!existingRow || existingRow.deletedAt !== null) return null
    const currentModel = dtoFromLocal(existingRow.value)
    if (!currentModel) return null

    const nextSubjectId = patch.subjectId !== undefined ? patch.subjectId.trim() : currentModel.subjectId
    let nextSourceId = currentModel.sourceId
    if (nextSubjectId !== currentModel.subjectId) {
      if (currentModel.noteKind !== 'STANDALONE') {
        throw new Error('NOTE_SUBJECT_MOVE_UNSUPPORTED')
      }
      if (!nextSubjectId) {
        throw new Error('NOTE_SUBJECT_INVALID')
      }
      const targetSubject = await repo.read('SUBJECT', nextSubjectId)
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      if (!targetSubject || targetSubject.deletedAt) {
        throw new Error('RESOURCE_DELETED')
      }
      nextSourceId = undefined
    }

    const nextTitle = patch.title !== undefined
      ? (patch.title.trim() || currentModel.title || '未命名笔记')
      : currentModel.title
    const nextContent = patch.contentMarkdown !== undefined
      ? patch.contentMarkdown
      : currentModel.contentMarkdown
    const nextRevision = patch.sourceIngestionRevision !== undefined
      ? (patch.sourceIngestionRevision || undefined)
      : currentModel.sourceIngestionRevision

    if (
      nextTitle === currentModel.title
      && nextContent === currentModel.contentMarkdown
      && nextRevision === currentModel.sourceIngestionRevision
      && nextSubjectId === currentModel.subjectId
      && nextSourceId === currentModel.sourceId
    ) {
      return getNoteById(noteId)
    }

    const model: NoteModel = {
      ...currentModel,
      subjectId: nextSubjectId,
      sourceId: nextSourceId,
      title: nextTitle,
      contentMarkdown: nextContent,
      sourceIngestionRevision: nextRevision,
      version: existingRow.version,
      updatedAt: new Date().toISOString(),
      deletedAt: null,
    }

    const saveToken = startSave()
    try {
      await repo.commitMutation({
        resourceType: 'NOTE',
        resourceId: model.id,
        value: noteDto(model),
        version: model.version,
        deletedAt: null,
        expectedLocalVersion: existingRow.version,
        requireActiveResource: true,
        mutation: clientMutation(model.id, 'UPDATE', model.version, updatePayload(model) as unknown as Record<string, unknown>),
      })
      if (authStore.loginGeneration !== generation) return null
      const updated = toNoteItem(model, 'pending_update')
      noteLoadSeq += 1
      upsertInMemory(updated)
      publishProjectionChange({
        resourceTypes: new Set(['NOTE']),
        origin: 'note',
        ...(currentModel.subjectId !== model.subjectId ? {} : { subjectId: model.subjectId }),
      })
      useSyncStore().requestBackgroundSync('write')
      return updated
    } catch (error) {
      if (!(error instanceof SyncScopeChangedError) && authStore.loginGeneration === generation) {
        lastError.value = error instanceof Error ? error.message : '保存笔记失败'
      }
      throw error
    } finally {
      finishSave(saveToken)
    }
  }

  watch(() => useAuthStore().loginGeneration, () => {
    noteLoadSeq += 1
    loadRequestSeq += 1
    notes.value = []
    pendingAiUpdates.value = {}
    noteConflicts.value = {}
    lastError.value = null
    isLoading.value = false
    activeSaveTokens.clear()
    isSaving.value = false
  }, { flush: 'sync' })

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      noteLoadSeq += 1
      loadRequestSeq += 1
      notes.value = []
      pendingAiUpdates.value = {}
      noteConflicts.value = {}
      lastError.value = null
      isLoading.value = false
      activeSaveTokens.clear()
      isSaving.value = false
      const authStore = useAuthStore()
      if (authStore.user?.id && authStore.serverDeviceId) {
        clearBaselines(authStore.user.id, authStore.serverDeviceId)
      }
      return
    }
    if (change.origin === 'note') return
    if (change.resourceTypes.has('NOTE') || change.resourceTypes.has('SUBJECT')) {
      void loadLocalNotes()
    }
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  async function loadLocalNotes(): Promise<NoteItem[]> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const isCurrentScope = (): boolean => authStore.loginGeneration === generation
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId

    if (!userId || !serverDeviceId) {
      noteLoadSeq += 1
      loadRequestSeq += 1
      notes.value = []
      noteConflicts.value = {}
      isLoading.value = false
      return []
    }
    const reqSeq = ++loadRequestSeq
    const seq = ++noteLoadSeq
    isLoading.value = true
    try {
      const repo = await getLocalRepository(userId, serverDeviceId)
      const [rows, unresolved] = await Promise.all([
        repo.list<NoteView>('NOTE', { includeDeleted: false }),
        repo.listUnresolved('NOTE'),
      ])
      if (!isCurrentScope()) return []
      if (seq !== noteLoadSeq) return notes.value

      const rowsById = new Map(rows.map((row) => [row.id, row]))
      const pendingTypes = new Map(unresolved.map((m) => [m.resourceId, m.mutationType as 'CREATE' | 'UPDATE' | 'DELETE']))
      const nextConflicts: Record<string, NoteConflictState> = {}
      for (const mutation of unresolved) {
        const isConflictMutation = mutation.status === 'conflict'
          || (mutation.status === 'error'
            && (mutation.error === 'RESOURCE_VERSION_CONFLICT'
              || mutation.error === 'RESOURCE_NOT_FOUND'
              || mutation.error === 'RESOURCE_DELETED'))
        if (!isConflictMutation) {
          continue
        }
        const localEntity = rowsById.get(mutation.resourceId)
        const remote = asNoteConflictSnapshot(mutation.remoteValue, mutation.resourceId)
        if (!localEntity || !remote || localEntity.deletedAt !== null) continue
        if ((mutation.error === 'RESOURCE_NOT_FOUND' || mutation.error === 'RESOURCE_DELETED') && !remote.deletedAt) continue
        nextConflicts[mutation.resourceId] = {
          noteId: mutation.resourceId,
          clientMutationId: mutation.clientMutationId,
          local: localEntity.value,
          remote,
        }
      }
      const loaded = rows.flatMap((row) => {
        const model = dtoFromLocal(row.value)
        if (!model) return []
        const status = nextConflicts[model.id]
          ? 'conflict'
          : mapRepoSyncStatus(row.syncStatus, pendingTypes.get(model.id))
        return [toNoteItem(model, status)]
      })
      const sorted = sortNotes(loaded)
      notes.value = sorted
      noteConflicts.value = nextConflicts

      const activeIds = new Set(sorted.map((item) => item.id))
      const nextPending: Record<string, PendingAiNoteUpdate> = {}
      for (const [id, pending] of Object.entries(pendingAiUpdates.value)) {
        if (activeIds.has(id)) nextPending[id] = pending
      }
      pendingAiUpdates.value = nextPending
      const baselines = readBaselines(userId, serverDeviceId)
      const nextBaselines: Record<string, AiBaselineEntry> = {}
      let prunedBaselines = false
      for (const [id, entry] of Object.entries(baselines)) {
        if (activeIds.has(id)) {
          nextBaselines[id] = entry
        } else {
          prunedBaselines = true
        }
      }
      if (prunedBaselines) writeBaselines(userId, serverDeviceId, nextBaselines)
      lastError.value = null
      return sorted
    } catch (error) {
      if (!isCurrentScope()) return []
      if (seq !== noteLoadSeq) return notes.value
      lastError.value = error instanceof Error ? error.message : '笔记本地缓存加载失败'
      return notes.value
    } finally {
      if (isCurrentScope() && reqSeq === loadRequestSeq) isLoading.value = false
    }
  }

  async function fetchNotes(): Promise<NoteItem[]> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const local = await loadLocalNotes()
    if (authStore.loginGeneration === generation && authStore.isAuthenticated) {
      useSyncStore().requestBackgroundSync('read')
    }
    return local
  }

  function notesForSubject(subjectId: string): NoteItem[] {
    if (!subjectId) return []
    return notes.value.filter((item) => item.subjectId === subjectId && !item.deletedAt)
  }

  function getNoteById(noteId: string | null | undefined): NoteItem | null {
    if (!noteId) return null
    return notes.value.find((item) => item.id === noteId && !item.deletedAt) ?? null
  }

  function getSubjectAiNote(subjectId: string): NoteItem | null {
    return notes.value.find(
      (item) => item.subjectId === subjectId && item.noteKind === 'SUBJECT_AI' && !item.deletedAt,
    ) ?? null
  }

  function getFileAiNote(subjectId: string, sourceId: string): NoteItem | null {
    return notes.value.find(
      (item) => item.subjectId === subjectId && item.sourceId === sourceId && item.noteKind === 'FILE_AI' && !item.deletedAt,
    ) ?? null
  }

  async function createNote(input: CreateNoteInput): Promise<NoteItem> {
    if (!input.subjectId) throw new Error('Note requires subjectId')
    if (input.noteKind === 'FILE_AI' && !input.sourceId) {
      throw new Error('FILE_AI note requires sourceId')
    }
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const slotKey = aiSlotKey(input.subjectId, input.noteKind, input.sourceId)
    const lockKey = slotKey ?? (input.id || uuidv7())
    return withSerializedKey(lockKey, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      if (slotKey && (input.noteKind === 'FILE_AI' || input.noteKind === 'SUBJECT_AI')) {
        const existing = await findAiNoteInRepo(repo, input.subjectId, input.noteKind, input.sourceId, generation)
        if (existing) return existing
      }
      return commitNewNote(repo, input, generation)
    })
  }

  async function updateNote(
    noteId: string,
    patch: { title?: string; contentMarkdown?: string; sourceIngestionRevision?: string | null; subjectId?: string },
  ): Promise<NoteItem | null> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    return withSerializedKey(noteId, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      return writeNoteUpdate(repo, noteId, patch, generation)
    })
  }

  async function appendToNote(noteId: string, markdownSnippet: string): Promise<NoteItem | null> {
    const snippet = markdownSnippet.trim()
    if (!snippet) return getNoteById(noteId)
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    return withSerializedKey(noteId, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const existingRow = await repo.read<NoteView>('NOTE', noteId)
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      if (!existingRow || existingRow.deletedAt !== null) return null
      const current = dtoFromLocal(existingRow.value)
      if (!current) return null
      const existingBody = current.contentMarkdown.trimEnd()
      const nextContent = existingBody ? `${existingBody}\n\n${snippet}` : snippet
      return writeNoteUpdate(repo, noteId, { contentMarkdown: nextContent }, generation)
    })
  }

  async function appendToAiNote(input: {
    subjectId: string
    sourceId?: string | null
    noteKind: Extract<NoteKind, 'SUBJECT_AI' | 'FILE_AI'>
    title: string
    snippet: string
    sourceIngestionRevision?: string | null
  }): Promise<NoteItem | null> {
    const trimmed = input.snippet.trim()
    if (!trimmed || !input.subjectId) return null
    if (input.noteKind === 'FILE_AI' && !input.sourceId) {
      throw new Error('FILE_AI note requires sourceId')
    }
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const slotKey = aiSlotKey(input.subjectId, input.noteKind, input.sourceId)!
    return withSerializedKey(slotKey, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const existing = await findAiNoteInRepo(repo, input.subjectId, input.noteKind, input.sourceId, generation)
      if (!existing) {
        return commitNewNote(repo, {
          subjectId: input.subjectId,
          sourceId: input.noteKind === 'FILE_AI' ? input.sourceId : null,
          noteKind: input.noteKind,
          title: input.title,
          contentMarkdown: trimmed,
          sourceIngestionRevision: input.sourceIngestionRevision ?? null,
        }, generation)
      }
      return withSerializedKey(existing.id, async () => {
        if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
        const latestRow = await repo.read<NoteView>('NOTE', existing.id)
        if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
        if (!latestRow || latestRow.deletedAt !== null) return null
        const current = dtoFromLocal(latestRow.value)
        if (!current) return null
        const existingBody = current.contentMarkdown.trimEnd()
        const nextContent = existingBody ? `${existingBody}\n\n${trimmed}` : trimmed
        return writeNoteUpdate(repo, existing.id, { contentMarkdown: nextContent }, generation)
      })
    })
  }

  async function resolveNoteConflict(
    noteId: string,
    mode: 'ACCEPT_REMOTE' | 'KEEP_LOCAL',
  ): Promise<NoteItem | null> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    return withSerializedKey(noteId, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const conflict = noteConflicts.value[noteId]
      if (!conflict) return getNoteById(noteId)
      const resolved = await repo.resolveNoteConflict({
        noteId,
        clientMutationId: conflict.clientMutationId,
        local: conflict.local,
        remote: conflict.remote,
        retryId: mode === 'KEEP_LOCAL' ? uuidv7() : undefined,
      })
      if (authStore.loginGeneration !== generation) return null
      const nextConflicts = { ...noteConflicts.value }
      delete nextConflicts[noteId]
      noteConflicts.value = nextConflicts
      noteLoadSeq += 1
      if (resolved.deletedAt !== null) {
        notes.value = notes.value.filter((item) => item.id !== noteId)
        publishProjectionChange({ resourceTypes: new Set(['NOTE']), origin: 'note' })
        return null
      }
      const model = dtoFromLocal(resolved.value)
      if (!model) return null
      const updated = toNoteItem(model, resolved.syncStatus === 'pending' ? 'pending_update' : 'synced')
      upsertInMemory(updated)
      publishProjectionChange({ resourceTypes: new Set(['NOTE']), origin: 'note', subjectId: updated.subjectId })
      if (mode === 'KEEP_LOCAL') {
        useSyncStore().requestBackgroundSync('write')
      }
      return updated
    })
  }

  async function deleteNote(noteId: string): Promise<boolean> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    return withSerializedKey(noteId, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const { repo, userId, serverDeviceId } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const existingRow = await repo.read<NoteView>('NOTE', noteId)
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      if (!existingRow || existingRow.deletedAt !== null) return false
      const currentModel = dtoFromLocal(existingRow.value)
      if (!currentModel) return false

      const deletedAt = new Date().toISOString()
      const model: NoteModel = {
        ...currentModel,
        version: existingRow.version,
        updatedAt: deletedAt,
        deletedAt,
      }
      await repo.commitMutation({
        resourceType: 'NOTE',
        resourceId: model.id,
        value: noteDto(model),
        version: existingRow.version,
        deletedAt,
        expectedLocalVersion: existingRow.version,
        requireActiveResource: true,
        mutation: clientMutation(model.id, 'DELETE', existingRow.version, { id: model.id }),
      })
      if (authStore.loginGeneration !== generation) return true

      noteLoadSeq += 1
      notes.value = notes.value.filter((item) => item.id !== noteId)
      const nextPending = { ...pendingAiUpdates.value }
      delete nextPending[noteId]
      pendingAiUpdates.value = nextPending

      const baselines = readBaselines(userId, serverDeviceId)
      if (baselines[noteId]) {
        delete baselines[noteId]
        writeBaselines(userId, serverDeviceId, baselines)
      }

      publishProjectionChange({
        resourceTypes: new Set(['NOTE']),
        origin: 'note',
        subjectId: currentModel.subjectId,
      })
      useSyncStore().requestBackgroundSync('write')
      return true
    })
  }

  function clearPendingAiUpdate(noteId: string): void {
    if (!pendingAiUpdates.value[noteId]) return
    const next = { ...pendingAiUpdates.value }
    delete next[noteId]
    pendingAiUpdates.value = next
  }

  async function syncOverviewToInitialNote(input: OverviewNoteBridgeInput): Promise<NoteItem | null> {
    const composed = composeInitialNoteMarkdown({
      title: input.title,
      outlineMarkdown: input.outlineMarkdown,
      summaryMarkdown: input.summaryMarkdown,
    })
    if (!composed) return null
    if (input.scope === 'FILE' && !input.sourceId) return null

    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const scopeKey = input.scope === 'SUBJECT'
      ? `ai:${input.subjectId}:SUBJECT`
      : `ai:${input.subjectId}:FILE:${input.sourceId}`

    return withSerializedKey(scopeKey, async () => {
      try {
        if (authStore.loginGeneration !== generation) return null
        const { repo, userId, serverDeviceId } = await resolveScope()
        if (authStore.loginGeneration !== generation) return null

        const noteKind: NoteKind = input.scope === 'SUBJECT' ? 'SUBJECT_AI' : 'FILE_AI'
        const noteTitle = input.scope === 'SUBJECT'
          ? `${input.title.trim() || '学科'} · 总览笔记`
          : `${input.title.trim() || '资料'} · 笔记`

        const existing = await findAiNoteInRepo(
          repo,
          input.subjectId,
          noteKind,
          input.scope === 'FILE' ? input.sourceId : null,
          generation,
        )

        if (!existing) {
          const created = await commitNewNote(repo, {
            subjectId: input.subjectId,
            sourceId: input.scope === 'FILE' ? input.sourceId : null,
            noteKind,
            title: noteTitle,
            contentMarkdown: composed,
            sourceIngestionRevision: input.sourceIngestionRevision ?? null,
          }, generation)
          if (authStore.loginGeneration !== generation) return null
          const baselines = readBaselines(userId, serverDeviceId)
          baselines[created.id] = {
            baselineMarkdown: composed,
            generatedAt: input.generatedAt ?? null,
            sourceIngestionRevision: input.sourceIngestionRevision ?? null,
            dismissedHash: null,
          }
          writeBaselines(userId, serverDeviceId, baselines)
          clearPendingAiUpdate(created.id)
          return created
        }

        return await withSerializedKey(existing.id, async () => {
          if (authStore.loginGeneration !== generation) return null
          const latestRow = await repo.read<NoteView>('NOTE', existing.id)
          if (authStore.loginGeneration !== generation) return null
          if (!latestRow || latestRow.deletedAt !== null) return null
          const latestModel = dtoFromLocal(latestRow.value)
          if (!latestModel) return null
          const latestItem = getNoteById(existing.id) ?? existing

          const baselines = readBaselines(userId, serverDeviceId)
          const existingTrimmed = latestModel.contentMarkdown.trim()
          const composedTrimmed = composed.trim()
          const entry = baselines[existing.id]

          if (existingTrimmed === composedTrimmed) {
            const revisionChanged = (input.sourceIngestionRevision ?? undefined) !== latestModel.sourceIngestionRevision
            const updated = revisionChanged
              ? await writeNoteUpdate(repo, existing.id, { sourceIngestionRevision: input.sourceIngestionRevision ?? null }, generation)
              : latestItem
            if (authStore.loginGeneration !== generation) return null
            if (revisionChanged && !updated) return null
            baselines[existing.id] = {
              baselineMarkdown: composed,
              generatedAt: input.generatedAt ?? null,
              sourceIngestionRevision: input.sourceIngestionRevision ?? null,
              dismissedHash: null,
            }
            writeBaselines(userId, serverDeviceId, baselines)
            clearPendingAiUpdate(existing.id)
            return updated ?? latestItem
          }

          const isUnedited = existingTrimmed === ''
            || (entry !== undefined && existingTrimmed === entry.baselineMarkdown.trim())

          if (isUnedited) {
            const updated = await writeNoteUpdate(repo, existing.id, {
              contentMarkdown: composed,
              sourceIngestionRevision: input.sourceIngestionRevision ?? null,
            }, generation)
            if (!updated || authStore.loginGeneration !== generation) return null
            baselines[existing.id] = {
              baselineMarkdown: composed,
              generatedAt: input.generatedAt ?? null,
              sourceIngestionRevision: input.sourceIngestionRevision ?? null,
              dismissedHash: null,
            }
            writeBaselines(userId, serverDeviceId, baselines)
            clearPendingAiUpdate(existing.id)
            return updated
          }

          const contentHash = hashMarkdown(composed)
          if (entry?.dismissedHash === contentHash) {
            return latestItem
          }

          pendingAiUpdates.value = {
            ...pendingAiUpdates.value,
            [existing.id]: {
              noteId: existing.id,
              title: noteTitle,
              contentMarkdown: composed,
              sourceIngestionRevision: input.sourceIngestionRevision ?? null,
              generatedAt: input.generatedAt ?? null,
            },
          }
          return latestItem
        })
      } catch (error) {
        if (error instanceof SyncScopeChangedError) return null
        throw error
      }
    })
  }

  async function applyPendingAiUpdate(noteId: string, mode: 'APPEND' | 'REPLACE'): Promise<NoteItem | null> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    return withSerializedKey(noteId, async () => {
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const pending = pendingAiUpdates.value[noteId]
      if (!pending) return null

      const { repo, userId, serverDeviceId } = await resolveScope()
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      const existingRow = await repo.read<NoteView>('NOTE', noteId)
      if (authStore.loginGeneration !== generation) throw new SyncScopeChangedError()
      if (!existingRow || existingRow.deletedAt !== null) return null
      const current = dtoFromLocal(existingRow.value)
      if (!current) return null

      const nextContent = mode === 'REPLACE'
        ? pending.contentMarkdown
        : (current.contentMarkdown.trimEnd()
          ? `${current.contentMarkdown.trimEnd()}\n\n---\n\n${pending.contentMarkdown}`
          : pending.contentMarkdown)

      const updated = await writeNoteUpdate(repo, noteId, {
        contentMarkdown: nextContent,
        sourceIngestionRevision: pending.sourceIngestionRevision,
      }, generation)
      if (!updated || authStore.loginGeneration !== generation) return null

      const baselines = readBaselines(userId, serverDeviceId)
      baselines[noteId] = {
        baselineMarkdown: pending.contentMarkdown,
        generatedAt: pending.generatedAt,
        sourceIngestionRevision: pending.sourceIngestionRevision,
        dismissedHash: null,
      }
      writeBaselines(userId, serverDeviceId, baselines)
      clearPendingAiUpdate(noteId)
      return updated
    })
  }

  function dismissPendingAiUpdate(noteId: string): void {
    const pending = pendingAiUpdates.value[noteId]
    if (!pending) return
    const authStore = useAuthStore()
    if (authStore.user?.id && authStore.serverDeviceId) {
      const baselines = readBaselines(authStore.user.id, authStore.serverDeviceId)
      const prev = baselines[noteId] ?? {
        baselineMarkdown: '',
        generatedAt: null,
        sourceIngestionRevision: null,
      }
      baselines[noteId] = {
        ...prev,
        dismissedHash: hashMarkdown(pending.contentMarkdown),
      }
      writeBaselines(authStore.user.id, authStore.serverDeviceId, baselines)
    }
    clearPendingAiUpdate(noteId)
  }

  return {
    notes,
    pendingAiUpdates,
    noteConflicts,
    isLoading,
    isSaving,
    lastError,
    loadLocalNotes,
    fetchNotes,
    notesForSubject,
    getNoteById,
    getSubjectAiNote,
    getFileAiNote,
    createNote,
    updateNote,
    appendToNote,
    appendToAiNote,
    deleteNote,
    resolveNoteConflict,
    syncOverviewToInitialNote,
    applyPendingAiUpdate,
    dismissPendingAiUpdate,
  }
})
