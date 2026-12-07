import { createHash } from 'node:crypto'

export class InMemoryLocalAssetAdapter {
  isPersistent = true
  storageType = 'native-tauri'
  blobs = new Map()

  async importAsset(args) {
    const ext = (args.safeExtension || args.originalName.split('.').pop() || 'bin')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '') || 'bin'
    let size = args.expectedSize ?? (args.file?.size ?? 0)
    let sha256 = args.expectedSha256 ?? '0'.repeat(64)

    if (args.file && (!args.expectedSha256 || args.expectedSize === undefined)) {
      const buffer = await args.file.arrayBuffer()
      const bytes = new Uint8Array(buffer)
      sha256 = createHash('sha256').update(bytes).digest('hex')
      size = bytes.byteLength
    }

    const descriptor = {
      localAssetId: args.localAssetId,
      safeExtension: ext,
      sizeBytes: size,
      sha256,
      absolutePath: `memory://test/${args.localAssetId}`,
    }
    this.blobs.set(args.localAssetId, { descriptor, blob: args.file })
    return descriptor
  }

  async resolveAsset(args) {
    const found = this.blobs.get(args.localAssetId)
    if (!found) {
      throw new Error('FILE_MISSING: Asset file missing from in-memory test storage')
    }
    return found.descriptor
  }

  async downloadAsset(args) {
    const descriptor = {
      localAssetId: args.localAssetId,
      safeExtension: args.safeExtension,
      sizeBytes: args.expectedSize,
      sha256: args.expectedSha256,
      absolutePath: `memory://test/${args.localAssetId}`,
    }
    this.blobs.set(args.localAssetId, { descriptor })
    return descriptor
  }

  async deleteAsset(args) {
    this.blobs.delete(args.localAssetId)
  }

  async reconcileAssets() {
    const files = [...this.blobs.values()].map(item => item.descriptor)
    return { removedStagingFiles: 0, quarantinedFiles: [], files }
  }

  async uploadAssetToRemote(args) {
    const found = this.blobs.get(args.localAssetId)
    if (!found || !found.blob) {
      throw new Error('FILE_MISSING: Asset file missing from in-memory test storage')
    }
    const res = await fetch(args.uploadUrl, {
      method: 'PUT',
      headers: args.headers,
      body: found.blob,
    })
    return {
      status: res.status,
      bytesSent: args.expectedSize,
      payloadSha256: args.expectedSha256,
    }
  }

  async readAssetBytes(args) {
    const found = this.blobs.get(args.localAssetId)
    if (!found || !found.blob) {
      throw new Error('FILE_MISSING: Asset file missing from in-memory test storage')
    }
    const buffer = await found.blob.arrayBuffer()
    const bytes = new Uint8Array(buffer)
    const computedSha = createHash('sha256').update(bytes).digest('hex')
    if (bytes.byteLength !== args.expectedSize) {
      throw new Error('LOCAL_ASSET_SIZE_MISMATCH')
    }
    if (computedSha.toLowerCase() !== args.expectedSha256.toLowerCase()) {
      throw new Error('LOCAL_ASSET_HASH_MISMATCH')
    }
    return {
      receipt: {
        localAssetId: args.localAssetId,
        safeExtension: found.descriptor.safeExtension,
        sizeBytes: bytes.byteLength,
        sha256: computedSha,
      },
      bytes,
    }
  }
}
