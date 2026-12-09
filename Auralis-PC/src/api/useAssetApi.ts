import request, { buildScopedRequestConfig, type ScopedRequestOptions, type SyncRequestScopeTicket, type SyncScopedAxiosRequestConfig } from './request.ts'
import type { components } from './generated/schema.ts'
import {
  MAX_FILE_SIZE_BYTES,
  MAX_FILE_SIZE_MB,
  validateUploadFile,
} from '@/utils/filePreview'

export type UploadIntentRequest = components['schemas']['AssetUploadIntentRequest']
export type UploadIntentResponse = components['schemas']['AssetUploadIntentResponse']
export type DownloadUrlResponse = components['schemas']['AssetDownloadUrlResponse']

export interface AssetView {
  id?: string
  originalName?: string
  sizeBytes?: number
  mimeType?: string
  sha256?: string
  uploadStatus?: 'UPLOADING' | 'READY' | 'FAILED' | 'ORPHANED'
  completedAt?: string
  createdAt?: string
  updatedAt?: string
}

/**
 * Validate file size on client side before upload intent.
 */
export function validateFileSize(file: { size: number }): void {
  if (file.size > MAX_FILE_SIZE_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1)
    throw new Error(`文件大小 ${sizeMb} MB 超过上限 ${MAX_FILE_SIZE_MB} MB，请压缩后重试`)
  }
}

/**
 * Step 1: Create upload intent.
 */
export function createUploadIntent(
  data: UploadIntentRequest,
  scope?: SyncRequestScopeTicket,
): Promise<UploadIntentResponse> {
  const config = scope ? { __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig : undefined
  return request.post('/api/assets/upload-intents', data, config) as unknown as Promise<UploadIntentResponse>
}

/**
 * Step 3: Complete upload and transition asset to READY.
 */
export function completeUpload(assetId: string, scope?: SyncRequestScopeTicket): Promise<AssetView> {
  const config = scope ? { __auralisSyncScope: scope } as SyncScopedAxiosRequestConfig : undefined
  return request.post(`/api/assets/${encodeURIComponent(assetId)}/complete`, undefined, config) as unknown as Promise<AssetView>
}

/**
 * Step 4: Get temporary download URL for a READY asset.
 */
export function getDownloadUrl(assetId: string, options?: ScopedRequestOptions): Promise<DownloadUrlResponse> {
  return request.post(`/api/assets/${encodeURIComponent(assetId)}/download-url`, undefined, buildScopedRequestConfig(options)) as unknown as Promise<DownloadUrlResponse>
}

export const useAssetApi = {
  validateFileSize,
  validateUploadFile,
  createUploadIntent,
  completeUpload,
  getDownloadUrl,
}
