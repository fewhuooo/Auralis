import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'
import { createTestSqlDatabase } from './helpers/sqliteTestAdapter.mjs'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const root = '${srcRootUrl}';
    const subPath = specifier.slice(2);
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts';
    return nextResolve(new URL(withExt, root).href, context);
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL && !specifier.endsWith('.ts') && !specifier.endsWith('.js') && !specifier.endsWith('.mjs') && !specifier.endsWith('.json')) {
    try {
      return await nextResolve(new URL(specifier + '.ts', context.parentURL).href, context);
    } catch {}
  }
  return nextResolve(specifier, context);
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { LocalAssetRepository, computeLocalAssetRelativePath } = await import('../src/services/localAssetRepository.ts')
const { InMemoryLocalAssetAdapter } = await import('./helpers/inMemoryLocalAssetAdapter.mjs')
const localAssetServiceModule = await import('../src/services/localAssetService.ts')
const {
  LocalAssetService,
  TauriLocalAssetNativeAdapter,
} = localAssetServiceModule

const sampleSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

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

test('offline import validates exact Rust payload (serde camelCase) and establishes ready local asset with descriptor', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    const filesOnDisk = new Map()
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        // Assert exact Rust serde camelCase payload shape
        assert.ok(args.command, 'import_local_asset must wrap in command')
        assert.equal(args.command.userScope, 'user-a', 'userId must map to userScope')
        assert.equal(args.command.deviceId, 'device-1', 'serverDeviceId must map to deviceId')
        assert.ok(args.command.localAssetId)
        assert.equal(args.command.sourcePath, 'C:/Users/User/Documents/sample.pdf')
        assert.equal(args.command.safeExtension, 'pdf')
        assert.equal(args.command.expectedSize, 1024)
        assert.equal(args.command.expectedSha256, sampleSha)

        const descriptor = {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.pdf`,
        }
        filesOnDisk.set(args.command.localAssetId, descriptor)
        return descriptor
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter })

      // Guard against any network calls
      let httpCallCount = 0
      const originalFetch = globalThis.fetch
      globalThis.fetch = async () => {
        httpCallCount += 1
        throw new Error('HTTP should not be called during offline import')
      }

      try {
        const handle = await service.importAsset({
          sourcePath: 'C:/Users/User/Documents/sample.pdf',
          originalName: 'sample.pdf',
          mimeType: 'application/pdf',
          expectedSize: 1024,
          expectedSha256: sampleSha,
          sourceDraft: {
            subjectId: 'subject-10',
            title: 'Sample Subject Document',
          },
        })

        assert.equal(httpCallCount, 0, 'No HTTP requests must be initiated during offline import')
        assert.ok(handle.localAssetId)
        assert.equal(handle.state, 'READY_LOCAL')
        assert.equal(handle.isPersistent, true)
        assert.equal(handle.storageType, 'native-tauri')

        // Validate descriptor: must NOT have nonexistent relativePath
        assert.equal('relativePath' in handle.descriptor, false, 'Descriptor must not declare relativePath')
        assert.equal(handle.descriptor.localAssetId, handle.localAssetId)
        assert.equal(handle.descriptor.safeExtension, 'pdf')
        assert.equal(handle.descriptor.sizeBytes, 1024)
        assert.equal(handle.descriptor.sha256, sampleSha)
        assert.ok(handle.descriptor.absolutePath.includes('content.pdf'))

        // Verify SQLite persisted computed relative_path and NEVER absolutePath
        const assetRow = await repository.getAssetFile(handle.localAssetId)
        assert.ok(assetRow)
        assert.equal(assetRow.state, 'READY_LOCAL')
        assert.equal(assetRow.relativePath, `assets/user-a/device-1/${handle.localAssetId}/content.pdf`)
        assert.equal('absolutePath' in assetRow, false, 'SQLite record must never persist absolutePath')

        // Verify raw SQL row has no absolute_path column
        const rawRow = sqlite.raw
          .prepare('SELECT * FROM local_asset_files WHERE user_id = ? AND device_id = ? AND local_asset_id = ?')
          .get('user-a', 'device-1', handle.localAssetId)
        assert.equal(rawRow.relative_path, `assets/user-a/device-1/${handle.localAssetId}/content.pdf`)
        assert.equal(rawRow.absolute_path, undefined)

        // Verify draft and sync job were created
        const drafts = await repository.listSourceDrafts({ localAssetId: handle.localAssetId })
        assert.equal(drafts.length, 1)
        assert.equal(drafts[0].subjectId, 'subject-10')

        const syncJob = await repository.getActiveSyncJobForAsset(handle.localAssetId)
        assert.ok(syncJob)
        assert.equal(syncJob.phase, 'PENDING')
      } finally {
        globalThis.fetch = originalFetch
      }
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('native import requires sourcePath, expectedSize, expectedSha256, and safeExtension before calling native', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    let tauriInvoked = false
    const tauriMock = setupTauriInvokeMock(async () => {
      tauriInvoked = true
      throw new Error('Should not be reached')
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter })

      // Missing sourcePath
      await assert.rejects(
        () => service.importAsset({
          originalName: 'file.pdf',
          mimeType: 'application/pdf',
          expectedSize: 500,
          expectedSha256: sampleSha,
        }),
        /LOCAL_ASSET_IMPORT_PRECONDITIONS_MISSING/
      )

      // Missing expectedSize
      await assert.rejects(
        () => service.importAsset({
          sourcePath: 'C:/docs/file.pdf',
          originalName: 'file.pdf',
          mimeType: 'application/pdf',
          expectedSha256: sampleSha,
        }),
        /LOCAL_ASSET_IMPORT_PRECONDITIONS_MISSING/
      )

      // Missing expectedSha256
      await assert.rejects(
        () => service.importAsset({
          sourcePath: 'C:/docs/file.pdf',
          originalName: 'file.pdf',
          mimeType: 'application/pdf',
          expectedSize: 500,
        }),
        /LOCAL_ASSET_IMPORT_PRECONDITIONS_MISSING/
      )

      assert.equal(tauriInvoked, false, 'Native command must not be invoked when preconditions are missing')
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('LocalAssetService defaults to TauriLocalAssetNativeAdapter without browser fallback and validates native preconditions', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    assert.equal('TransientBrowserAssetAdapter' in localAssetServiceModule, false)
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })
    const service = new LocalAssetService(repository)

    await assert.rejects(
      () => service.importAsset({
        originalName: 'lecture.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 500,
        sha256: sampleSha,
      }),
      /LOCAL_ASSET_IMPORT_PRECONDITIONS_MISSING/,
    )
  } finally {
    sqlite.close()
  }
})

test('resolve local asset checks native disk presence with exact payload and marks CORRUPT when native throws FILE_MISSING', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    const filesOnDisk = new Map()
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        const descriptor = {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.pdf`,
        }
        filesOnDisk.set(args.command.localAssetId, descriptor)
        return descriptor
      }

      if (cmd === 'resolve_local_asset') {
        // Assert exact Rust serde camelCase payload shape
        assert.ok(args.command)
        assert.equal(args.command.userScope, 'user-a')
        assert.equal(args.command.deviceId, 'device-1')
        assert.ok(args.command.localAssetId)
        assert.equal(args.command.expectedSize, 1024)
        assert.equal(args.command.expectedSha256, sampleSha)

        const found = filesOnDisk.get(args.command.localAssetId)
        if (!found) {
          // Native throws FILE_MISSING rather than returning null
          throw new Error('FILE_MISSING: The specified file could not be found')
        }
        return found
      }

      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter })

      const handle = await service.importAsset({
        sourcePath: 'C:/docs/file.pdf',
        originalName: 'file.pdf',
        mimeType: 'application/pdf',
        expectedSize: 1024,
        expectedSha256: sampleSha,
      })

      // 1. Resolve existing asset -> succeeds
      const resolved = await service.resolveLocalAsset({ localAssetId: handle.localAssetId })
      assert.ok(resolved)
      assert.equal(resolved.localAssetId, handle.localAssetId)
      assert.equal(resolved.state, 'READY_LOCAL')
      assert.equal('relativePath' in resolved.descriptor, false)

      // 2. Resolve unknown asset (not in DB) -> returns null without calling native
      assert.equal(await service.resolveLocalAsset({ localAssetId: 'unknown-id' }), null)

      // 3. Delete file in mock disk to simulate missing on disk
      filesOnDisk.delete(handle.localAssetId)

      // Resolving missing file catches FILE_MISSING and transitions state to CORRUPT in repository
      const corruptHandle = await service.resolveLocalAsset({ localAssetId: handle.localAssetId })
      assert.ok(corruptHandle)
      assert.equal(corruptHandle.state, 'CORRUPT')
      assert.equal(corruptHandle.descriptor.absolutePath, '')

      const dbRecord = await repository.getAssetFile(handle.localAssetId)
      assert.equal(dbRecord?.state, 'CORRUPT')
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('delete unreferenced asset verifies void return and exact payload, blocked when references exist', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    const filesOnDisk = new Map()
    const deletedInvocations = []
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        const descriptor = {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.pdf`,
        }
        filesOnDisk.set(args.command.localAssetId, descriptor)
        return descriptor
      }

      if (cmd === 'delete_local_asset') {
        // Assert exact Rust serde camelCase payload shape
        assert.ok(args.command)
        assert.equal(args.command.userScope, 'user-a')
        assert.equal(args.command.deviceId, 'device-1')
        assert.ok(args.command.localAssetId)
        deletedInvocations.push(args.command.localAssetId)
        filesOnDisk.delete(args.command.localAssetId)
        // Returns void!
        return undefined
      }

      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter })

      const handle = await service.importAsset({
        sourcePath: 'C:/docs/delete-test.pdf',
        originalName: 'delete-test.pdf',
        mimeType: 'application/pdf',
        expectedSize: 1024,
        expectedSha256: sampleSha,
        sourceDraft: {
          subjectId: 'sub-1',
          title: 'Draft 1',
        },
      })

      // Active draft references this asset -> deletion refused
      await assert.rejects(
        () => service.deleteUnreferencedAsset(handle.localAssetId),
        /ASSET_HAS_ACTIVE_REFERENCES/
      )
      assert.equal(deletedInvocations.includes(handle.localAssetId), false)

      // Remove draft reference
      const drafts = await repository.listSourceDrafts({ localAssetId: handle.localAssetId })
      await repository.deleteSourceDraft(drafts[0].localSourceId)

      // Now deletion succeeds and native delete returns void
      const result = await service.deleteUnreferencedAsset(handle.localAssetId)
      assert.equal(result.deleted, true)
      assert.ok(deletedInvocations.includes(handle.localAssetId))

      // Record removed from repository
      assert.equal(await repository.getAssetFile(handle.localAssetId), null)
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('last-reference deletion preserves the managed file until every Source tombstone is synced', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-refs', 'device-refs', { sql: sqlite })
    const adapter = new InMemoryLocalAssetAdapter()
    const service = new LocalAssetService(repository, { nativeAdapter: adapter })
    const handle = await service.importAsset({
      localAssetId: 'asset-shared-refs',
      file: new File(['shared'], 'shared.pdf', { type: 'application/pdf' }),
      originalName: 'shared.pdf',
      mimeType: 'application/pdf',
    })
    const sourcePayload = JSON.stringify({ id: 'source-1', assetId: handle.localAssetId })
    const sourcePayload2 = JSON.stringify({ id: 'source-2', assetId: handle.localAssetId })
    await sqlite.execute(
      `INSERT INTO sources (user_id, source_id, asset_id, version, deleted_at, sync_status, payload)
       VALUES (?, ?, ?, 0, NULL, 'synced', ?)`,
      ['user-refs', 'source-1', handle.localAssetId, sourcePayload],
    )
    await sqlite.execute(
      `INSERT INTO sources (user_id, source_id, asset_id, version, deleted_at, sync_status, payload)
       VALUES (?, ?, ?, 0, NULL, 'synced', ?)`,
      ['user-refs', 'source-2', handle.localAssetId, sourcePayload2],
    )

    await assert.rejects(() => service.deleteUnreferencedAsset(handle.localAssetId), /ASSET_HAS_ACTIVE_REFERENCES/)
    assert.ok(await service.resolveLocalAsset({ localAssetId: handle.localAssetId }))

    await sqlite.execute(
      `UPDATE sources SET deleted_at = ?, sync_status = 'pending' WHERE user_id = ? AND source_id = ?`,
      [new Date().toISOString(), 'user-refs', 'source-1'],
    )
    await assert.rejects(() => service.deleteUnreferencedAsset(handle.localAssetId), /ASSET_HAS_ACTIVE_REFERENCES/)

    await sqlite.execute(
      `UPDATE sources SET sync_status = 'synced' WHERE user_id = ? AND source_id = ?`,
      ['user-refs', 'source-1'],
    )
    await assert.rejects(() => service.deleteUnreferencedAsset(handle.localAssetId), /ASSET_HAS_ACTIVE_REFERENCES/)

    await sqlite.execute(
      `UPDATE sources SET deleted_at = ?, sync_status = 'synced' WHERE user_id = ? AND source_id = ?`,
      [new Date().toISOString(), 'user-refs', 'source-2'],
    )
    const result = await service.deleteUnreferencedAsset(handle.localAssetId)
    assert.equal(result.deleted, true)
    assert.equal(await repository.getAssetFile(handle.localAssetId), null)
  } finally {
    sqlite.close()
  }
})

test('startup reconciliation retries a crash-window DELETING row idempotently', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-crash', 'device-crash', { sql: sqlite })
    const adapter = new InMemoryLocalAssetAdapter()
    const originalDelete = adapter.deleteAsset.bind(adapter)
    let failDelete = true
    adapter.deleteAsset = async (args) => {
      if (failDelete) throw new Error('LOCAL_ASSET_BUSY')
      await originalDelete(args)
    }
    const service = new LocalAssetService(repository, { nativeAdapter: adapter })
    const handle = await service.importAsset({
      localAssetId: 'asset-crash-window',
      file: new File(['crash-window'], 'crash.pdf', { type: 'application/pdf' }),
      originalName: 'crash.pdf',
      mimeType: 'application/pdf',
    })

    await assert.rejects(() => service.deleteUnreferencedAsset(handle.localAssetId), /LOCAL_ASSET_BUSY/)
    assert.equal((await repository.getAssetFile(handle.localAssetId))?.state, 'DELETING')

    failDelete = false
    const report = await service.reconcileLocalAssets()
    assert.deepEqual(report.markedCorrupt, [])
    assert.equal(await repository.getAssetFile(handle.localAssetId), null)
  } finally {
    sqlite.close()
  }
})

test('owner lifecycle lock serializes concurrent new Source reference versus last-reference delete', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-race', 'device-race', { sql: sqlite })
    const adapter = new InMemoryLocalAssetAdapter()
    const service = new LocalAssetService(repository, { nativeAdapter: adapter })
    const handle = await service.importAsset({
      localAssetId: 'asset-race-last-ref',
      file: new File(['race'], 'race.pdf', { type: 'application/pdf' }),
      originalName: 'race.pdf',
      mimeType: 'application/pdf',
    })

    const results = await Promise.allSettled([
      service.deleteUnreferencedAsset(handle.localAssetId),
      repository.createSourceDraft({
        localSourceId: 'source-race',
        localAssetId: handle.localAssetId,
        subjectId: 'subject-race',
        title: 'Race',
        localContentRevision: 'revision-race',
      }),
    ])
    const draft = await repository.getSourceDraft('source-race')
    const asset = await repository.getAssetFile(handle.localAssetId)
    // The lock permits exactly one safe outcome: a successful new reference
    // keeps the Asset, or deletion wins and the reference is rejected.
    assert.ok(!draft || asset, 'a committed Source draft must never outlive its Asset')
    assert.ok(results.some((result) => result.status === 'fulfilled'))
  } finally {
    sqlite.close()
  }
})

test('downloadRemoteAsset verifies exact Rust download payload and return descriptor', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'download_local_asset') {
        assert.ok(args.command)
        assert.equal(args.command.userScope, 'user-a')
        assert.equal(args.command.deviceId, 'device-1')
        assert.equal(args.command.localAssetId, 'asset-dl-1')
        assert.equal(args.command.remoteUrl, 'https://cdn.example.com/asset.pdf')
        assert.equal(args.command.expectedSize, 2048)
        assert.equal(args.command.expectedSha256, sampleSha)
        assert.equal(args.command.safeExtension, 'pdf')

        return {
          localAssetId: 'asset-dl-1',
          safeExtension: 'pdf',
          sizeBytes: 2048,
          sha256: sampleSha,
          absolutePath: 'C:/AppData/assets/user-a/device-1/asset-dl-1/content.pdf',
        }
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter })

      const handle = await service.downloadRemoteAsset(
        'asset-dl-1',
        'https://cdn.example.com/asset.pdf',
        2048,
        sampleSha,
        'my-doc.pdf',
        'application/pdf',
      )

      assert.equal(handle.localAssetId, 'asset-dl-1')
      assert.equal(handle.state, 'SYNCED')
      assert.equal('relativePath' in handle.descriptor, false)
      assert.equal(handle.descriptor.sizeBytes, 2048)

      const dbRecord = await repository.getAssetFile('asset-dl-1')
      assert.ok(dbRecord)
      assert.equal(dbRecord.state, 'SYNCED')
      assert.equal(dbRecord.relativePath, 'assets/user-a/device-1/asset-dl-1/content.pdf')
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('reconciliation sends exact scope payload and TS compares returned files with DB records', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-a', 'device-1', { sql: sqlite })

    const filesOnDisk = new Map()
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        const descriptor = {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.pdf`,
        }
        filesOnDisk.set(args.command.localAssetId, descriptor)
        return descriptor
      }

      if (cmd === 'reconcile_local_assets') {
        // Assert exact Rust payload: { command: { userScope, deviceId } }
        assert.ok(args.command)
        assert.equal(args.command.userScope, 'user-a')
        assert.equal(args.command.deviceId, 'device-1')
        assert.deepEqual(args.command.knownLocalAssetIds.sort(), ['asset-h1', 'asset-h2'])

        // Return { removedStagingFiles, quarantinedFiles, files: LocalAssetDescriptor[] }
        return {
          removedStagingFiles: 3,
          quarantinedFiles: ['orphan-on-disk-1'],
          files: [
            // Only h1 is present, h2 is missing from disk, and orphan-1 is on disk but not in DB
            filesOnDisk.get('asset-h1'),
            {
              localAssetId: 'orphan-on-disk-1',
              safeExtension: 'pdf',
              sizeBytes: 512,
              sha256: sampleSha,
              absolutePath: 'C:/AppData/assets/user-a/device-1/orphan-on-disk-1/content.pdf',
            },
          ].filter(Boolean),
        }
      }

      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const nativeAdapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, { nativeAdapter, idFactory: (() => {
        let i = 1
        return () => `asset-h${i++}`
      })() })

      const h1 = await service.importAsset({
        sourcePath: 'C:/1.pdf',
        originalName: '1.pdf',
        mimeType: 'application/pdf',
        expectedSize: 1024,
        expectedSha256: sampleSha,
      })
      const h2 = await service.importAsset({
        sourcePath: 'C:/2.pdf',
        originalName: '2.pdf',
        mimeType: 'application/pdf',
        expectedSize: 1024,
        expectedSha256: sampleSha,
      })

      // In mock, filesOnDisk has h1 and h2, but reconcile_local_assets returns files: [h1, orphan-on-disk-1]
      const report = await service.reconcileLocalAssets()

      // TS compares returned files with DB records
      assert.ok(report.verified.includes(h1.localAssetId), 'h1 present in returned files must be verified')
      assert.ok(report.markedCorrupt.includes(h2.localAssetId), 'h2 missing from returned files must be marked corrupt')
      assert.equal(report.removedStagingFiles, 3)
      assert.ok(report.orphansIdentified.some((o) => o.includes('orphan-on-disk-1')))

      // DB record for h2 is transitioned to CORRUPT in SQLite
      const rec2 = await repository.getAssetFile(h2.localAssetId)
      assert.equal(rec2?.state, 'CORRUPT')
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('readAssetFile resolves local and server Asset identities without exposing a managed path', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-read', 'device-read', { sql: sqlite })
    const adapter = new InMemoryLocalAssetAdapter()
    const service = new LocalAssetService(repository, { nativeAdapter: adapter })
    const source = new File(['local-first bytes'], 'lecture.pdf', { type: 'application/pdf' })

    const handle = await service.importAsset({
      file: source,
      originalName: source.name,
      mimeType: source.type,
    })
    const serverAssetId = 'server-read-asset-1'
    await repository.mapServerAssetId(handle.localAssetId, serverAssetId)

    const resolved = await service.readAssetFile({ serverAssetId })
    assert.ok(resolved)
    assert.equal(resolved.file.name, 'lecture.pdf')
    assert.equal(resolved.file.type, 'application/pdf')
    assert.equal(await resolved.file.text(), 'local-first bytes')
    assert.equal('absolutePath' in resolved, false)
    assert.equal('absolutePath' in resolved.file, false)
    assert.equal(await service.readAssetFile({ localAssetId: 'missing-local-asset' }), null)
  } finally {
    sqlite.close()
  }
})

