import { computed, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { useAuthStore } from '@/store/useAuthStore'
import { useReviewStore } from '@/store/useReviewStore'
import { useStatsStore } from '@/store/useStatsStore'
import { type SubjectCreateRequest, type SubjectView } from '@/api/useSubjectApi'
import { getDocumentProcessingJobRepository, getLocalAssetRepository, getLocalRepository, getOverviewRepository } from '@/services/localDb'
import type { LocalRepository } from '@/services/localRepository'
import { SubjectDeletionCoordinator } from '@/services/subjectDeletionCoordinator'
import { getOrCreateLocalAssetService } from '@/services/localAssetService'
import { mapSubjectView, type SourceFileModel, type SubjectModel } from '@/services/domainMappers'
import { useSourceStore } from '@/store/useSourceStore'
import { useSyncStore } from '@/store/useSyncStore'
import { uuidv7 } from '@/utils/uuid'
import { createStableMutation } from '@/services/offlineWritePolicy'
import { publishProjectionChange, subscribeProjectionChange } from '@/services/localProjectionEvents'
import { beginOverviewScopeDeletion, cancelOverviewScopeDeletion, completeOverviewScopeDeletion } from '@/services/overviewRepository'
import { dedupeActiveSubjectSources, type CanonicalSourceCandidate } from '@/utils/statsMetrics'

export type Subject = SubjectModel
export type SourceFile = SourceFileModel

function asSubjectDto(value: unknown): SubjectView | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as SubjectView
  return typeof candidate.id === 'string' ? candidate : null
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
}

function recordSubjectId(value: unknown): unknown {
  const record = asRecord(value)
  return record?.subjectId ?? record?.subject_id
}

interface AuthScopeSnapshot {
  loginGeneration: symbol
  userId: string
  serverDeviceId: string
}

function captureAuthScope(): AuthScopeSnapshot {
  const authStore = useAuthStore()
  if (!authStore.user?.id || !authStore.serverDeviceId) {
    throw new Error('Subjects require an authenticated user and device')
  }
  return {
    loginGeneration: authStore.loginGeneration,
    userId: authStore.user.id,
    serverDeviceId: authStore.serverDeviceId,
  }
}

function isCurrentAuthScope(scope: AuthScopeSnapshot): boolean {
  const authStore = useAuthStore()
  return authStore.loginGeneration === scope.loginGeneration
    && authStore.user?.id === scope.userId
    && authStore.serverDeviceId === scope.serverDeviceId
}

function scheduleSync(): void {
  useSyncStore().requestBackgroundSync('write')
}

