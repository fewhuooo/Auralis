import { invoke, type InvokeArgs } from '@tauri-apps/api/core'

export function normalizeInvokeError(error: unknown): Error {
  if (error instanceof Error) return error
  if (typeof error === 'string' && error.trim()) return new Error(error.trim())
  if (error && typeof error === 'object') {
    const candidate = error as Record<string, unknown>
    for (const key of ['message', 'error', 'code']) {
      const value = candidate[key]
      if (typeof value === 'string' && value.trim()) return new Error(value.trim())
    }
  }
  return new Error('TAURI_COMMAND_FAILED')
}

/**
 * 通用 Rust 命令调用封装
 */
export const invokeRustCmd = async <T>(command: string, args?: InvokeArgs): Promise<T> => {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    throw normalizeInvokeError(error)
  }
}

export const initializeLocalDatabasePool = (): Promise<void> =>
  invokeRustCmd<void>('initialize_local_database_pool')

export const MAX_OCR_IMAGE_BYTES = 20 * 1024 * 1024
export const MAX_OCR_TIMEOUT_MS = 120_000

export interface OcrPageCommand {
  taskId: string
  pageNumber: number
  imageBytes: number[]
  timeoutMs: number
}

export interface OcrPageResult {
  protocolVersion: 1
  ok: boolean
  taskId: string
  pageNumber: number
  lines: Array<{ text: string; score?: number }>
  timingMs: { det: number; rec: number; total: number }
  errorCode?: string
}

export interface OcrWarmupView {
  ready: boolean
  restartCount: number
  errorCode?: string
}

const validateOcrPageCommand = (command: OcrPageCommand): void => {
  const trimmedTaskId = command.taskId.trim()
  if (
    !trimmedTaskId
    || command.taskId !== trimmedTaskId
    || command.taskId.length > 128
    || !Number.isInteger(command.pageNumber)
    || command.pageNumber < 1
    || command.imageBytes.length > MAX_OCR_IMAGE_BYTES
  ) {
    throw new Error('OCR_PROTOCOL_INVALID')
  }
  if (!Number.isInteger(command.timeoutMs) || command.timeoutMs < 1 || command.timeoutMs > MAX_OCR_TIMEOUT_MS) {
    throw new Error('OCR_PROTOCOL_INVALID')
  }
}

export const ocrWarmup = (): Promise<OcrWarmupView> => {
  return invokeRustCmd<OcrWarmupView>('ocr_warmup')
}

export const ocrRecognizePage = (command: OcrPageCommand): Promise<OcrPageResult> => {
  validateOcrPageCommand(command)
  return invokeRustCmd<OcrPageResult>('ocr_recognize_page', { command })
}

export interface DocumentPackageHeader {
  schemaVersion: 1
  payloadFormat: 'parsed-document-v1'
  userId: string
  serverDeviceId: string
  sourceId: string
  jobId: string
  ingestionRevision: string
  sourceAssetSha256: string
  parserId: string
  parserVersion: string
  normalizationVersion: string
  ocrModelVersion: string | null
}

export interface ParsedDocumentBlockCommand {
  ordinal: number
  kind: 'paragraph' | 'page' | 'slide' | 'ocr-page'
  text: string
  pageNumber?: number | null
  anchorIndex?: number | null
  startLine?: number | null
}

export interface DocumentCacheReceipt {
  cacheId: string
  envelopeVersion: 1
  chunkCount: number
  encryptedBytes: number
  plainTextSha256: string
  payloadSha256: string
  payloadBytes: number
  payloadFormat: 'parsed-document-v1'
  sourceAssetSha256: string
  parserId: string
  parserVersion: string
  normalizationVersion: string
  ocrModelVersion?: string | null
}

export const DOCUMENT_PAYLOAD_FORMAT = 'parsed-document-v1' as const
export const MAX_PACKAGE_METADATA_CHARS = 200

const boundedMetadata = (value: string, optional = false): boolean =>
  (optional && value === '') || (value.trim().length > 0 && value.length <= MAX_PACKAGE_METADATA_CHARS)

