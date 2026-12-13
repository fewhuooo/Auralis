import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  return nextResolve(specifier, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const {
  importLocalAssetBytes,
  MAX_LOCAL_ASSET_BYTES,
} = await import('../src/api/tauri.ts')
const {
  TauriLocalAssetNativeAdapter,
} = await import('../src/services/localAssetService.ts')

function setupTauriInvokeMock(handler) {
  const previousWindow = globalThis.window
  const calls = []
  globalThis.window = {
    __TAURI_INTERNALS__: {
      invoke: async (cmd, args, options) => {
        calls.push({ cmd, args, options })
        return handler(cmd, args, options)
      },
    },
  }
  return {
    calls,
    restore() {
      globalThis.window = previousWindow
    },
  }
}

function decodeImportBytesFrame(frame) {
  assert.ok(frame instanceof Uint8Array, 'import_local_asset_bytes must send a raw Uint8Array frame')
  assert.ok(frame.byteLength >= 4, 'frame must include 4-byte header length')
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength)
  const headerLength = view.getUint32(0, false)
  assert.ok(headerLength > 0 && 4 + headerLength <= frame.byteLength, 'header length must fit in frame')
  const header = JSON.parse(new TextDecoder('utf-8').decode(frame.subarray(4, 4 + headerLength)))
  const content = frame.subarray(4 + headerLength)
  return { header, content }
}

test('importLocalAssetBytes sends raw binary envelope with metadata header and payload bytes', async () => {
  const payload = new Uint8Array([104, 101, 108, 108, 111])
  const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
    assert.equal(cmd, 'import_local_asset_bytes')
    const { header, content } = decodeImportBytesFrame(args)
    assert.equal(header.userScope, 'user-scope-1')
    assert.equal(header.deviceId, 'device-1')
    assert.equal(header.localAssetId, 'd3b07384-d113-4f4b-a2c3-4d64f0286812')
    assert.equal(header.safeExtension, 'pdf')
    assert.equal(header.expectedSize, 5)
    assert.equal(header.expectedSha256, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
    assert.deepEqual(Array.from(content), [104, 101, 108, 108, 111])
    return {
      localAssetId: header.localAssetId,
      safeExtension: 'pdf',
      sizeBytes: 5,
      sha256: header.expectedSha256,
      absolutePath: 'C:/assets/user-scope-1/device-1/d3b07384-d113-4f4b-a2c3-4d64f0286812/content.pdf',
    }
  })

  try {
    const result = await importLocalAssetBytes({
      userScope: 'user-scope-1',
      deviceId: 'device-1',
      localAssetId: 'd3b07384-d113-4f4b-a2c3-4d64f0286812',
      safeExtension: 'pdf',
      expectedSize: 5,
      expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      content: payload,
    })

    assert.equal(result.sizeBytes, 5)
    assert.equal(result.safeExtension, 'pdf')
    assert.equal(tauriMock.calls.length, 1)
  } finally {
    tauriMock.restore()
  }
})