export const useSubjectStore = defineStore('subject', () => {
  const subjects = ref<Subject[]>([])
  const activeSubjectId = ref<string | null>(null)
  const isLoading = ref(false)
  const lastError = ref<string | null>(null)
  let activeHydrationPromise: Promise<void> | null = null
  let hydrationDirty = false
  const sourceStore = useSourceStore()

  watch(() => useAuthStore().loginGeneration, () => {
    subjects.value = []
    activeSubjectId.value = null
    sourceStore.clearActiveSourceFiles()
    isLoading.value = false
    lastError.value = null
    hydrationDirty = false
    activeHydrationPromise = null
  }, { flush: 'sync' })

  function replaceSubjects(models: Subject[]): void {
    const sorted = [...models].sort((a, b) => {
      if (a.sortKey && b.sortKey) {
        if (a.sortKey < b.sortKey) return -1
        if (a.sortKey > b.sortKey) return 1
      } else if (a.sortKey) {
        return -1
      } else if (b.sortKey) {
        return 1
      }
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0
      return ta - tb
    })
    subjects.value = sorted
  }

  const activeSubject = computed(() => subjects.value.find((subject) => subject.id === activeSubjectId.value) || null)
  const activeSourceFiles = computed(() => sourceStore.activeSourceFiles)

  async function deletionCoordinator(scope: AuthScopeSnapshot, repo?: LocalRepository): Promise<SubjectDeletionCoordinator> {
    const localRepo = repo ?? await getLocalRepository(scope.userId, scope.serverDeviceId)
    const assetRepo = await getLocalAssetRepository(scope.userId, scope.serverDeviceId)
    return new SubjectDeletionCoordinator({
      repo: localRepo,
      assetRepo,
      assetService: getOrCreateLocalAssetService(assetRepo),
      overview: await getOverviewRepository(scope.userId, scope.serverDeviceId),
      jobs: await getDocumentProcessingJobRepository(scope.userId, scope.serverDeviceId),
    })
  }

  async function localSubjects(scope: AuthScopeSnapshot): Promise<Subject[]> {
    const repo = await getLocalRepository(scope.userId, scope.serverDeviceId)
    const rows = await repo.list<SubjectView>('SUBJECT', { includeDeleted: false })
    const resources = await repo.list<Record<string, unknown>>('', { includeDeleted: false })
    const blockRows = resources.filter((row) => row.resourceType === 'KNOWLEDGE_BLOCK')
    const sourceCandidates = dedupeActiveSubjectSources(
      resources
        .filter((row) => row.resourceType === 'SOURCE')
        .map((row): CanonicalSourceCandidate => {
          const val = asRecord(row.value)
          const rawId = typeof val?.id === 'string' && val.id.trim() ? val.id.trim() : undefined
          return {
            ...(val ?? {}),
            id: row.id,
            subjectId: typeof recordSubjectId(val) === 'string' ? String(recordSubjectId(val)) : undefined,
            deletedAt: row.deletedAt,
            type: (val?.type ?? val?.sourceType) as string | undefined,
            localSourceId: typeof val?.localSourceId === 'string'
              ? val.localSourceId
              : (rawId && rawId !== row.id ? rawId : undefined),
          }
        }),
    )
    const taskRows = resources.filter((row) => {
      if (row.resourceType !== 'TASK') return false
      const status = String(asRecord(row.value)?.status ?? '').toUpperCase()
      return status !== 'CANCELLED'
    })
    const noteRows = resources.filter((row) => row.resourceType === 'NOTE')
    return rows
      .map((row) => asSubjectDto(row.value))
      .filter((value): value is SubjectView => Boolean(value))
      .map((value) => mapSubjectView(value, {
        blockCount: blockRows.filter((row) => recordSubjectId(row.value) === value.id).length,
        fileCount: sourceCandidates.filter((source) => source.subjectId === value.id).length,
        taskCount: taskRows.filter((row) => recordSubjectId(row.value) === value.id).length,
        noteCount: noteRows.filter((row) => recordSubjectId(row.value) === value.id).length,
      }))
  }

  async function hydrateSubjects(): Promise<void> {
    if (activeHydrationPromise) {
      hydrationDirty = true
      return activeHydrationPromise
    }
    const startingGeneration = useAuthStore().loginGeneration
    const currentPromise = (async () => {
      do {
        hydrationDirty = false
        const authStore = useAuthStore()
        if (authStore.loginGeneration !== startingGeneration || !authStore.user?.id || !authStore.serverDeviceId) break
        const scope = captureAuthScope()
        // The Subject tombstone is the crash-recovery marker. Repair any child
        // projections left behind by a process exit after that marker committed.
        try {
          await (await deletionCoordinator(scope)).reconcileDeletedSubjects()
        } catch (error) {
          if (!isCurrentAuthScope(scope)) break
          console.warn('[SubjectStore] deleted Subject reconciliation deferred', error)
        }
        if (!isCurrentAuthScope(scope)) break
        const nextSubjects = await localSubjects(scope)
        if (!isCurrentAuthScope(scope)) break
        replaceSubjects(nextSubjects)
      } while (hydrationDirty && useAuthStore().loginGeneration === startingGeneration)
    })()
    activeHydrationPromise = currentPromise
    try {
      await currentPromise
    } finally {
      if (activeHydrationPromise === currentPromise) activeHydrationPromise = null
    }
  }

  async function loadSubjects(): Promise<void> {
    const scope = captureAuthScope()
    isLoading.value = true
    lastError.value = null
    try {
      await hydrateSubjects()
    } finally {
      if (useAuthStore().loginGeneration === scope.loginGeneration) {
        isLoading.value = false
      }
    }
    if (!isCurrentAuthScope(scope)) return
    useSyncStore().requestBackgroundSync('read')
  }

  subscribeProjectionChange((change) => {
    if (change.origin === 'subject' || change.suppressSubjectHydration) return
    const authStore = useAuthStore()
    if (!authStore.isAuthenticated || !authStore.user?.id || !authStore.serverDeviceId) return
    if (
      change.resourceTypes.has('SUBJECT')
      || change.resourceTypes.has('SOURCE')
      || change.resourceTypes.has('KNOWLEDGE_BLOCK')
      || change.resourceTypes.has('TASK')
      || change.resourceTypes.has('NOTE')
    ) {
      void hydrateSubjects().catch((error) => {
        console.warn('[SubjectStore] projection refresh skipped', error)
      })
    }
  })

  function setActiveSubject(id: string | null, options?: { skipSourceLoad?: boolean }): void {
    activeSubjectId.value = id
    if (!id) {
      sourceStore.clearActiveSourceFiles()
      return
    }
    if (!options?.skipSourceLoad) {
      void sourceStore.loadSourceFiles(id)
    }
  }

  async function addSubject(name: string, description: string, icon: string): Promise<string> {
    const scope = captureAuthScope()
    const repo = await getLocalRepository(scope.userId, scope.serverDeviceId)
    const payload: SubjectCreateRequest = {
      baseVersion: 0,
      name: await requireAvailableSubjectName(repo, name),
      description: description.trim(),
      iconKey: icon,
    }
    if (!isCurrentAuthScope(scope)) throw new Error('SYNC_SCOPE_CHANGED')
    // CREATE is local-first even while online. The durable outbox keeps the
    // resource ID and clientMutationId intact if the HTTP response is lost.
    const id = uuidv7()
    const now = new Date().toISOString()
    const localView: SubjectView = { ...payload, id, version: 0, createdAt: now, updatedAt: now, deletedAt: undefined }
    await repo.commitMutation({
      resourceType: 'SUBJECT', resourceId: id, value: localView, version: 0, deletedAt: null,
      mutation: createStableMutation({
        clientMutationId: uuidv7(), resourceType: 'SUBJECT', resourceId: id, mutationType: 'CREATE', baseVersion: 0,
        payload: localView as unknown as Record<string, unknown>,
      }),
    })
    if (!isCurrentAuthScope(scope)) return id
    replaceSubjects([...subjects.value, mapSubjectView(localView)])
    publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'subject', subjectId: id })
    scheduleSync()
    return id
  }

  async function updateSubject(subject: Subject): Promise<void> {
    const scope = captureAuthScope()
    const repo = await getLocalRepository(scope.userId, scope.serverDeviceId)
    const payload: SubjectCreateRequest = {
      baseVersion: subject.version,
      name: await requireAvailableSubjectName(repo, subject.name, subject.id),
      description: (subject.description ?? '').trim(),
      iconKey: subject.iconKey || subject.icon,
      sortKey: subject.sortKey,
    }
    if (!isCurrentAuthScope(scope)) throw new Error('SYNC_SCOPE_CHANGED')
    const localView: SubjectView = {
      ...payload,
      id: subject.id,
      version: subject.version,
      createdAt: subject.createdAt,
      updatedAt: new Date().toISOString(),
      deletedAt: undefined,
    }
    await repo.commitMutation({
      resourceType: 'SUBJECT',
      resourceId: subject.id,
      value: localView,
      version: subject.version,
      deletedAt: null,
      expectedLocalVersion: subject.version,
      requireActiveResource: true,
      mutation: createStableMutation({
        clientMutationId: uuidv7(), resourceType: 'SUBJECT', resourceId: subject.id, mutationType: 'UPDATE', baseVersion: subject.version,
        payload: payload as unknown as Record<string, unknown>,
      }),
    })
    if (!isCurrentAuthScope(scope)) return
    replaceSubjects(subjects.value.map((item) => item.id === subject.id ? mapSubjectView(localView, item) : item))
    publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'subject', subjectId: subject.id })
    scheduleSync()
  }

  async function deleteSubject(id: string): Promise<void> {
    const subject = subjects.value.find((item) => item.id === id)
    if (!subject) return
    const scope = captureAuthScope()
    const reviewStore = useReviewStore()
    const reviewScopeTicket = reviewStore.captureScopeTicket()
    const deletionTicket = beginOverviewScopeDeletion(scope.userId, scope.serverDeviceId, 'SUBJECT', id)
    let tombstoneCommitted = false
    try {
      const repo = await getLocalRepository(scope.userId, scope.serverDeviceId)
      const existing = await repo.read<SubjectView>('SUBJECT', id)
      const now = new Date().toISOString()
      const localView: SubjectView = {
        ...(existing?.value ?? { id, name: subject.name, description: subject.description, iconKey: subject.iconKey }),
        id, version: subject.version, updatedAt: now, deletedAt: now,
      }
      if (!isCurrentAuthScope(scope)) throw new Error('OVERVIEW_SCOPE_CHANGED')
      await repo.commitMutation({
        resourceType: 'SUBJECT', resourceId: id, value: localView, version: subject.version, deletedAt: now,
        mutation: createStableMutation({
          clientMutationId: uuidv7(), resourceType: 'SUBJECT', resourceId: id, mutationType: 'DELETE', baseVersion: subject.version, payload: { id },
        }),
      })
      tombstoneCommitted = true
      completeOverviewScopeDeletion(deletionTicket)
      if (!isCurrentAuthScope(scope)) return
      reviewStore.clearDeletedSubject(id, reviewScopeTicket)
      useStatsStore().invalidateSubjectStats(id)
      if (activeSubjectId.value === id) setActiveSubject(null)
      subjects.value = subjects.value.filter((item) => item.id !== id)
      publishProjectionChange({ resourceTypes: new Set(['SUBJECT']), origin: 'subject', subjectId: id })
      try {
        const coordinator = await deletionCoordinator(scope, repo)
        const impacted = await coordinator.markDeletedSubject(id)
        if (!isCurrentAuthScope(scope)) return
        // The local projection/outbox fence is complete before sync is released;
        // physical files and parser caches may finish in the background.
        void coordinator.cleanupMarkedSubject(impacted).catch((error) => {
          console.warn('[SubjectStore] deleted Subject cleanup deferred', error)
        })
      } catch (error) {
        if (!isCurrentAuthScope(scope)) return
        console.warn('[SubjectStore] deleted Subject projection cleanup deferred', error)
      }
      if (!isCurrentAuthScope(scope)) return
      scheduleSync()
    } catch (error) {
      if (!tombstoneCommitted) cancelOverviewScopeDeletion(deletionTicket)
      throw error
    }
  }

  const loadSourceFiles = (subjectId: string) => sourceStore.loadSourceFiles(subjectId)
  async function deleteSourceFile(id: string): Promise<void> {
    await sourceStore.deleteSourceFile(id)
    void loadSubjects().catch((error) => console.warn('[SubjectStore] background subject refresh failed', error))
  }
  return {
    subjects,
    activeSubjectId,
    activeSubject,
    activeSourceFiles,
    isLoading,
    lastError,
    loadSubjects,
    setActiveSubject,
    addSubject,
    updateSubject,
    deleteSubject,
    loadSourceFiles,
    deleteSourceFile,
  }
})

async function requireAvailableSubjectName(repo: LocalRepository, name: string, currentSubjectId?: string): Promise<string> {
  const trimmedName = name.trim()
  if (!trimmedName) throw new Error('SUBJECT_NAME_REQUIRED')
  const normalizedName = trimmedName.toLowerCase()
  const existingSubjects = await repo.list<SubjectView>('SUBJECT', { includeDeleted: false })
  const currentName = existingSubjects.find((row) => row.id === currentSubjectId)?.value.name
  if (currentName?.trim().toLowerCase() === normalizedName) return trimmedName

  if (existingSubjects.some((row) =>
    row.id !== currentSubjectId && row.value.name?.trim().toLowerCase() === normalizedName,
  )) {
    throw new Error('SUBJECT_NAME_ALREADY_EXISTS')
  }
  return trimmedName
}