export const isDocumentCacheReceiptV1 = (receipt: DocumentCacheReceipt): boolean =>
  receipt.envelopeVersion === 1
  && typeof receipt.cacheId === 'string' && receipt.cacheId.trim().length > 0 && receipt.cacheId.length <= 200
  && typeof receipt.chunkCount === 'number' && Number.isInteger(receipt.chunkCount) && receipt.chunkCount > 0
  && typeof receipt.encryptedBytes === 'number' && Number.isInteger(receipt.encryptedBytes) && receipt.encryptedBytes > 0
  && typeof receipt.plainTextSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.plainTextSha256)
  && typeof receipt.payloadSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.payloadSha256)
  && typeof receipt.payloadBytes === 'number' && Number.isInteger(receipt.payloadBytes) && receipt.payloadBytes > 0
  && receipt.payloadFormat === DOCUMENT_PAYLOAD_FORMAT
  && typeof receipt.sourceAssetSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.sourceAssetSha256)
  && typeof receipt.parserId === 'string' && boundedMetadata(receipt.parserId)
  && typeof receipt.parserVersion === 'string' && boundedMetadata(receipt.parserVersion)
  && typeof receipt.normalizationVersion === 'string' && boundedMetadata(receipt.normalizationVersion)
  && (receipt.ocrModelVersion === null || receipt.ocrModelVersion === undefined || (typeof receipt.ocrModelVersion === 'string' && boundedMetadata(receipt.ocrModelVersion)))

export interface DocumentUploadPutRequest {
  uploadUrl: string
  cacheId: string
  userId: string
  serverDeviceId: string
  sourceId: string
  jobId: string
  ingestionRevision: string
  headers: Record<string, string>
  expectedSize: number
  expectedPayloadSha256: string
}

export interface DocumentUploadPutReceipt {
  status: number
  bytesSent: number
  payloadSha256: string
}

export const documentPackageBegin = (header: DocumentPackageHeader): Promise<string> => {
  if (header.schemaVersion !== 1 || header.payloadFormat !== DOCUMENT_PAYLOAD_FORMAT
    || !header.userId.trim() || !header.serverDeviceId.trim() || !header.sourceId.trim() || !header.jobId.trim() || !header.ingestionRevision.trim()
    || !/^[a-f0-9]{64}$/.test(header.sourceAssetSha256)
    || !boundedMetadata(header.parserId) || !boundedMetadata(header.parserVersion)
    || !boundedMetadata(header.normalizationVersion)
    || (header.ocrModelVersion !== null && !boundedMetadata(header.ocrModelVersion))) {
    throw new Error('DOCUMENT_PACKAGE_HEADER_INVALID')
  }
  return invokeRustCmd<string>('document_package_begin', { header })
}

export const documentPackageAppend = (packageId: string, block: ParsedDocumentBlockCommand): Promise<void> => {
  if (!packageId.trim() || !Number.isInteger(block.ordinal) || block.ordinal < 0 || !block.text.trim() || block.text.length > 100_000) {
    throw new Error('DOCUMENT_PACKAGE_BLOCK_INVALID')
  }
  return invokeRustCmd<void>('document_package_append', { packageId, block })
}

export const documentPackageFinish = (packageId: string): Promise<DocumentCacheReceipt> => {
  if (!packageId.trim()) throw new Error('DOCUMENT_PACKAGE_ID_INVALID')
  return invokeRustCmd<DocumentCacheReceipt>('document_package_finish', { packageId })
}

export const documentPackageAbort = (packageId: string): Promise<void> => {
  if (!packageId.trim()) throw new Error('DOCUMENT_PACKAGE_ID_INVALID')
  return invokeRustCmd<void>('document_package_abort', { packageId })
}

export interface LocalPackageHeader {
  schemaVersion: 1
  userId: string
  deviceId: string
  localSourceId: string
  localContentRevision: string
  sourceAssetSha256: string
  parserId: string
  parserVersion: string
  normalizationVersion: string
  ocrModelVersion?: string | null
}

