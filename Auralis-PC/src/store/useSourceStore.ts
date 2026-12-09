import { computed, onScopeDispose, ref, watch } from 'vue'
import { acceptHMRUpdate, defineStore } from 'pinia'
import { useAuthStore } from '@/store/useAuthStore'
import { useSourceApi, type SourceUpdateRequest, type SourceView } from '@/api/useSourceApi'
import { SyncScopeChangedError } from '@/api/request'
import { getLocalRepository, getLocalAssetRepository } from '@/services/localDb'
import { getOrCreateLocalAssetService } from '@/services/localAssetService'
import { getLocalAssetResetEpoch, withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'
import type { LocalRepository } from '@/services/localRepository'
import { getOrCreateLocalSourceDraftService } from '@/services/localSourceDraftService'
import { mapSourceView, sortSources, type SourceFileModel } from '@/services/domainMappers'
import { dedupeActiveSubjectSources } from '@/utils/statsMetrics'
import { uuidv7 } from '@/utils/uuid'
import { useSyncStore } from '@/store/useSyncStore'
import { createStableMutation } from '@/services/offlineWritePolicy'
import { publishProjectionChange, subscribeProjectionChange } from '@/services/localProjectionEvents'
import { shouldScheduleAwaitingClientDocument } from '@/utils/sourceSchedulingPolicy'
import type { FileOverviewTrigger, OverviewRegenerationResult } from '@/types/overview'
import type { SourceScheduleResult } from '@/services/documentProcessing/sourceJobScheduler'
import { runManualSourceResume } from '@/services/documentProcessing/manualSourceResume'
import {
  beginOverviewScopeDeletion, cancelOverviewScopeDeletion, completeOverviewScopeDeletion,
  reactivateRestoredOverviewScope,
} from '@/services/overviewRepository'

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-7][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

function asSourceDto(value: unknown): SourceView | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as SourceView
  return typeof candidate.id === 'string' ? candidate : null
}

function normalizeSourceTitle(raw: string): string {
  if (raw.includes('\0')) throw new Error('SOURCE_TITLE_INVALID')
  const normalized = raw.replace(/^[\u0000-\u0020\s]+|[\u0000-\u0020\s]+$/g, '')
  if (!normalized || normalized.length > 240) throw new Error('SOURCE_TITLE_INVALID')
  return normalized
}

function scheduleSync(): void {
  useSyncStore().requestBackgroundSync('write')
}

interface SourceDocumentScheduler {
  schedule(sourceId: string, options?: { revalidateNotFound?: boolean }): Promise<SourceScheduleResult>
  discard(sourceId: string): Promise<void>
}

interface FileOverviewGenerator {
  generateReadyFileOverview(sourceId: string, ingestionRevision: string, trigger: FileOverviewTrigger): Promise<OverviewRegenerationResult>
  discardFileOverview(sourceId: string): Promise<void>
  invalidateSourceRevision(sourceId: string, ingestionRevision: string | null): void
  restoreFileOverview(sourceId: string): Promise<boolean>
}

let documentScheduler: SourceDocumentScheduler | null = null
let fileOverviewGenerator: FileOverviewGenerator | null = null

