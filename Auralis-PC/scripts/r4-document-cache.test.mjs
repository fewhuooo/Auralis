import assert from 'node:assert/strict'
import test from 'node:test'
import {
  documentCacheDelete,
  documentPackageAbort,
  documentPackageAppend,
  documentPackageBegin,
  documentPackageFinish,
  isDocumentCacheReceiptV1,
} from '../src/api/tauri.ts'

function withMockInvoke(handler) {
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const calls = []
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      __TAURI_INTERNALS__: {
        invoke: async (command, args) => {
          calls.push({ command, args })
          return handler(command, args)
        },
      },
    },
  })
  return {
    calls,
    restore() {
      if (prevWindow) Object.defineProperty(globalThis, 'window', prevWindow)
      else delete globalThis.window
    },
  }
}

const shaA = 'a'.repeat(64)
const shaB = 'b'.repeat(64)
const shaC = 'c'.repeat(64)

const validHeader = {
  schemaVersion: 1,
  payloadFormat: 'parsed-document-v1',
  userId: 'user-1',
  serverDeviceId: 'dev-1',
  sourceId: 'src-1',
  jobId: 'job-1',
  ingestionRevision: 'rev-1',
  sourceAssetSha256: shaA,
  parserId: 'pdf-parser',
  parserVersion: '1.0.0',
  normalizationVersion: '1',
  ocrModelVersion: null,
}

const validReceipt = {
  cacheId: 'cache-1',
  envelopeVersion: 1,
  chunkCount: 2,
  encryptedBytes: 512,
  plainTextSha256: shaB,
  payloadSha256: shaC,
  payloadBytes: 420,
  payloadFormat: 'parsed-document-v1',
  sourceAssetSha256: shaA,
  parserId: 'pdf-parser',
  parserVersion: '1.0.0',
  normalizationVersion: '1',
  ocrModelVersion: null,
}

test('document cache packaging commands forward valid bounded payloads through Rust IPC', async () => {
  const mock = withMockInvoke((command) => {
    if (command === 'document_package_begin') return 'pkg-1'
    if (command === 'document_package_finish') return validReceipt
    return undefined
  })

  try {
    const packageId = await documentPackageBegin(validHeader)
    assert.equal(packageId, 'pkg-1')

    const block = { ordinal: 0, kind: 'paragraph', text: 'First paragraph', pageNumber: 1 }
    await documentPackageAppend(packageId, block)
    const receipt = await documentPackageFinish(packageId)
    assert.deepEqual(receipt, validReceipt)
    assert.equal(isDocumentCacheReceiptV1(receipt), true)

    await documentPackageAbort(packageId)
    await documentCacheDelete('cache-1')

    assert.deepEqual(
      mock.calls.map((entry) => entry.command),
      [
        'document_package_begin',
        'document_package_append',
        'document_package_finish',
        'document_package_abort',
        'document_cache_delete',
      ],
    )
    assert.deepEqual(mock.calls[0].args, { header: validHeader })
    assert.deepEqual(mock.calls[1].args, { packageId: 'pkg-1', block })
    assert.deepEqual(mock.calls[2].args, { packageId: 'pkg-1' })
    assert.deepEqual(mock.calls[3].args, { packageId: 'pkg-1' })
    assert.deepEqual(mock.calls[4].args, { cacheId: 'cache-1' })
  } finally {
    mock.restore()
  }
})

test('document package helpers reject invalid headers, blocks, and malformed v1 receipts before IPC', async () => {
  const mock = withMockInvoke(() => {
    throw new Error('invoke must not be called for invalid document package payloads')
  })

  try {
    assert.throws(() => documentPackageBegin({ ...validHeader, schemaVersion: 2 }), /DOCUMENT_PACKAGE_HEADER_INVALID/)
    assert.throws(() => documentPackageBegin({ ...validHeader, payloadFormat: 'legacy' }), /DOCUMENT_PACKAGE_HEADER_INVALID/)
    assert.throws(() => documentPackageBegin({ ...validHeader, sourceAssetSha256: 'NOT_HEX' }), /DOCUMENT_PACKAGE_HEADER_INVALID/)
    assert.throws(() => documentPackageBegin({ ...validHeader, parserId: 'x'.repeat(201) }), /DOCUMENT_PACKAGE_HEADER_INVALID/)
    assert.throws(() => documentPackageBegin({ ...validHeader, ocrModelVersion: '   ' }), /DOCUMENT_PACKAGE_HEADER_INVALID/)

    assert.throws(() => documentPackageAppend('', { ordinal: 0, kind: 'paragraph', text: 'ok' }), /DOCUMENT_PACKAGE_BLOCK_INVALID/)
    assert.throws(() => documentPackageAppend('pkg-1', { ordinal: -1, kind: 'paragraph', text: 'ok' }), /DOCUMENT_PACKAGE_BLOCK_INVALID/)
    assert.throws(() => documentPackageAppend('pkg-1', { ordinal: 0, kind: 'paragraph', text: '   ' }), /DOCUMENT_PACKAGE_BLOCK_INVALID/)
    assert.throws(() => documentPackageAppend('pkg-1', { ordinal: 0, kind: 'paragraph', text: 'a'.repeat(100_001) }), /DOCUMENT_PACKAGE_BLOCK_INVALID/)

    assert.throws(() => documentPackageFinish('   '), /DOCUMENT_PACKAGE_ID_INVALID/)
    assert.throws(() => documentPackageAbort('   '), /DOCUMENT_PACKAGE_ID_INVALID/)
    assert.throws(() => documentCacheDelete('   '), /CACHE_ID_INVALID/)

    assert.equal(isDocumentCacheReceiptV1({ ...validReceipt, envelopeVersion: 2 }), false)
    assert.equal(isDocumentCacheReceiptV1({ ...validReceipt, payloadFormat: 'v0' }), false)
    assert.equal(isDocumentCacheReceiptV1({ ...validReceipt, chunkCount: 0 }), false)
    assert.equal(isDocumentCacheReceiptV1({ ...validReceipt, payloadBytes: 0 }), false)
    assert.equal(isDocumentCacheReceiptV1({ ...validReceipt, payloadSha256: 'short' }), false)

    assert.equal(mock.calls.length, 0)
  } finally {
    mock.restore()
  }
})