export interface LocalCacheReceipt {
  cacheId: string
  envelopeVersion: 1
  chunkCount: number
  encryptedBytes: number
  plainTextSha256: string
  payloadSha256: string
  payloadBytes: number
  localSourceId: string
  localContentRevision: string
  sourceAssetSha256: string
  payloadFormat: string
  parserId: string
  parserVersion: string
  normalizationVersion: string
  ocrModelVersion?: string | null
}

export interface LocalCacheBindRequest {
  localCacheId: string
  serverCacheId: string
  userId: string
  deviceId: string
  localSourceId: string
  localContentRevision: string
  serverSourceId: string
  jobId: string
  ingestionRevision: string
  sourceAssetSha256: string
}

export const isLocalCacheReceiptV1 = (receipt: LocalCacheReceipt): boolean =>
  receipt.envelopeVersion === 1
  && receipt.payloadFormat === 'parsed-document-local-v1'
  && typeof receipt.cacheId === 'string' && receipt.cacheId.trim().length > 0 && receipt.cacheId.length <= 200
  && typeof receipt.chunkCount === 'number' && Number.isInteger(receipt.chunkCount) && receipt.chunkCount > 0
  && typeof receipt.encryptedBytes === 'number' && Number.isInteger(receipt.encryptedBytes) && receipt.encryptedBytes > 0
  && typeof receipt.plainTextSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.plainTextSha256)
  && typeof receipt.payloadSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.payloadSha256)
  && typeof receipt.payloadBytes === 'number' && Number.isInteger(receipt.payloadBytes) && receipt.payloadBytes > 0
  && typeof receipt.localSourceId === 'string' && receipt.localSourceId.trim().length > 0
  && typeof receipt.localContentRevision === 'string' && receipt.localContentRevision.trim().length > 0
  && typeof receipt.sourceAssetSha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.sourceAssetSha256)
  && typeof receipt.parserId === 'string' && boundedMetadata(receipt.parserId)
  && typeof receipt.parserVersion === 'string' && boundedMetadata(receipt.parserVersion)
  && typeof receipt.normalizationVersion === 'string' && boundedMetadata(receipt.normalizationVersion)
  && (receipt.ocrModelVersion === null || receipt.ocrModelVersion === undefined || (typeof receipt.ocrModelVersion === 'string' && boundedMetadata(receipt.ocrModelVersion)))

export const documentLocalPackageBegin = async (header: LocalPackageHeader): Promise<string> => {
  if (
    header.schemaVersion !== 1
    || !header.userId?.trim()
    || !header.deviceId?.trim()
    || !header.localSourceId?.trim()
    || !header.localContentRevision?.trim()
    || !/^[a-f0-9]{64}$/i.test(header.sourceAssetSha256)
    || !boundedMetadata(header.parserId)
    || !boundedMetadata(header.parserVersion)
    || !boundedMetadata(header.normalizationVersion)
    || (header.ocrModelVersion !== null && header.ocrModelVersion !== undefined && !boundedMetadata(header.ocrModelVersion))
  ) {
    throw new Error('DOCUMENT_LOCAL_PACKAGE_HEADER_INVALID')
  }
  const normalizedHeader: LocalPackageHeader = {
    ...header,
    userId: header.userId.trim(),
    deviceId: header.deviceId.trim(),
    localSourceId: header.localSourceId.trim(),
    localContentRevision: header.localContentRevision.trim(),
    sourceAssetSha256: header.sourceAssetSha256.trim().toLowerCase(),
    parserId: header.parserId.trim(),
    parserVersion: header.parserVersion.trim(),
    normalizationVersion: header.normalizationVersion.trim(),
    ocrModelVersion: header.ocrModelVersion === null || header.ocrModelVersion === undefined
      ? null
      : header.ocrModelVersion.trim(),
  }
  return invokeRustCmd<string>('document_local_package_begin', { header: normalizedHeader })
}

export const documentLocalPackageAppend = async (packageId: string, block: ParsedDocumentBlockCommand): Promise<void> => {
  if (!packageId?.trim() || !Number.isInteger(block.ordinal) || block.ordinal < 0 || !block.text?.trim() || block.text.length > 100_000) {
    throw new Error('DOCUMENT_LOCAL_PACKAGE_BLOCK_INVALID')
  }
  return invokeRustCmd<void>('document_local_package_append', { packageId: packageId.trim(), block })
}