test('purgeNativeAssetsForReset deletes every asset id and continues on individual native errors', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repository = new LocalAssetRepository('user-purge', 'device-purge', { sql: sqlite })
    const deleted = []
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'delete_local_asset') {
        const id = args.command.localAssetId
        deleted.push(id)
        if (id === 'asset-fail') throw new Error('IO_BUSY')
        return undefined
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })
    try {
      const service = new LocalAssetService(repository, { nativeAdapter: new TauriLocalAssetNativeAdapter() })
      await service.purgeNativeAssetsForReset(['asset-1', 'asset-fail', 'asset-2'])
      assert.deepEqual(deleted, ['asset-1', 'asset-fail', 'asset-2'])
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('releaseLocalAssetSyncQueueAndWait cancels active Tauri upload and awaits processing exit before resolving (A11)', async () => {
  const {
    getOrCreateLocalAssetSyncQueue,
    releaseLocalAssetSyncQueueAndWait,
  } = await import('../src/services/localAssetSyncQueue.ts')
  const { LocalSourceDraftService } = await import('../src/services/localSourceDraftService.ts')
  const { LocalRepository } = await import('../src/services/localRepository.ts')

  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'user-queue-wait'
    const serverDeviceId = 'dev-queue-wait'
    const repository = new LocalAssetRepository(userId, serverDeviceId, { sql: sqlite })
    const localRepo = new LocalRepository(userId, serverDeviceId, { sql: sqlite })
    const draftService = new LocalSourceDraftService(repository, localRepo)

    let uploadStarted
    let releaseUpload
    const waitUploadStarted = new Promise((resolve) => { uploadStarted = resolve })
    const uploadBlocked = new Promise((_, reject) => {
      releaseUpload = () => reject(new Error('LOCAL_ASSET_UPLOAD_CANCELLED'))
    })
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'local_asset_upload_cancel' && args?.localAssetId === 'la-active-1') {
        releaseUpload()
        return undefined
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      await repository.createAssetFile({
        localAssetId: 'la-active-1',
        originalName: 'notes.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 128,
        sha256: sampleSha,
        state: 'READY_LOCAL',
      })
      await repository.enqueueSyncJob('la-active-1')

      let uploadExited = false
      const assetService = new LocalAssetService(repository, { nativeAdapter: new InMemoryLocalAssetAdapter() })
      assetService.uploadAssetToRemote = async () => {
        uploadStarted()
        try {
          await uploadBlocked
        } finally {
          await new Promise((resolve) => setTimeout(resolve, 15))
          uploadExited = true
        }
      }

      const queue = await getOrCreateLocalAssetSyncQueue({
        assetRepository: repository,
        assetService,
        draftService,
        api: {
          async createUploadIntent() {
            return { assetId: 'srv-asset-1', uploadStatus: 'UPLOADING', uploadUrl: 'https://storage.example/up', headers: {} }
          },
          async uploadToObjectStorage() {},
          async completeUpload() { return {} },
        },
        wakeOnOnline: false,
      })

      const processingPromise = queue.processQueue()
      await waitUploadStarted
      await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId)
      assert.equal(uploadExited, true, 'releaseLocalAssetSyncQueueAndWait must await upload completion/unwind')
      assert.ok(tauriMock.calls.some((c) => c.cmd === 'local_asset_upload_cancel' && c.args.localAssetId === 'la-active-1'))
      await processingPromise
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('LocalAssetSyncQueue.disposeAndWait retries local_asset_upload_cancel when first cancel precedes PUT registration (A11)', async () => {
  const {
    getOrCreateLocalAssetSyncQueue,
    releaseLocalAssetSyncQueueAndWait,
  } = await import('../src/services/localAssetSyncQueue.ts')
  const { LocalSourceDraftService } = await import('../src/services/localSourceDraftService.ts')
  const { LocalRepository } = await import('../src/services/localRepository.ts')

  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'u-queue-retry-cancel'
    const serverDeviceId = 'dev-queue-retry-cancel'
    const repository = new LocalAssetRepository(userId, serverDeviceId, { sql: sqlite })
    const localRepo = new LocalRepository(userId, serverDeviceId, { sql: sqlite })
    const draftService = new LocalSourceDraftService(repository, localRepo)

    let uploadStarted
    let registeredInRust = false
    let abortPut
    const waitUploadStarted = new Promise((resolve) => { uploadStarted = resolve })
    const cancelSeen = []

    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'local_asset_upload_cancel' && args?.localAssetId === 'la-retry-1') {
        cancelSeen.push(registeredInRust)
        if (registeredInRust) abortPut?.()
        return undefined
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      await repository.createAssetFile({
        localAssetId: 'la-retry-1',
        originalName: 'slides.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 128,
        sha256: sampleSha,
        state: 'READY_LOCAL',
      })
      await repository.enqueueSyncJob('la-retry-1')

      const assetService = new LocalAssetService(repository, { nativeAdapter: new InMemoryLocalAssetAdapter() })
      assetService.uploadAssetToRemote = () => new Promise((_, reject) => {
        uploadStarted()
        setTimeout(() => { registeredInRust = true }, 15)
        abortPut = () => reject(new Error('LOCAL_ASSET_UPLOAD_CANCELLED'))
      })

      const queue = await getOrCreateLocalAssetSyncQueue({
        assetRepository: repository,
        assetService,
        draftService,
        api: {
          async createUploadIntent() {
            return { assetId: 'srv-asset-2', uploadStatus: 'UPLOADING', uploadUrl: 'https://storage.example/up', headers: {} }
          },
          async uploadToObjectStorage() {},
          async completeUpload() { return {} },
        },
        wakeOnOnline: false,
      })

      const processingPromise = queue.processQueue()
      await waitUploadStarted
      await releaseLocalAssetSyncQueueAndWait(userId, serverDeviceId)
      await processingPromise

      assert.equal(cancelSeen[0], false)
      assert.equal(cancelSeen.some((entry) => entry === true), true)
      assert.ok(cancelSeen.length >= 2)
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('LocalAssetService isolates SQLite relativePath and native reconcile deviceId across device switches for same user', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const repoDev1 = new LocalAssetRepository('user-switch', 'device-1', { sql: sqlite })
    const repoDev2 = new LocalAssetRepository('user-switch', 'device-2', { sql: sqlite })
    const reconcilePayloads = []
    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        return {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.${args.command.safeExtension}`,
        }
      }
      if (cmd === 'reconcile_local_assets') {
        reconcilePayloads.push(args.command)
        return { removedStagingFiles: 0, quarantinedFiles: [], files: [] }
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const adapter = new TauriLocalAssetNativeAdapter()
      const svcDev1 = new LocalAssetService(repoDev1, { nativeAdapter: adapter, idFactory: () => 'asset-dev-1' })
      const svcDev2 = new LocalAssetService(repoDev2, { nativeAdapter: adapter, idFactory: () => 'asset-dev-2' })

      await svcDev1.importAsset({
        sourcePath: 'C:/docs/dev1.pdf',
        originalName: 'dev1.pdf',
        mimeType: 'application/pdf',
        expectedSize: 128,
        expectedSha256: sampleSha,
      })
      await svcDev2.importAsset({
        sourcePath: 'C:/docs/dev2.pdf',
        originalName: 'dev2.pdf',
        mimeType: 'application/pdf',
        expectedSize: 256,
        expectedSha256: sampleSha,
      })

      const row1 = await repoDev1.getAssetFile('asset-dev-1')
      const row2 = await repoDev2.getAssetFile('asset-dev-2')
      assert.equal(row1?.relativePath, 'assets/user-switch/device-1/asset-dev-1/content.pdf')
      assert.equal(row2?.relativePath, 'assets/user-switch/device-2/asset-dev-2/content.pdf')

      await svcDev2.reconcileLocalAssets()
      assert.deepEqual(reconcilePayloads, [{
        userScope: 'user-switch',
        deviceId: 'device-2',
        knownLocalAssetIds: ['asset-dev-2'],
      }])
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})

test('reconcileLocalAssets serializes against lifecycle-locked importAsset and cleans DELETING rows without deadlock', async () => {
  const { withLocalAssetLifecycleLock } = await import('../src/services/localAssetLifecycleLock.ts')
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'user-reconcile-lock'
    const serverDeviceId = 'dev-reconcile-lock'
    const repository = new LocalAssetRepository(userId, serverDeviceId, { sql: sqlite })

    await repository.createAssetFile({
      localAssetId: 'asset-deleting-1',
      originalName: 'stale.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 64,
      sha256: sampleSha,
      state: 'DELETING',
    })

    let importStartedResolve
    let releaseImportResolve
    const waitImportStarted = new Promise((resolve) => { importStartedResolve = resolve })
    const importBlocked = new Promise((resolve) => { releaseImportResolve = resolve })
    const deletedAssetIds = []
    let reconcileKnownIds = null
    let reconcileStartedCount = 0

    const tauriMock = setupTauriInvokeMock(async (cmd, args) => {
      if (cmd === 'import_local_asset') {
        importStartedResolve()
        await importBlocked
        return {
          localAssetId: args.command.localAssetId,
          safeExtension: args.command.safeExtension,
          sizeBytes: args.command.expectedSize,
          sha256: args.command.expectedSha256,
          absolutePath: `C:/AppData/assets/${args.command.userScope}/${args.command.deviceId}/${args.command.localAssetId}/content.pdf`,
        }
      }
      if (cmd === 'reconcile_local_assets') {
        reconcileStartedCount += 1
        reconcileKnownIds = [...args.command.knownLocalAssetIds]
        return {
          removedStagingFiles: 0,
          quarantinedFiles: [],
          files: [{
            localAssetId: 'asset-imported-concurrent',
            safeExtension: 'pdf',
            sizeBytes: 256,
            sha256: sampleSha,
            absolutePath: `C:/AppData/assets/${userId}/${serverDeviceId}/asset-imported-concurrent/content.pdf`,
          }],
        }
      }
      if (cmd === 'delete_local_asset') {
        deletedAssetIds.push(args.command.localAssetId)
        return undefined
      }
      throw new Error(`Unexpected command: ${cmd}`)
    })

    try {
      const adapter = new TauriLocalAssetNativeAdapter()
      const service = new LocalAssetService(repository, {
        nativeAdapter: adapter,
        idFactory: () => 'asset-imported-concurrent',
      })

      const importPromise = withLocalAssetLifecycleLock(userId, serverDeviceId, () =>
        service.importAsset({
          sourcePath: 'C:/docs/concurrent.pdf',
          originalName: 'concurrent.pdf',
          mimeType: 'application/pdf',
          expectedSize: 256,
          expectedSha256: sampleSha,
        }))
      await waitImportStarted

      const reconcilePromise = service.reconcileLocalAssets()
      await new Promise((resolve) => setTimeout(resolve, 25))
      assert.equal(reconcileStartedCount, 0, 'reconcileLocalAssets must wait for in-flight importAsset lock')

      releaseImportResolve()
      const [, report] = await Promise.all([
        importPromise,
        Promise.race([
          reconcilePromise,
          new Promise((_, reject) => setTimeout(() => reject(new Error('RECONCILE_LIFECYCLE_LOCK_DEADLOCK')), 1500)),
        ]),
      ])

      assert.equal(reconcileStartedCount, 1)
      assert.ok(reconcileKnownIds.includes('asset-imported-concurrent'))
      assert.ok(reconcileKnownIds.includes('asset-deleting-1'))
      assert.deepEqual(report.verified, ['asset-imported-concurrent'])
      assert.deepEqual(deletedAssetIds, ['asset-deleting-1'])
      assert.equal(await repository.getAssetFile('asset-deleting-1'), null)
      assert.equal((await repository.getAssetFile('asset-imported-concurrent'))?.state, 'READY_LOCAL')
    } finally {
      tauriMock.restore()
    }
  } finally {
    sqlite.close()
  }
})