export const useSourceStore = defineStore('source', () => {
  const sources = ref<SourceFileModel[]>([])
  const activeSourceFiles = ref<SourceFileModel[]>([])
  // Keep the requested subject separate from the visible rows. An empty
  // subject has no first row from which to infer focus during hydration.
  const activeSubjectId = ref<string | null>(null)
  let sourceLoadGeneration = 0
  let projectionEpoch = 0
  let loadRequestSeq = 0
  const isLoading = ref(false)
  const lastError = ref<string | null>(null)

  watch(() => useAuthStore().loginGeneration, () => {
    ++sourceLoadGeneration
    ++projectionEpoch
    ++loadRequestSeq
    sources.value = []
    activeSourceFiles.value = []
    activeSubjectId.value = null
    isLoading.value = false
    lastError.value = null
  }, { flush: 'sync' })

  async function repository(): Promise<LocalRepository> {
    const authStore = useAuthStore()
    if (!authStore.user?.id || !authStore.serverDeviceId) throw new Error('Sources require an authenticated user and device')
    return getLocalRepository(authStore.user.id, authStore.serverDeviceId)
  }

  async function readLocal(subjectId?: string): Promise<SourceFileModel[]> {
    const repo = await repository()
    const rows = await repo.list<SourceView>('SOURCE', { includeDeleted: false })
    const mapped = sortSources(rows
      .map((row) => asSourceDto(row.value))
      .filter((value): value is SourceView => value !== null && (!subjectId || value.subjectId === subjectId))
      .map(mapSourceView))
    return dedupeActiveSubjectSources(mapped, subjectId)
  }

  async function reactivateRestoredOverviewScopes(models: SourceFileModel[]): Promise<void> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    if (!userId || !serverDeviceId) return
    const repo = await repository()
    const [activeSubjects, unresolved] = await Promise.all([
      repo.list('SUBJECT',{ includeDeleted: false }),
      repo.listUnresolved(),
    ])
    if (authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) return
    const activeSubjectIds = new Set(activeSubjects.map(item => item.id))
    const unresolvedDeletes = new Set(unresolved.filter(item => item.mutationType === 'DELETE').map(item => `${item.resourceType}:${item.resourceId}`))
    for (const source of models) {
      if (!activeSubjectIds.has(source.subjectId) || unresolvedDeletes.has(`SOURCE:${source.id}`)
        || unresolvedDeletes.has(`SUBJECT:${source.subjectId}`)) continue
      if (reactivateRestoredOverviewScope(userId,serverDeviceId,'FILE',source.id)) {
        await fileOverviewGenerator?.restoreFileOverview(source.id)
      }
    }
  }

  function scheduleAwaitingClientDocuments(models: SourceFileModel[]): void {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const deviceId = authStore.serverDeviceId
    const loginGeneration = authStore.loginGeneration
    if (!authStore.isAuthenticated || !userId || !deviceId) return
    const isCurrentSchedule = (): boolean => authStore.isAuthenticated
      && authStore.loginGeneration === loginGeneration
      && authStore.user?.id === userId
      && authStore.serverDeviceId === deviceId
    for (const model of models) {
      if (documentScheduler && shouldScheduleAwaitingClientDocument(model)) {
        void documentScheduler.schedule(model.id)
          .then((result) => {
            if (!isCurrentSchedule()) return
            const current = sources.value.find((source) => source.id === model.id)
            if (!current || current.ingestionRevision !== model.ingestionRevision) return
            const status = result && typeof result === 'object' ? (result as { status?: unknown }).status : undefined
            if (status === 'READY' && model.ingestionRevision && fileOverviewGenerator) {
              void fileOverviewGenerator.generateReadyFileOverview(model.id, model.ingestionRevision, 'SOURCE_READY')
                .catch(() => console.warn('[SourceStore] file overview generation failed'))
            }
          })
          .catch((error) => console.warn('[SourceStore] document scheduling failed', error))
      }
    }
  }

  function replaceSources(models: SourceFileModel[], subjectIdToFocus?: string): void {
    const sorted = sortSources(models)
    const nextRevisions = new Map(sorted.map((source) => [source.id, source.ingestionRevision ?? null]))
    for (const previous of sources.value) {
      const nextRevision = nextRevisions.get(previous.id)
      if (previous.ingestionRevision !== nextRevision) {
        fileOverviewGenerator?.invalidateSourceRevision(previous.id, nextRevision ?? null)
      }
    }
    sources.value = sorted
    if (subjectIdToFocus !== undefined) activeSubjectId.value = subjectIdToFocus
    const focusId = activeSubjectId.value
    if (focusId) {
      activeSourceFiles.value = sorted.filter((source) => source.subjectId === focusId)
    } else {
      activeSourceFiles.value = []
    }
  }

  async function hydrateSources(): Promise<SourceFileModel[]> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const generation = authStore.loginGeneration
    if (!userId || !serverDeviceId) return []
    const epoch = ++projectionEpoch
    const isCurrent = (): boolean => authStore.loginGeneration === generation
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
      && epoch === projectionEpoch

    const local = await readLocal()
    if (!isCurrent()) return []
    await reactivateRestoredOverviewScopes(local)
    if (!isCurrent()) return []
    replaceSources(local)
    scheduleAwaitingClientDocuments(local)
    // A restart may be the first opportunity to finish a physical delete
    // whose Source tombstone was acknowledged while the app was closed.
    void cleanupDeletedSourceAssets().catch((error) => {
      console.warn('[SourceStore] deleted Source asset cleanup failed', error)
    })
    return local
  }

  async function cleanupDeletedSourceAssets(): Promise<void> {
    const authStore = useAuthStore()
    if (!authStore.user?.id || !authStore.serverDeviceId) return
    const userId = authStore.user.id
    const serverDeviceId = authStore.serverDeviceId
    const repo = await getLocalRepository(userId,serverDeviceId)
    const assetRepo = await getLocalAssetRepository(userId,serverDeviceId)
    const assetService = getOrCreateLocalAssetService(assetRepo)
    const tombstones = await repo.list<SourceView>('SOURCE', { includeDeleted: true })
    for (const row of tombstones) {
      if (!row.deletedAt) continue
      if (authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) return
      const localAsset = await withLocalAssetLifecycleLock(userId,serverDeviceId,async () => {
        if (authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) return null
        // A rejected Subject DELETE sets resetRequired before the authoritative
        // snapshot arrives. Do not consume child tombstones from the pre-snapshot
        // projection during that recovery window.
        if ((await repo.getSyncState()).resetRequired) return null
        const currentSource = await repo.read<SourceView>('SOURCE',row.id)
        if (!currentSource?.deletedAt) return null
        const subjectId = typeof currentSource.value?.subjectId === 'string' ? currentSource.value.subjectId : null
        const [subject,unresolvedSubjectDeletes] = await Promise.all([
          subjectId ? repo.read('SUBJECT',subjectId) : Promise.resolve(null),
          repo.listUnresolved('SUBJECT'),
        ])
        if ((await repo.getSyncState()).resetRequired) return null
        if (subjectId && (subject?.deletedAt || unresolvedSubjectDeletes.some((mutation) =>
          mutation.resourceId === subjectId && mutation.mutationType === 'DELETE'))) return null
        // Snapshot replacement can remove or restore the Source while the
        // tombstone list above is being read. Recheck at the destructive boundary.
        const freshSource = await repo.read<SourceView>('SOURCE',row.id)
        if (!freshSource?.deletedAt || freshSource.value?.subjectId !== currentSource.value?.subjectId) return null
        try {
          await fileOverviewGenerator?.discardFileOverview(row.id)
        } catch {
          console.warn('[SourceStore] deleted Source Overview cleanup deferred')
        }
        try {
          await documentScheduler?.discard(row.id)
        } catch {
          console.warn('[SourceStore] deleted Source document cleanup deferred')
        }
        const draft = await assetRepo.getSourceDraft(row.id)
        if (draft && draft.state !== 'DELETED') {
          // A crash can occur after the SOURCE tombstone commits but before the
          // draft store is updated. Repair the durable gap before recounting refs.
          await assetRepo.deleteSourceDraft(row.id)
        }
        const assetId = typeof freshSource.value?.assetId === 'string' ? freshSource.value.assetId : null
        if (!assetId) return null
        return await assetRepo.getAssetFile(assetId) ?? await assetRepo.getAssetFileByServerId(assetId)
      })
      if (!localAsset || authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) continue
      try {
        await assetService.deleteUnreferencedAsset(localAsset.localAssetId)
      } catch (error) {
        // Active Source references (including an unacknowledged server
        // tombstone) deliberately keep the managed file.  The next sync or
        // startup reconciliation retries this idempotently.
        if (!(error instanceof Error) || !error.message.includes('ASSET_HAS_ACTIVE_REFERENCES')) throw error
      }
    }
  }

  async function loadSources(): Promise<SourceFileModel[]> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const generation = authStore.loginGeneration
    const requestSeq = ++loadRequestSeq
    if (!userId || !serverDeviceId) return []
    const isCurrentScope = (): boolean => authStore.loginGeneration === generation
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId

    isLoading.value = true
    lastError.value = null
    try {
      const local = await hydrateSources()
      if (!isCurrentScope()) return []
      useSyncStore().requestBackgroundSync('read')
      return local
    } finally {
      if (requestSeq === loadRequestSeq && authStore.loginGeneration === generation) {
        isLoading.value = false
      }
    }
  }

  // Processing reconciliation has already completed its transport read and
  // must only refresh the local projection. The scope is checked both before
  // and after the repository read so an old account/device cannot replace a
  // newer projection after an auth switch.
  async function refreshLocalProjection(scope?: { userId: string; serverDeviceId: string }): Promise<SourceFileModel[]> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const epoch = ++projectionEpoch
    const isCurrentScope = (): boolean => authStore.loginGeneration === generation
      && epoch === projectionEpoch
      && (!scope || (authStore.user?.id === scope.userId && authStore.serverDeviceId === scope.serverDeviceId))
    if (!isCurrentScope()) return []
    const local = await readLocal()
    if (!isCurrentScope()) return []
    replaceSources(local)
    return local
  }

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'source') return
    const authStore = useAuthStore()
    if (change.origin === 'reset') {
      ++sourceLoadGeneration
      ++projectionEpoch
      ++loadRequestSeq
      sources.value = []
      activeSourceFiles.value = []
      activeSubjectId.value = null
      isLoading.value = false
      lastError.value = null
      if (authStore.isAuthenticated && authStore.user?.id && authStore.serverDeviceId) {
        void hydrateSources().catch((error) => console.warn('[SourceStore] projection hydration failed', error))
      }
      return
    }
    if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) return
    if (change.resourceTypes.has('SOURCE')) void hydrateSources()
      .catch((error) => console.warn('[SourceStore] projection hydration failed', error))
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  async function loadSourceFiles(subjectId: string): Promise<SourceFileModel[]> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const local = await loadLocalSourceFiles(subjectId)
    if (authStore.isAuthenticated && authStore.loginGeneration === generation && activeSubjectId.value === subjectId) {
      useSyncStore().requestBackgroundSync('read')
    }
    return local
  }

  async function loadLocalSourceFiles(subjectId: string): Promise<SourceFileModel[]> {
    const authStore = useAuthStore()
    const generation = authStore.loginGeneration
    const requestGeneration = ++sourceLoadGeneration
    activeSubjectId.value = subjectId
    // Scope the visible projection immediately. This prevents the previous
    // subject from being rendered while the requested rows are being read.
    activeSourceFiles.value = sources.value.filter((source) => source.subjectId === subjectId)
    while (true) {
      const epoch = projectionEpoch
      const local = await readLocal(subjectId)
      if (requestGeneration !== sourceLoadGeneration || activeSubjectId.value !== subjectId || authStore.loginGeneration !== generation) {
        // A superseded route caller must not consume another subject's rows.
        return []
      }
      if (epoch !== projectionEpoch) continue
      replaceSources([
        ...sources.value.filter((source) => source.subjectId !== subjectId),
        ...local,
      ], subjectId)
      return activeSourceFiles.value
    }
  }

  function clearActiveSourceFiles(): void {
    sourceLoadGeneration += 1
    activeSubjectId.value = null
    activeSourceFiles.value = []
  }

  async function createFileSource(
    subjectId: string,
    title: string,
    assetId: string,
    outline = '[]',
    assetSizeBytes?: number,
  ): Promise<string> {
    if (!isUuid(assetId)) throw new Error('创建文件资料前必须先完成 Asset 上传')
    const normalizedTitle = normalizeSourceTitle(title)
    const normalizedAssetSizeBytes = typeof assetSizeBytes === 'number'
      && Number.isFinite(assetSizeBytes)
      && assetSizeBytes >= 0
      ? Math.trunc(assetSizeBytes)
      : undefined

    const authStore = useAuthStore()
    const ownerId = authStore.user?.id
    const deviceId = authStore.serverDeviceId
    const loginGeneration = authStore.loginGeneration
    if (!ownerId || !deviceId) throw new Error('Sources require an authenticated user and device')

    const resetEpoch = getLocalAssetResetEpoch(ownerId, deviceId)
    const requireCurrentScope = (): void => {
      if (authStore.loginGeneration !== loginGeneration || authStore.user?.id !== ownerId
        || authStore.serverDeviceId !== deviceId
        || getLocalAssetResetEpoch(ownerId, deviceId) !== resetEpoch) throw new SyncScopeChangedError()
    }
    const [repo, assetRepo] = await Promise.all([
      getLocalRepository(ownerId, deviceId),
      getLocalAssetRepository(ownerId, deviceId),
    ])
    const id = uuidv7()
    const { view, isDraft } = await withLocalAssetLifecycleLock(ownerId, deviceId, async () => {
      requireCurrentScope()
      const localAsset = await assetRepo.getAssetFile(assetId) ?? await assetRepo.getAssetFileByServerId(assetId)
      if (localAsset?.state === 'DELETING') throw new Error('LOCAL_ASSET_DELETE_FENCED')
      if ((await repo.read('SUBJECT', subjectId))?.deletedAt) throw new Error('RESOURCE_DELETED')

      // A corrupt local copy can still refer to a READY server asset when no original upload is outstanding.
      const useDraft = localAsset !== null && localAsset.state !== 'SYNCED'
        && (localAsset.state !== 'CORRUPT' || await assetRepo.getActiveSyncJobForAsset(localAsset.localAssetId) !== null)
      const now = new Date().toISOString()
      const view: SourceView = {
        id,
        subjectId,
        type: 'FILE',
        title: normalizedTitle,
        assetId: useDraft ? localAsset.localAssetId : localAsset?.serverAssetId ?? assetId,
        outline,
        version: 0,
        createdAt: now,
        updatedAt: now,
        ingestionStatus: 'AWAITING_CLIENT',
        assetSizeBytes: normalizedAssetSizeBytes,
      }
      requireCurrentScope()
      if (useDraft) {
        await getOrCreateLocalSourceDraftService(assetRepo, repo).createDraftUnlocked({
          localSourceId: id,
          localAssetId: localAsset.localAssetId,
          subjectId,
          title: normalizedTitle,
          outline,
          assetSizeBytes: normalizedAssetSizeBytes,
        })
        return { view, isDraft: true }
      }

      const { assetSizeBytes: _assetSizeBytes, ...mutationView } = view
      await repo.commitMutationUnlocked({
        resourceType: 'SOURCE', resourceId: id, value: view, version: 0, deletedAt: null,
        mutation: createStableMutation({
          clientMutationId: uuidv7(), resourceType: 'SOURCE', resourceId: id, mutationType: 'CREATE', baseVersion: 0,
          payload: { ...mutationView, baseVersion: 0 },
        }),
      })
      return { view, isDraft: false }
    })

    requireCurrentScope()
    ++projectionEpoch
    const model = mapSourceView(view)
    replaceSources([model, ...sources.value.filter((source) => source.id !== model.id)], activeSubjectId.value ?? subjectId)
    publishProjectionChange({ resourceTypes: new Set(['SOURCE']), origin: 'source', subjectId })
    scheduleSync()
    if (isDraft && documentScheduler) {
      void documentScheduler.schedule(id)
        .catch((error) => console.warn('[SourceStore] offline document scheduling failed', error))
    }
    return id
  }

  async function updateSourceFile(
    id: string,
    changes: { title?: string; subjectId?: string },
  ): Promise<SourceFileModel> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const loginGeneration = authStore.loginGeneration
    if (!authStore.isAuthenticated || !userId || !serverDeviceId) {
      throw new Error('Sources require an authenticated user and device')
    }
    const resetEpoch = getLocalAssetResetEpoch(userId, serverDeviceId)
    const requireCurrentScope = (): void => {
      if (authStore.loginGeneration !== loginGeneration
        || authStore.user?.id !== userId
        || authStore.serverDeviceId !== serverDeviceId
        || getLocalAssetResetEpoch(userId, serverDeviceId) !== resetEpoch) {
        throw new SyncScopeChangedError()
      }
    }

    const [repo, assetRepo] = await Promise.all([
      getLocalRepository(userId, serverDeviceId),
      getLocalAssetRepository(userId, serverDeviceId),
    ])

    const result = await withLocalAssetLifecycleLock(userId, serverDeviceId, async () => {
      requireCurrentScope()
      const existing = await repo.read<SourceView>('SOURCE', id)
      if (!existing || existing.deletedAt !== null || !existing.value) {
        throw new Error('RESOURCE_NOT_FOUND')
      }

      const nextTitle = changes.title !== undefined
        ? normalizeSourceTitle(changes.title)
        : (existing.value.title ?? '')
      if (!nextTitle) {
        throw new Error('SOURCE_TITLE_INVALID')
      }

      const nextSubjectId = changes.subjectId !== undefined ? changes.subjectId.trim() : (existing.value.subjectId ?? '')
      if (!nextSubjectId) {
        throw new Error('SOURCE_SUBJECT_INVALID')
      }
      const targetSubject = await repo.read('SUBJECT', nextSubjectId)
      if (!targetSubject || targetSubject.deletedAt) {
        throw new Error('RESOURCE_DELETED')
      }

      if (nextTitle === existing.value.title && nextSubjectId === existing.value.subjectId) {
        return { view: existing.value, isLocalDraft: true, changed: false, movedSubject: false }
      }

      const movedSubject = existing.value.subjectId !== nextSubjectId
      const now = new Date().toISOString()
      const updatedView: SourceView = {
        ...existing.value,
        title: nextTitle,
        subjectId: nextSubjectId,
        updatedAt: now,
      }

      const draft = await assetRepo.getSourceDraft(id)
      if (draft && !draft.serverSourceId && draft.state === 'DRAFT') {
        await assetRepo.updateSourceDraft(id, {
          title: nextTitle,
          subjectId: nextSubjectId,
        })
        await repo.upsertUnlocked('SOURCE', id, updatedView, {
          version: existing.version,
          deletedAt: null,
          syncStatus: 'pending',
        })
        return { view: updatedView, isLocalDraft: true, changed: true, movedSubject }
      }

      const payload: SourceUpdateRequest = {
        baseVersion: existing.version,
        subjectId: nextSubjectId,
        type: existing.value.type ?? 'FILE',
        title: nextTitle,
        ...(existing.value.assetId ? { assetId: existing.value.assetId } : {}),
        ...(existing.value.originUrl ? { originUrl: existing.value.originUrl } : {}),
        ...(existing.value.rawText !== undefined ? { rawText: existing.value.rawText } : {}),
        ...(existing.value.outline !== undefined ? { outline: existing.value.outline } : {}),
      }

      await repo.commitMutationUnlocked({
        resourceType: 'SOURCE',
        resourceId: id,
        value: updatedView,
        version: existing.version,
        deletedAt: null,
        expectedLocalVersion: existing.version,
        requireActiveResource: true,
        mutation: createStableMutation({
          clientMutationId: uuidv7(),
          resourceType: 'SOURCE',
          resourceId: id,
          mutationType: 'UPDATE',
          baseVersion: existing.version,
          payload: payload as unknown as Record<string, unknown>,
        }),
      })
      return { view: updatedView, isLocalDraft: false, changed: true, movedSubject }
    })

    requireCurrentScope()
    const model = mapSourceView(result.view)
    if (result.changed) {
      ++projectionEpoch
      replaceSources(sources.value.map((item) => (item.id === id ? model : item)))
      publishProjectionChange({
        resourceTypes: new Set(['SOURCE']),
        origin: 'source',
        ...(result.movedSubject ? {} : { subjectId: model.subjectId }),
      })
      if (!result.isLocalDraft) scheduleSync()
    }
    return model
  }

  async function deleteSourceFile(id: string): Promise<void> {
    const source = sources.value.find((item) => item.id === id) || activeSourceFiles.value.find((item) => item.id === id)
    if (!source) return
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const loginGeneration = authStore.loginGeneration
    if (!userId || !serverDeviceId) throw new Error('Sources require an authenticated user and device')
    const deletionTicket = beginOverviewScopeDeletion(userId,serverDeviceId,'FILE',id)
    let tombstoneCommitted = false
    const resetEpoch = getLocalAssetResetEpoch(userId, serverDeviceId)
    const isCurrentScope = (): boolean => authStore.loginGeneration === loginGeneration
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
      && getLocalAssetResetEpoch(userId, serverDeviceId) === resetEpoch
    try {
      const [repo, assetRepo] = await Promise.all([
        getLocalRepository(userId, serverDeviceId),
        getLocalAssetRepository(userId, serverDeviceId),
      ])
      const isLocalOnlyDraft = await withLocalAssetLifecycleLock(userId, serverDeviceId, async () => {
        if (!isCurrentScope()) throw new Error('OVERVIEW_SCOPE_CHANGED')
        const existing = await repo.read<SourceView>('SOURCE', id)
        const draft = await assetRepo.getSourceDraft(id)
        const localOnlyDraft = draft && !draft.serverSourceId ? draft : null
        const now = new Date().toISOString()
        if (!isCurrentScope()) throw new Error('OVERVIEW_SCOPE_CHANGED')
        if (existing?.deletedAt) {
          tombstoneCommitted = true
          completeOverviewScopeDeletion(deletionTicket)
          if (localOnlyDraft && localOnlyDraft.state !== 'DELETED') {
            await assetRepo.deleteSourceDraft(id).catch((error: unknown) => {
              throw new Error('本机草稿删除未完成，请重试', { cause: error })
            })
          }
          return Boolean(localOnlyDraft)
        }
        const currentVersion = existing?.version ?? source.version
        if (localOnlyDraft) {
          await repo.tombstoneUnlocked('SOURCE', id, { version: currentVersion, deletedAt: now, syncStatus: 'synced' })
        } else {
          const localView: SourceView = {
            ...(existing?.value ?? { id, subjectId: source.subjectId, type: source.type, title: source.name }),
            id, version: currentVersion, updatedAt: now, deletedAt: now,
          }
          await repo.commitMutationUnlocked({
            resourceType: 'SOURCE', resourceId: id, value: localView, version: currentVersion, deletedAt: now,
            ...(existing ? { expectedLocalVersion: existing.version } : {}),
            mutation: createStableMutation({
              clientMutationId: uuidv7(), resourceType: 'SOURCE', resourceId: id, mutationType: 'DELETE', baseVersion: currentVersion, payload: { id },
            }),
          })
        }
        tombstoneCommitted = true
        completeOverviewScopeDeletion(deletionTicket)
        if (localOnlyDraft && localOnlyDraft.state !== 'DELETED') {
          // A full snapshot can replace the local-only tombstone. Terminate the
          // draft before Subject hydration can reconstruct it from DRAFT state.
          await assetRepo.deleteSourceDraft(id).catch((error: unknown) => {
            throw new Error('本机草稿删除未完成，请重试', { cause: error })
          })
        }
        return Boolean(localOnlyDraft)
      })
      if (!isCurrentScope()) return
      ++projectionEpoch
      sources.value = sources.value.filter((item) => item.id !== id)
      activeSourceFiles.value = activeSourceFiles.value.filter((item) => item.id !== id)
      publishProjectionChange({
        resourceTypes: new Set(['SOURCE']),
        origin: 'source',
        subjectId: source.subjectId,
      })
      if (!isLocalOnlyDraft) scheduleSync()
      void cleanupDeletedSourceAssets().catch(() => console.warn('[SourceStore] deleted Source asset cleanup deferred'))
    } catch (error) {
      if (!tombstoneCommitted) cancelOverviewScopeDeletion(deletionTicket)
      throw error
    }
  }

  function attachDocumentScheduler(scheduler: SourceDocumentScheduler | null): void {
    documentScheduler = scheduler
  }

  function attachFileOverviewGenerator(generator: FileOverviewGenerator | null): void {
    fileOverviewGenerator = generator
  }

  async function resumeDocumentProcessing(
    sourceId: string,
    onProgress?: (stage: 'sync' | 'schedule') => void,
  ): Promise<SourceScheduleResult> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const sessionId = authStore.sessionId
    const scheduler = documentScheduler
    if (!authStore.isAuthenticated || !userId || !serverDeviceId || !sessionId) {
      throw new Error('AUTHENTICATION_REQUIRED')
    }
    if (!scheduler) throw new Error('DOCUMENT_JOB_RUNNER_UNAVAILABLE')
    const isScopeCurrent = () => authStore.isAuthenticated
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
      && authStore.sessionId === sessionId
      && documentScheduler === scheduler

    const result = await runManualSourceResume({
      isScopeCurrent,
      onProgress,
      flushSync: () => useSyncStore().flushNow(['asset', 'core']),
      readLocalSource: async () => {
        const repo = await getLocalRepository(userId, serverDeviceId)
        if (!isScopeCurrent()) throw new Error('DOCUMENT_PROCESSING_SCOPE_CHANGED')
        return repo.read<SourceView>('SOURCE', sourceId)
      },
      assertSourceSynced: (localSource) => {
        if (!localSource || localSource.syncStatus !== 'synced') {
          if (localSource?.syncStatus === 'conflict') throw new Error('SOURCE_SYNC_CONFLICT')
          if (localSource?.syncStatus === 'error') throw new Error('SOURCE_SYNC_FAILED')
          throw new Error('SOURCE_NOT_SYNCED')
        }
      },
      schedule: () => scheduler.schedule(sourceId, { revalidateNotFound: true }),
    })
    if (!isScopeCurrent()) return result
    const status = result.status
    const current = sources.value.find((source) => source.id === sourceId)
    if (status === 'READY' && current?.ingestionRevision && fileOverviewGenerator) {
      void fileOverviewGenerator.generateReadyFileOverview(sourceId, current.ingestionRevision, 'MANUAL_RETRY')
        .catch(() => console.warn('[SourceStore] file overview generation failed'))
    }
    return result
  }

  async function retrySourceProcessing(sourceId: string): Promise<SourceFileModel> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    const loginGeneration = authStore.loginGeneration
    if (!authStore.isAuthenticated || !userId || !serverDeviceId) throw new Error('AUTHENTICATION_REQUIRED')
    const isCurrentScope = (): boolean => authStore.loginGeneration === loginGeneration
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
    const repo = await repository()
    const local = await repo.read<SourceView>('SOURCE', sourceId)
    if (!isCurrentScope()) throw new SyncScopeChangedError()
    const inMemory = sources.value.find((source) => source.id === sourceId)
    const baseVersion = local?.version ?? inMemory?.version ?? 0

    const updated = await useSourceApi.reingest(sourceId, { baseVersion })
    if (!isCurrentScope()) throw new SyncScopeChangedError()
    const applied = await repo.upsertFromSync('SOURCE', sourceId, updated, {
      version: updated.version ?? baseVersion,
      deletedAt: updated.deletedAt ?? null,
      syncStatus: 'synced',
    })
    if (!isCurrentScope()) throw new SyncScopeChangedError()
    ++projectionEpoch
    if (!applied) {
      const latest = await repo.read<SourceView>('SOURCE', sourceId)
      if (!isCurrentScope()) throw new SyncScopeChangedError()
      if (latest && !latest.deletedAt && latest.value) {
        const latestModel = mapSourceView(latest.value)
        const hasExisting = sources.value.some((source) => source.id === sourceId)
        replaceSources(hasExisting
          ? sources.value.map((source) => (source.id === sourceId ? latestModel : source))
          : [latestModel, ...sources.value])
        useSyncStore().requestBackgroundSync('read')
        return latestModel
      }
      replaceSources(sources.value.filter((source) => source.id !== sourceId))
      useSyncStore().requestBackgroundSync('read')
      return mapSourceView(updated)
    }
    const model = mapSourceView(updated)
    replaceSources(sources.value.map((source) => (source.id === sourceId ? model : source)))

    if (shouldScheduleAwaitingClientDocument(model) && documentScheduler) {
      const expectedRevision = model.ingestionRevision
      void documentScheduler.schedule(sourceId)
        .then((result) => {
          if (!isCurrentScope()) return
          const current = sources.value.find((source) => source.id === model.id)
          if (!current || current.ingestionRevision !== expectedRevision) return
          const status = result && typeof result === 'object' ? (result as { status?: unknown }).status : undefined
          if (status === 'READY' && expectedRevision && fileOverviewGenerator) {
            void fileOverviewGenerator.generateReadyFileOverview(model.id, expectedRevision, 'MANUAL_RETRY')
              .catch(() => console.warn('[SourceStore] file overview generation failed'))
          }
        })
        .catch((error) => console.warn('[SourceStore] document scheduling failed', error))
    }

    useSyncStore().requestBackgroundSync('read')
    return model
  }

  const currentSourceCount = computed(() => sources.value.length)

  return {
    sources,
    activeSourceFiles,
    currentSourceCount,
    isLoading,
    lastError,
    loadSources,
    refreshLocalProjection,
    loadSourceFiles,
    loadLocalSourceFiles,
    clearActiveSourceFiles,
    createFileSource,
    updateSourceFile,
    deleteSourceFile,
    attachDocumentScheduler,
    attachFileOverviewGenerator,
    resumeDocumentProcessing,
    retrySourceProcessing,
  }
})

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useSourceStore, import.meta.hot))
}