export const documentLocalPackageFinish = async (packageId: string): Promise<LocalCacheReceipt> => {
  if (!packageId?.trim()) throw new Error('DOCUMENT_LOCAL_PACKAGE_ID_INVALID')
  return invokeRustCmd<LocalCacheReceipt>('document_local_package_finish', { packageId: packageId.trim() })
}

export const documentLocalPackageAbort = (packageId: string): Promise<void> => {
  if (!packageId?.trim()) throw new Error('DOCUMENT_LOCAL_PACKAGE_ID_INVALID')
  return invokeRustCmd<void>('document_local_package_abort', { packageId: packageId.trim() })
}

export const documentLocalCacheBind = async (request: LocalCacheBindRequest): Promise<DocumentCacheReceipt> => {
  if (
    !request.localCacheId?.trim()
    || !request.serverCacheId?.trim()
    || !request.userId?.trim()
    || !request.deviceId?.trim()
    || !request.localSourceId?.trim()
    || !request.localContentRevision?.trim()
    || !request.serverSourceId?.trim()
    || !request.jobId?.trim()
    || !request.ingestionRevision?.trim()
    || !/^[a-f0-9]{64}$/i.test(request.sourceAssetSha256)
  ) {
    throw new Error('LOCAL_CACHE_BIND_REQUEST_INVALID')
  }
  const normalizedRequest: LocalCacheBindRequest = {
    localCacheId: request.localCacheId.trim(),
    serverCacheId: request.serverCacheId.trim(),
    userId: request.userId.trim(),
    deviceId: request.deviceId.trim(),
    localSourceId: request.localSourceId.trim(),
    localContentRevision: request.localContentRevision.trim(),
    serverSourceId: request.serverSourceId.trim(),
    jobId: request.jobId.trim(),
    ingestionRevision: request.ingestionRevision.trim(),
    sourceAssetSha256: request.sourceAssetSha256.trim().toLowerCase(),
  }
  return invokeRustCmd<DocumentCacheReceipt>('document_local_cache_bind', { request: normalizedRequest })
}

export const documentCacheDelete = (cacheId: string): Promise<boolean> => {
  if (!cacheId.trim()) throw new Error('CACHE_ID_INVALID')
  return invokeRustCmd<boolean>('document_cache_delete', { cacheId })
}

export const documentLocalCacheDelete = (cacheId: string): Promise<boolean> => {
  if (!cacheId?.trim()) throw new Error('DOCUMENT_LOCAL_CACHE_ID_REQUIRED')
  return invokeRustCmd<boolean>('document_local_cache_delete', { cacheId: cacheId.trim() })
}

export const documentUploadPut = (request: DocumentUploadPutRequest): Promise<DocumentUploadPutReceipt> => {
  if (!request.uploadUrl.trim() || !request.cacheId.trim() || !request.userId.trim()
    || !request.serverDeviceId.trim() || !request.sourceId.trim() || !request.jobId.trim()
    || !request.ingestionRevision.trim() || request.expectedSize <= 0
    || !/^[a-f0-9]{64}$/i.test(request.expectedPayloadSha256)) {
    throw new Error('DOCUMENT_UPLOAD_REQUEST_INVALID')
  }
  return invokeRustCmd<DocumentUploadPutReceipt>('document_upload_put', { request })
}

export const documentUploadCancel = (jobId: string): Promise<void> => {
  if (!jobId.trim()) throw new Error('DOCUMENT_UPLOAD_REQUEST_INVALID')
  return invokeRustCmd<void>('document_upload_cancel', { jobId: jobId.trim() })
}

export interface LocalAssetDescriptor {
  localAssetId: string
  safeExtension: string
  sizeBytes: number
  sha256: string
  absolutePath: string
}

export const MAX_LOCAL_ASSET_BYTES = 52_428_800

export interface ImportLocalAssetCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  sourcePath: string
  safeExtension: string
  expectedSize: number
  expectedSha256: string
}

export interface ImportLocalAssetBytesCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  safeExtension: string
  expectedSize: number
  expectedSha256: string
  content: Uint8Array
}

