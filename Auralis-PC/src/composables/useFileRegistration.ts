export interface FileRegistrationScope {
  userId: string
  serverDeviceId: string
}

export interface FileRegistrationUploadedAsset {
  id: string
  sizeBytes?: number
}

export interface FileRegistrationAssetStore {
  upload(file: File, onProgress?: (percent: number, stage: string) => void): Promise<FileRegistrationUploadedAsset>
  cleanupUnreferencedAsset?: (assetId: string, scope?: FileRegistrationScope) => Promise<unknown>
}

export interface FileRegistrationSourceStore {
  createFileSource(
    subjectId: string,
    title: string,
    assetId: string,
    outline: string,
    assetSizeBytes?: number,
  ): Promise<string>
}

export interface UploadAndRegisterFileSourceParams {
  file: File
  subjectId: string
  title: string
  assetStore: FileRegistrationAssetStore
  sourceStore: FileRegistrationSourceStore
  cleanupScope?: FileRegistrationScope
  isScopeActive: () => boolean
  awaitStaleCleanup?: boolean
  onUploadProgress?: (percent: number, stage: string) => void
  onBeforeCreateSource?: () => void
}

export type UploadAndRegisterFileSourceResult =
  | { status: 'stale' }
  | { status: 'created'; asset: FileRegistrationUploadedAsset; sourceId: string }

export function sanitizeRegistrationTitle(rawName: string): string {
  return rawName.replace(/^[\u0000-\u0020\s]+|[\u0000-\u0020\s]+$/g, '')
}

export function isValidRegistrationTitle(rawName: string, trimmedTitle: string): boolean {
  return Boolean(trimmedTitle) && !rawName.includes('\0') && trimmedTitle.length <= 240
}

export async function uploadAndRegisterFileSource(
  params: UploadAndRegisterFileSourceParams,
): Promise<UploadAndRegisterFileSourceResult> {
  const cleanupOrphan = async (assetId: string | null) => {
    if (!assetId) return
    await params.assetStore.cleanupUnreferencedAsset?.(assetId, params.cleanupScope).catch(() => undefined)
  }

  const asset = await params.assetStore.upload(params.file, params.onUploadProgress)
  if (!params.isScopeActive()) {
    if (params.awaitStaleCleanup) {
      await cleanupOrphan(asset.id)
    } else {
      void cleanupOrphan(asset.id)
    }
    return { status: 'stale' }
  }

  params.onBeforeCreateSource?.()
  let sourceId: string
  try {
    sourceId = await params.sourceStore.createFileSource(
      params.subjectId,
      params.title,
      asset.id,
      '[]',
      asset.sizeBytes,
    )
  } catch (error) {
    await cleanupOrphan(asset.id)
    throw error
  }

  return { status: 'created', asset, sourceId }
}
