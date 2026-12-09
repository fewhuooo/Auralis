import { onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'
import { getDownloadUrl, type AssetView } from '@/api/useAssetApi'
import { SyncScopeChangedError, type ScopedRequestOptions } from '@/api/request'
import { useAuthStore } from '@/store/useAuthStore'
import { getLocalRepository, getLocalAssetRepository } from '@/services/localDb'
import { mapAssetView, type AssetModel } from '@/services/domainMappers'
import { validateUploadFile } from '@/utils/filePreview'
import { uuidv7 } from '@/utils/uuid'
import { getOrCreateLocalAssetService } from '@/services/localAssetService'
import type { LocalAssetFileReadResult } from '@/services/localAssetService'
import { getLocalAssetResetEpoch, withLocalAssetLifecycleLock } from '@/services/localAssetLifecycleLock'
import { isSafeExternalHttpUrl } from '@/utils/externalLink'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { useSyncStore } from '@/store/useSyncStore'

export interface PendingAssetUpload {
  clientUploadId: string
  fileName: string
  sizeBytes: number
  mimeType: string
  progress: number
  status: 'pending' | 'failed'
  error?: string
}

export type AssetInput = Pick<LocalAssetFileReadResult, 'file' | 'cleanup'>

interface AssetOwnerSnapshot {
  userId: string
  serverDeviceId: string
  sessionId: string | null
  loginGeneration: symbol
  generation: number
}

export const useAssetStore = defineStore('asset', () => {
  const assets = ref<AssetModel[]>([])
  const pendingUploads = ref<PendingAssetUpload[]>([])
  const lastError = ref<string | null>(null)
  const authStore = useAuthStore()
  let ownerGeneration = 0

  watch(
    () => ({ userId: authStore.user?.id, serverDeviceId: authStore.serverDeviceId, sessionId: authStore.sessionId }),
    (newOwner, oldOwner) => {
      if (!oldOwner || (newOwner.userId === oldOwner.userId && newOwner.serverDeviceId === oldOwner.serverDeviceId && newOwner.sessionId === oldOwner.sessionId)) return
      ownerGeneration += 1
      if (newOwner.userId !== oldOwner.userId || newOwner.serverDeviceId !== oldOwner.serverDeviceId) {
        assets.value = []
        pendingUploads.value = []
        lastError.value = null
      }
    },
    { flush: 'sync', deep: true },
  )

  const unsubscribeProjection = subscribeProjectionChange((change) => {
    if (change.origin !== 'reset') return
    ownerGeneration += 1
    assets.value = []
    pendingUploads.value = []
    lastError.value = null
  })

  onScopeDispose(() => {
    unsubscribeProjection()
  })

  function requireOwner(): AssetOwnerSnapshot {
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    if (!userId || !serverDeviceId) throw new Error('Asset access requires an authenticated user and device')
    return { userId, serverDeviceId, sessionId: authStore.sessionId, loginGeneration: authStore.loginGeneration, generation: ownerGeneration }
  }

  function assertOwner(owner: AssetOwnerSnapshot): void {
    if (!authStore.isAuthenticated
      || ownerGeneration !== owner.generation
      || authStore.user?.id !== owner.userId
      || authStore.serverDeviceId !== owner.serverDeviceId
      || authStore.sessionId !== owner.sessionId
      || authStore.loginGeneration !== owner.loginGeneration) {
      throw new Error('ASSET_IDENTITY_CHANGED')
    }
  }



  async function upload(file: File, onProgress?: (percent: number, stage: string) => void): Promise<AssetModel> {
    const owner = requireOwner()
    const initialResetEpoch = getLocalAssetResetEpoch(owner.userId, owner.serverDeviceId)
    const isUploadStillValid = (): boolean => authStore.isAuthenticated
      && ownerGeneration === owner.generation
      && authStore.user?.id === owner.userId
      && authStore.serverDeviceId === owner.serverDeviceId
      && authStore.sessionId === owner.sessionId
      && authStore.loginGeneration === owner.loginGeneration
      && getLocalAssetResetEpoch(owner.userId, owner.serverDeviceId) === initialResetEpoch
    const reportProgress = (percent: number, stage: string): void => {
      if (isUploadStillValid()) {
        onProgress?.(percent, stage)
      }
    }

    validateUploadFile(file)

    const localAssetId = uuidv7()
    const clientUploadId = localAssetId
    const pending: PendingAssetUpload = {
      clientUploadId,
      fileName: file.name,
      sizeBytes: file.size,
      mimeType: file.type || 'application/octet-stream',
      progress: 0,
      status: 'pending',
    }
    if (isUploadStillValid()) {
      pendingUploads.value = [...pendingUploads.value, pending]
      lastError.value = null
    }

    try {
      reportProgress(10, '校验并持久化本地资产...')
      const syntheticView = await withLocalAssetLifecycleLock(owner.userId, owner.serverDeviceId, async () => {
        if (!isUploadStillValid()) throw new Error('ASSET_IDENTITY_CHANGED')

        const localAssetRepo = await getLocalAssetRepository(owner.userId, owner.serverDeviceId)
        const assetService = getOrCreateLocalAssetService(localAssetRepo)
        const repo = await getLocalRepository(owner.userId, owner.serverDeviceId)

        let imported = false
        let upsertedRepo = false
        let upsertedVersion = 0
        let rolledBack = false
        const rollback = async (): Promise<void> => {
          if (rolledBack) return
          rolledBack = true
          if (upsertedRepo) {
            await repo.tombstone('ASSET', localAssetId, {
              version: upsertedVersion,
              deletedAt: new Date().toISOString(),
              syncStatus: 'synced',
            }).catch(() => undefined)
          }
          if (imported) {
            await assetService.rollbackImportedAssetUnlocked(localAssetId)
          }
        }

        try {
          if (!isUploadStillValid()) throw new Error('ASSET_IDENTITY_CHANGED')
          const handle = await assetService.importAsset({
            file,
            localAssetId,
            originalName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
          })
          imported = true

          if (!isUploadStillValid()) {
            throw new Error('ASSET_IDENTITY_CHANGED')
          }

          await localAssetRepo.enqueueSyncJob(localAssetId)
          if (!isUploadStillValid()) {
            throw new Error('ASSET_IDENTITY_CHANGED')
          }

          reportProgress(50, '登记本地资料库...')

          const now = new Date().toISOString()
          const view: AssetView = {
            id: localAssetId,
            originalName: file.name,
            sizeBytes: file.size,
            mimeType: file.type || 'application/octet-stream',
            sha256: handle.descriptor.sha256,
            uploadStatus: 'UPLOADING',
            createdAt: now,
            updatedAt: now,
          }

          const saved = await repo.upsert('ASSET', localAssetId, view, {
            version: 0,
            deletedAt: null,
            syncStatus: 'pending',
          })
          upsertedRepo = true
          upsertedVersion = saved.version

          if (!isUploadStillValid()) {
            throw new Error('ASSET_IDENTITY_CHANGED')
          }

          return view
        } catch (innerError) {
          await rollback()
          throw innerError
        }
      })

      if (!isUploadStillValid()) throw new Error('ASSET_IDENTITY_CHANGED')
      const model = mapAssetView(syntheticView)
      assets.value = [model, ...assets.value.filter((item) => item.id !== model.id)]
      pendingUploads.value = pendingUploads.value.filter((item) => item.clientUploadId !== clientUploadId)
      reportProgress(100, '本地导入完成')

      useSyncStore().requestBackgroundSync('write', ['asset'])

      return model
    } catch (error) {
      const message = error instanceof Error ? error.message : '资产上传失败'
      if (ownerGeneration === owner.generation && authStore.user?.id === owner.userId
        && authStore.serverDeviceId === owner.serverDeviceId && authStore.sessionId === owner.sessionId) {
        const current = pendingUploads.value.find((item) => item.clientUploadId === clientUploadId)
        if (current) {
          current.status = 'failed'
          current.error = message
        }
        lastError.value = message
      }
      throw error
    }
  }

  async function downloadAssetInfo(assetId: string, owner = requireOwner(), requestOptions?: ScopedRequestOptions) {
    const localAssetRepo = await getLocalAssetRepository(owner.userId, owner.serverDeviceId)
    const localRecord = await localAssetRepo.getAssetFile(assetId)
      ?? await localAssetRepo.getAssetFileByServerId(assetId)
    assertOwner(owner)

    const response = await getDownloadUrl(localRecord?.serverAssetId || assetId, requestOptions)
    if (!response.url) throw new Error('Asset download response missing URL')
    if (!response.originalName || !response.mimeType) throw new Error('Asset download response missing file metadata')
    assertOwner(owner)
    return { url: response.url, originalName: response.originalName, mimeType: response.mimeType }
  }

  async function resolveLocalFile(
    assetId: string,
    options?: { allowCloudFallbackOnCorruption?: boolean },
  ): Promise<AssetInput | null> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    if (!userId || !serverDeviceId || !assetId.trim()) return null

    const localAssetRepo = await getLocalAssetRepository(userId, serverDeviceId)
    const assetService = getOrCreateLocalAssetService(localAssetRepo)
    const local = await assetService.readAssetFile({ localAssetId: assetId }, options)
      ?? await assetService.readAssetFile({ serverAssetId: assetId }, options)
    if (authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) {
      local?.cleanup()
      throw new Error('ASSET_IDENTITY_CHANGED')
    }
    return local
  }

  async function resolveSourceInput(
    assetId: string,
    options?: { allowCloudFallbackOnCorruption?: boolean; signal?: AbortSignal; scope?: ScopedRequestOptions },
  ): Promise<AssetInput> {
    const scopeTicket = options?.scope ? ('isCurrent' in options.scope ? options.scope : options.scope.scope) : undefined
    const scopedOptionSignal = options?.scope && !('isCurrent' in options.scope) ? options.scope.signal : undefined
    const callerSignal = combineAbortSignals([options?.signal, scopedOptionSignal])
    if (scopeTicket && !scopeTicket.isCurrent()) throw new SyncScopeChangedError()

    const owner = requireOwner()
    const local = await resolveLocalFile(assetId, {
      allowCloudFallbackOnCorruption: options?.allowCloudFallbackOnCorruption,
    })
    if (scopeTicket && !scopeTicket.isCurrent()) {
      local?.cleanup()
      throw new SyncScopeChangedError()
    }
    try {
      assertOwner(owner)
    } catch (error) {
      local?.cleanup()
      throw error
    }
    if (local) return local

    const requestOptions: ScopedRequestOptions | undefined = scopeTicket || callerSignal
      ? { ...(scopeTicket ? { scope: scopeTicket } : {}), ...(callerSignal ? { signal: callerSignal } : {}) }
      : undefined
    const { url, originalName, mimeType } = await downloadAssetInfo(assetId, owner, requestOptions)
    if (scopeTicket && !scopeTicket.isCurrent()) throw new SyncScopeChangedError()
    assertOwner(owner)
    const safeUrl = isSafeExternalHttpUrl(url)
    if (!safeUrl) throw new Error('ASSET_UNSAFE_DOWNLOAD_URL')

    const fetchSignal = combineAbortSignals([callerSignal, scopeTicket?.signal])
    const rethrowFetchFailure = (error: unknown): never => {
      if (scopeTicket && (!scopeTicket.isCurrent() || scopeTicket.signal?.aborted)) {
        throw new SyncScopeChangedError()
      }
      assertOwner(owner)
      if (callerSignal?.aborted) throw error
      if ((error instanceof Error || (typeof DOMException !== 'undefined' && error instanceof DOMException)) && error.name === 'AbortError') {
        throw error
      }
      throw new Error('NETWORK_OFFLINE')
    }

    const response = await fetch(safeUrl, { signal: fetchSignal }).catch(rethrowFetchFailure)
    if (scopeTicket && !scopeTicket.isCurrent()) throw new SyncScopeChangedError()
    assertOwner(owner)
    if (!response.ok) throw new Error(`ASSET_DOWNLOAD_FAILED_${response.status}`)
    const blob = await response.blob().catch(rethrowFetchFailure)
    if (scopeTicket && !scopeTicket.isCurrent()) throw new SyncScopeChangedError()
    assertOwner(owner)
    return {
      file: new File([blob], originalName, { type: mimeType }),
      cleanup: () => undefined,
    }
  }

  async function getAssetSha256(assetId: string): Promise<string | null> {
    const authStore = useAuthStore()
    const userId = authStore.user?.id
    const serverDeviceId = authStore.serverDeviceId
    if (!userId || !serverDeviceId || !assetId.trim()) return null
    const localAssetRepo = await getLocalAssetRepository(userId, serverDeviceId)
    const record = await localAssetRepo.getAssetFile(assetId)
      ?? await localAssetRepo.getAssetFileByServerId(assetId)
    if (authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) {
      throw new Error('ASSET_IDENTITY_CHANGED')
    }
    return record?.sha256 ?? null
  }

  function getCachedAsset(assetId: string): AssetModel | null {
    return assets.value.find((asset) => asset.id === assetId) ?? null
  }

  async function cleanupUnreferencedAsset(
    assetId: string,
    scope?: { userId: string; serverDeviceId: string },
  ): Promise<boolean> {
    const generation = authStore.loginGeneration
    const userId = scope?.userId ?? authStore.user?.id
    const serverDeviceId = scope?.serverDeviceId ?? authStore.serverDeviceId
    const isScopeValid = () =>
      authStore.isAuthenticated
      && authStore.loginGeneration === generation
      && authStore.user?.id === userId
      && authStore.serverDeviceId === serverDeviceId
    if (!userId || !serverDeviceId || !assetId.trim() || !isScopeValid()) return false

    const localAssetRepo = await getLocalAssetRepository(userId, serverDeviceId)
    if (!isScopeValid()) return false
    const assetService = getOrCreateLocalAssetService(localAssetRepo)
    let result: { deleted: boolean; reason?: string }
    try {
      result = await assetService.deleteUnreferencedAsset(assetId)
    } catch (error) {
      if (error instanceof Error && error.message.startsWith('ASSET_HAS_ACTIVE_REFERENCES')) {
        return false
      }
      throw error
    }
    if (!result.deleted || !isScopeValid()) return false

    const repo = await getLocalRepository(userId, serverDeviceId)
    if (!isScopeValid()) return false
    const existing = await repo.read('ASSET', assetId)
    if (!isScopeValid()) return false
    if (existing && !existing.deletedAt) {
      await repo.tombstone('ASSET', assetId, {
        version: existing.version,
        deletedAt: new Date().toISOString(),
        syncStatus: 'synced',
      })
    }
    if (isScopeValid()) {
      assets.value = assets.value.filter((asset) => asset.id !== assetId)
    }
    return true
  }

  return {
    assets,
    pendingUploads,
    lastError,
    upload,
    downloadAssetInfo,
    resolveLocalFile,
    resolveSourceInput,
    getAssetSha256,
    getCachedAsset,
    cleanupUnreferencedAsset,
  }
})

function combineAbortSignals(signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const active = Array.from(new Set(signals.filter((signal): signal is AbortSignal => Boolean(signal))))
  if (active.length === 0) return undefined
  if (active.length === 1) return active[0]
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.any === 'function') {
    return AbortSignal.any(active)
  }
  return active.find((signal) => signal.aborted) ?? active[0]
}