export interface ResolveLocalAssetCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  expectedSize?: number
  expectedSha256?: string
}

export interface DownloadLocalAssetCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  remoteUrl: string
  expectedSize: number
  expectedSha256: string
  safeExtension: string
}

export interface DeleteLocalAssetCommand {
  userScope: string
  deviceId: string
  localAssetId: string
}

export interface ReconcileLocalAssetsCommand {
  userScope: string
  deviceId: string
  knownLocalAssetIds: string[]
}

export interface ReconcileLocalAssetsResult {
  removedStagingFiles: number
  quarantinedFiles: string[]
  files: LocalAssetDescriptor[]
}

export interface ReadLocalAssetCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  expectedSize: number
  expectedSha256: string
}

export interface LocalAssetReadReceipt {
  localAssetId: string
  safeExtension: string
  sizeBytes: number
  sha256: string
}

export interface LocalAssetReadResult {
  receipt: LocalAssetReadReceipt
  bytes: Uint8Array
}

export const readLocalAssetBytes = async (command: ReadLocalAssetCommand): Promise<LocalAssetReadResult> => {
  if (
    !command.userScope?.trim()
    || !command.deviceId?.trim()
    || !command.localAssetId?.trim()
    || typeof command.expectedSize !== 'number'
    || !Number.isInteger(command.expectedSize)
    || command.expectedSize < 0
    || command.expectedSize > MAX_LOCAL_ASSET_BYTES
    || !/^[a-f0-9]{64}$/i.test(command.expectedSha256)
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  const normalizedCommand: ReadLocalAssetCommand = {
    userScope: command.userScope.trim(),
    deviceId: command.deviceId.trim(),
    localAssetId: command.localAssetId.trim(),
    expectedSize: command.expectedSize,
    expectedSha256: command.expectedSha256.trim().toLowerCase(),
  }

  const raw = await invokeRustCmd<Uint8Array | ArrayBuffer | number[]>('read_local_asset_bytes', {
    command: normalizedCommand,
  })

  let frame: Uint8Array
  if (raw instanceof Uint8Array) {
    frame = raw
  } else if (raw instanceof ArrayBuffer) {
    frame = new Uint8Array(raw)
  } else if (Array.isArray(raw)) {
    frame = new Uint8Array(raw)
  } else {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  if (frame.byteLength < 4) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
  const headerLength = view.getUint32(0, false)

  if (headerLength === 0 || 4 + headerLength > frame.byteLength) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  const headerBytes = frame.subarray(4, 4 + headerLength)
  let receiptJson: unknown
  try {
    const headerText = new TextDecoder('utf-8').decode(headerBytes)
    receiptJson = JSON.parse(headerText)
  } catch {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  if (!receiptJson || typeof receiptJson !== 'object' || Array.isArray(receiptJson)) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  const candidate = receiptJson as Record<string, unknown>
  if (
    typeof candidate.localAssetId !== 'string'
    || !candidate.localAssetId.trim()
    || typeof candidate.safeExtension !== 'string'
    || !candidate.safeExtension.trim()
    || typeof candidate.sizeBytes !== 'number'
    || !Number.isInteger(candidate.sizeBytes)
    || candidate.sizeBytes < 0
    || typeof candidate.sha256 !== 'string'
    || !/^[a-f0-9]{64}$/i.test(candidate.sha256)
  ) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  // Ensure no path leaks in receipt
  if ('absolutePath' in candidate || 'path' in candidate || 'relativePath' in candidate) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  const receipt: LocalAssetReadReceipt = {
    localAssetId: candidate.localAssetId.trim(),
    safeExtension: candidate.safeExtension.trim(),
    sizeBytes: candidate.sizeBytes,
    sha256: candidate.sha256.trim().toLowerCase(),
  }

  const fileBytes = frame.subarray(4 + headerLength)
  if (fileBytes.byteLength !== receipt.sizeBytes) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  if (receipt.localAssetId !== normalizedCommand.localAssetId) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  if (receipt.sizeBytes !== normalizedCommand.expectedSize) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  if (receipt.sha256.toLowerCase() !== normalizedCommand.expectedSha256.toLowerCase()) {
    throw new Error('LOCAL_ASSET_FRAME_INVALID')
  }

  return {
    receipt,
    bytes: fileBytes,
  }
}

export const importLocalAsset = (command: ImportLocalAssetCommand): Promise<LocalAssetDescriptor> => {
  if (
    !command.userScope?.trim()
    || !command.deviceId?.trim()
    || !command.localAssetId?.trim()
    || !command.sourcePath?.trim()
    || !command.safeExtension?.trim()
    || typeof command.expectedSize !== 'number'
    || command.expectedSize < 0
    || command.expectedSize > MAX_LOCAL_ASSET_BYTES
    || !/^[a-f0-9]{64}$/i.test(command.expectedSha256)
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  return invokeRustCmd<LocalAssetDescriptor>('import_local_asset', { command })
}

export const importLocalAssetBytes = (command: ImportLocalAssetBytesCommand): Promise<LocalAssetDescriptor> => {
  if (
    !command.userScope?.trim()
    || !command.deviceId?.trim()
    || !command.localAssetId?.trim()
    || !command.safeExtension?.trim()
    || typeof command.expectedSize !== 'number'
    || !Number.isInteger(command.expectedSize)
    || command.expectedSize < 0
    || command.expectedSize > MAX_LOCAL_ASSET_BYTES
    || !/^[a-f0-9]{64}$/i.test(command.expectedSha256)
    || !(command.content instanceof Uint8Array)
    || command.content.byteLength > MAX_LOCAL_ASSET_BYTES
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify({
    userScope: command.userScope.trim(),
    deviceId: command.deviceId.trim(),
    localAssetId: command.localAssetId.trim(),
    safeExtension: command.safeExtension.trim(),
    expectedSize: command.expectedSize,
    expectedSha256: command.expectedSha256.trim().toLowerCase(),
  }))
  const frame = new Uint8Array(4 + headerBytes.byteLength + command.content.byteLength)
  new DataView(frame.buffer).setUint32(0, headerBytes.byteLength, false)
  frame.set(headerBytes, 4)
  frame.set(command.content, 4 + headerBytes.byteLength)
  return invokeRustCmd<LocalAssetDescriptor>('import_local_asset_bytes', frame)
}

export const resolveLocalAssetNative = (command: ResolveLocalAssetCommand): Promise<LocalAssetDescriptor> => {
  if (!command.userScope?.trim() || !command.deviceId?.trim() || !command.localAssetId?.trim()) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  return invokeRustCmd<LocalAssetDescriptor>('resolve_local_asset', { command })
}

export const downloadLocalAsset = (command: DownloadLocalAssetCommand): Promise<LocalAssetDescriptor> => {
  if (
    !command.userScope?.trim()
    || !command.deviceId?.trim()
    || !command.localAssetId?.trim()
    || !command.remoteUrl?.trim()
    || typeof command.expectedSize !== 'number'
    || command.expectedSize < 0
    || !/^[a-f0-9]{64}$/i.test(command.expectedSha256)
    || !command.safeExtension?.trim()
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  return invokeRustCmd<LocalAssetDescriptor>('download_local_asset', { command })
}

export const deleteLocalAsset = (command: DeleteLocalAssetCommand): Promise<void> => {
  if (!command.userScope?.trim() || !command.deviceId?.trim() || !command.localAssetId?.trim()) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  return invokeRustCmd<void>('delete_local_asset', { command })
}

export const reconcileLocalAssets = (command: ReconcileLocalAssetsCommand): Promise<ReconcileLocalAssetsResult> => {
  if (!command.userScope?.trim() || !command.deviceId?.trim()) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }
  return invokeRustCmd<ReconcileLocalAssetsResult>('reconcile_local_assets', { command })
}

export interface LocalAssetUploadPutCommand {
  userScope: string
  deviceId: string
  localAssetId: string
  uploadUrl: string
  headers?: Record<string, string>
  expectedSize: number
  expectedSha256: string
}

export interface LocalAssetUploadPutReceipt {
  status: number
  bytesSent: number
  payloadSha256: string
}

export const localAssetUploadPut = (command: LocalAssetUploadPutCommand): Promise<LocalAssetUploadPutReceipt> => {
  if (
    !command.userScope?.trim() ||
    !command.deviceId?.trim() ||
    !command.localAssetId?.trim() ||
    !command.uploadUrl?.trim()
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  try {
    const parsedUrl = new URL(command.uploadUrl)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('LOCAL_ASSET_COMMAND_INVALID')
    }
  } catch {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  if (
    typeof command.expectedSize !== 'number' ||
    !Number.isFinite(command.expectedSize) ||
    !Number.isInteger(command.expectedSize) ||
    command.expectedSize < 0 ||
    command.expectedSize > MAX_LOCAL_ASSET_BYTES
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  if (!/^[a-f0-9]{64}$/i.test(command.expectedSha256)) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  const resolvedHeaders = command.headers ?? {}
  if (
    typeof resolvedHeaders !== 'object' ||
    resolvedHeaders === null ||
    Array.isArray(resolvedHeaders)
  ) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  const headerEntries = Object.entries(resolvedHeaders)
  if (headerEntries.length > 32) {
    throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  }

  for (const [key, value] of headerEntries) {
    if (!key || !/^[!#$%&'*+.^_`|~a-zA-Z0-9-]+$/.test(key)) {
      throw new Error('LOCAL_ASSET_COMMAND_INVALID')
    }
    if (typeof value !== 'string' || /[\r\n]/.test(value)) {
      throw new Error('LOCAL_ASSET_COMMAND_INVALID')
    }
  }

  return invokeRustCmd<LocalAssetUploadPutReceipt>('local_asset_upload_put', {
    command: {
      ...command,
      headers: resolvedHeaders
    }
  })
}

export const localAssetUploadCancel = (localAssetId: string): Promise<void> => {
  if (!localAssetId?.trim()) throw new Error('LOCAL_ASSET_COMMAND_INVALID')
  return invokeRustCmd<void>('local_asset_upload_cancel', { localAssetId: localAssetId.trim() })
}

export const awaitWithPeriodicCancel = async (
  task: Promise<unknown>,
  sendCancel: (isRetry: boolean) => Promise<unknown>,
  intervalMs = 25,
): Promise<void> => {
  let settled = false
  const observed = task.then(
    () => {
      settled = true
    },
    () => {
      settled = true
    },
  )
  await sendCancel(false).catch(() => undefined)
  let timer: ReturnType<typeof setInterval> | undefined
  if (!settled) {
    timer = setInterval(() => {
      if (!settled) {
        void sendCancel(true).catch(() => undefined)
      }
    }, intervalMs)
  }
  try {
    await observed
  } finally {
    settled = true
    if (timer !== undefined) {
      clearInterval(timer)
    }
  }
}

export const updateWindowTheme = async (isDark: boolean): Promise<void> => {
  try {
    await invokeRustCmd<void>('update_window_theme', { isDark })
  } catch {
    // 允许在非 Tauri 浏览器环境下优雅静默跳过
  }
}

export const isTauriEnvironment = (): boolean => {
  return typeof window !== 'undefined' && Boolean(
    ('__TAURI_INTERNALS__' in window && window.__TAURI_INTERNALS__)
    || ('__TAURI__' in window && window.__TAURI__),
  )
}

export const minimizeWindow = async (): Promise<void> => {
  try {
    await invokeRustCmd<void>('window_minimize')
  } catch {
    // 允许在非 Tauri 浏览器环境下优雅静默跳过
  }
}

export const toggleMaximizeWindow = async (): Promise<void> => {
  try {
    await invokeRustCmd<void>('window_toggle_maximize')
  } catch {
    // 允许在非 Tauri 浏览器环境下优雅静默跳过
  }
}

export const closeWindow = async (): Promise<void> => {
  try {
    await invokeRustCmd<void>('window_close')
  } catch {
    // 允许在非 Tauri 浏览器环境下优雅静默跳过
  }
}

export const isWindowMaximized = async (): Promise<boolean> => {
  try {
    return await invokeRustCmd<boolean>('window_is_maximized')
  } catch {
    return false
  }
}