test('importLocalAssetBytes enforces 50MB limit and validates invalid commands', async () => {
  await assert.rejects(
    async () => {
      await importLocalAssetBytes({
        userScope: 'user-1',
        deviceId: 'dev-1',
        localAssetId: 'id-1',
        safeExtension: 'bin',
        expectedSize: MAX_LOCAL_ASSET_BYTES + 1,
        expectedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        content: new Uint8Array(),
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )

  await assert.rejects(
    async () => {
      await importLocalAssetBytes({
        userScope: '',
        deviceId: 'dev-1',
        localAssetId: 'id-1',
        safeExtension: 'bin',
        expectedSize: 10,
        expectedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        content: new Uint8Array([1]),
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )

  await assert.rejects(
    async () => {
      await importLocalAssetBytes({
        userScope: 'user-1',
        deviceId: 'dev-1',
        localAssetId: 'id-1',
        safeExtension: 'bin',
        expectedSize: 1,
        expectedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        content: [1],
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )
})

test('TauriLocalAssetNativeAdapter.importAsset sends raw binary Uint8Array frame to import_local_asset_bytes', async () => {
  const contentStr = 'Hello Auralis Native File Bytes'
  const encoder = new TextEncoder()
  const bytes = encoder.encode(contentStr)
  const file = new File([bytes], 'lecture.pdf', { type: 'application/pdf' })

  const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
    assert.equal(cmd, 'import_local_asset_bytes')
    const { header, content } = decodeImportBytesFrame(args)
    assert.equal(header.userScope, 'user-x')
    assert.equal(header.deviceId, 'dev-y')
    assert.equal(header.localAssetId, '7e452a81-22e6-42d4-8d49-43c2c77d5a57')
    assert.equal(header.safeExtension, 'pdf')
    assert.equal(header.expectedSize, bytes.length)
    assert.deepEqual(content, bytes)
    // Verify SHA-256
    const expectedHash = Buffer.from(await crypto.subtle.digest('SHA-256', bytes)).toString('hex')
    assert.equal(header.expectedSha256, expectedHash)

    return {
      localAssetId: header.localAssetId,
      safeExtension: 'pdf',
      sizeBytes: bytes.length,
      sha256: expectedHash,
      absolutePath: `C:/AppData/assets/user-x/dev-y/${header.localAssetId}/content.pdf`,
    }
  })

  try {
    const adapter = new TauriLocalAssetNativeAdapter()
    const descriptor = await adapter.importAsset({
      userId: 'user-x',
      serverDeviceId: 'dev-y',
      localAssetId: '7e452a81-22e6-42d4-8d49-43c2c77d5a57',
      file,
      originalName: file.name,
      mimeType: file.type,
    })

    assert.equal(descriptor.sizeBytes, bytes.length)
    assert.equal(descriptor.safeExtension, 'pdf')
    assert.equal(tauriMock.calls.length, 1)
  } finally {
    tauriMock.restore()
  }
})

test('TauriLocalAssetNativeAdapter rejects files over 50MB before IPC', async () => {
  const largeFile = {
    name: 'oversized.pdf',
    type: 'application/pdf',
    size: MAX_LOCAL_ASSET_BYTES + 1,
    arrayBuffer: async () => new ArrayBuffer(MAX_LOCAL_ASSET_BYTES + 1),
  }

  const adapter = new TauriLocalAssetNativeAdapter()
  await assert.rejects(
    async () => {
      await adapter.importAsset({
        userId: 'user-x',
        serverDeviceId: 'dev-y',
        localAssetId: '7e452a81-22e6-42d4-8d49-43c2c77d5a57',
        file: largeFile,
        originalName: largeFile.name,
        mimeType: largeFile.type,
      })
    },
    /LOCAL_ASSET_SIZE_LIMIT/
  )
})

test('localAssetUploadPut validates exact Rust command and strictly checks parameters', async () => {
  const { localAssetUploadPut, MAX_LOCAL_ASSET_BYTES } = await import('../src/api/tauri.ts')
  const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
    assert.equal(cmd, 'local_asset_upload_put')
    assert.ok(args.command)
    assert.equal(args.command.userScope, 'u1')
    assert.equal(args.command.deviceId, 'd1')
    assert.equal(args.command.localAssetId, 'asset-1')
    assert.equal(args.command.uploadUrl, 'http://upload')
    assert.equal(args.command.expectedSize, 100)
    assert.equal(args.command.expectedSha256, '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824')
    assert.deepEqual(args.command.headers, {})
    return { status: 200, bytesSent: 100, payloadSha256: args.command.expectedSha256 }
  })
  try {
    const result = await localAssetUploadPut({
      userScope: 'u1',
      deviceId: 'd1',
      localAssetId: 'asset-1',
      uploadUrl: 'http://upload',
      expectedSize: 100,
      expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
    })
    assert.equal(result.status, 200)
    assert.equal(result.bytesSent, 100)
  } finally {
    tauriMock.restore()
  }

  // Reject ftp protocol
  await assert.rejects(
    async () => {
      await localAssetUploadPut({
        userScope: 'u1', deviceId: 'd1', localAssetId: 'asset-1',
        uploadUrl: 'ftp://upload',
        expectedSize: 100,
        expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )

  // Reject oversize
  await assert.rejects(
    async () => {
      await localAssetUploadPut({
        userScope: 'u1', deviceId: 'd1', localAssetId: 'asset-1',
        uploadUrl: 'https://upload',
        expectedSize: MAX_LOCAL_ASSET_BYTES + 1,
        expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )

  // Reject CRLF header
  await assert.rejects(
    async () => {
      await localAssetUploadPut({
        userScope: 'u1', deviceId: 'd1', localAssetId: 'asset-1',
        uploadUrl: 'https://upload',
        headers: { 'X-Custom': 'val\r\n' },
        expectedSize: 100,
        expectedSha256: '2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824',
      })
    },
    /LOCAL_ASSET_COMMAND_INVALID/
  )
})
