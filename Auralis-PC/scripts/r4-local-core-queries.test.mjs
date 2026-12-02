import assert from 'node:assert/strict'
import { register } from 'node:module'
import { test } from 'node:test'

const srcRootUrl = new URL('../src/', import.meta.url).href
const loaderCode = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@/')) {
    const subPath = specifier.slice(2)
    const withExt = subPath.endsWith('.ts') ? subPath : subPath + '.ts'
    return nextResolve(new URL(withExt, '${srcRootUrl}').href, context)
  }
  if ((specifier.startsWith('./') || specifier.startsWith('../'))
    && context.parentURL && !/\\.(?:ts|js|mjs|json)$/.test(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript;base64,${Buffer.from(loaderCode).toString('base64')}`, import.meta.url)

const { createRawTestSqlite, createTestSqlDatabase } = await import('./helpers/sqliteTestAdapter.mjs')
const {
  LocalQueryService,
  LOCAL_CORE_SCHEMA_VERSION,
  computeKnowledgeBlockContentHashSync,
  computeSubjectInputFingerprintSync,
  createStructuredLocalSchema,
} = await import('../../packages/local-core/src/index.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')
const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
const { FocusSessionRepository } = await import('../src/services/focusSessionRepository.ts')
const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')

test('v14 database upgrades to v16 structured schema with clean-break wipe of derived tables and aligns columns', async () => {
  const sqlite = createRawTestSqlite()
  try {
    await sqlite.execute('CREATE TABLE local_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
    await sqlite.execute('INSERT INTO local_schema_migrations (version, applied_at) VALUES ($1, $2)', [14, '2026-10-01T00:00:00.000Z'])
    await sqlite.execute(
      `CREATE TABLE sync_metadata (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, cursor TEXT, reset_required INTEGER NOT NULL DEFAULT 0, schema_version INTEGER NOT NULL DEFAULT 14,
        PRIMARY KEY (user_id, device_id)
      )`,
    )
    await sqlite.execute("INSERT INTO sync_metadata VALUES ('user-1', 'dev-1', 'cur-old', 0, 14)")
    await sqlite.execute(
      `CREATE TABLE local_resource_records (
        user_id TEXT NOT NULL, resource_type TEXT NOT NULL, resource_id TEXT NOT NULL,
        version INTEGER NOT NULL DEFAULT 0, deleted_at TEXT, sync_status TEXT NOT NULL DEFAULT 'synced', payload TEXT NOT NULL,
        PRIMARY KEY (user_id, resource_type, resource_id)
      )`,
    )
    await sqlite.execute(
      `CREATE TABLE local_review_records (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, knowledge_block_id TEXT NOT NULL, subject_id TEXT NOT NULL,
        local_revision INTEGER NOT NULL DEFAULT 0, server_knowledge_block_version INTEGER NOT NULL DEFAULT 0, content_hash TEXT NOT NULL,
        state_json TEXT NOT NULL, history_json TEXT, is_presence_marker INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id, knowledge_block_id)
      )`,
    )
    await sqlite.execute(
      `CREATE TABLE pomodoro_focus_sessions (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, client_session_id TEXT NOT NULL,
        task_id TEXT, started_at TEXT NOT NULL, ended_at TEXT NOT NULL, duration_seconds INTEGER NOT NULL,
        completed INTEGER NOT NULL, sync_status TEXT NOT NULL, created_at TEXT NOT NULL, synced_at TEXT,
        PRIMARY KEY (user_id, device_id, client_session_id)
      )`,
    )
    await sqlite.execute(
      `CREATE TABLE pomodoro_timer_state (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, state_json TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id)
      )`,
    )
    await sqlite.execute(
      `INSERT INTO pomodoro_timer_state VALUES ('user-1', 'dev-1', '{}', '2026-10-01T00:00:00.000Z')`,
    )
    await sqlite.execute(
      `CREATE TABLE local_source_drafts (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, local_source_id TEXT NOT NULL,
        subject_id TEXT NOT NULL, asset_id TEXT, local_asset_id TEXT, title TEXT NOT NULL,
        mime_type TEXT NOT NULL, size_bytes INTEGER NOT NULL, state TEXT NOT NULL,
        server_source_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id, local_source_id)
      )`,
    )
    await sqlite.execute(
      `INSERT INTO local_source_drafts VALUES ('user-1', 'dev-1', 'draft-1', 'sub-1', NULL, NULL, 'Draft', 'application/pdf', 12, 'DRAFT', NULL, '2026-10-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`,
    )
    await sqlite.execute(
      `CREATE TABLE ai_overview_cache (
        user_id TEXT NOT NULL, device_id TEXT NOT NULL, scope_type TEXT NOT NULL, scope_id TEXT NOT NULL, revision_key TEXT NOT NULL,
        schema_version INTEGER NOT NULL DEFAULT 2, title TEXT NOT NULL, outline_markdown TEXT, summary_markdown TEXT,
        outline_generated_at TEXT, summary_generated_at TEXT, input_fingerprint TEXT, status TEXT NOT NULL, error_code TEXT,
        error_detail TEXT, updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id, scope_type, scope_id, revision_key)
      )`,
    )
    await sqlite.execute(
      `INSERT INTO ai_overview_cache VALUES ('user-1', 'dev-1', 'SUBJECT', 'sub-1', 'subject-v1', 2, 'Old Overview', 'out', 'sum', NULL, NULL, 'fp-1', 'READY', NULL, NULL, '2026-10-01T00:00:00.000Z')`,
    )

    await createStructuredLocalSchema(sqlite)

    const tables = new Set(
      sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
    )
    assert.equal(tables.has('local_resource_records'), false)
    assert.equal(tables.has('local_review_records'), false)
    assert.equal(tables.has('pomodoro_focus_sessions'), false)
    for (const expectedTable of [
      'subjects',
      'sources',
      'knowledge_blocks',
      'tasks',
      'notes',
      'relations',
      'assets',
      'review_states',
      'review_lifecycle_reviews',
      'review_lifecycle_commands',
      'focus_sessions',
      'sync_metadata',
    ]) {
      assert.ok(tables.has(expectedTable), `Expected v16 structured table ${expectedTable}`)
    }
    const cols = (table) => new Set(sqlite.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name))
    assert.equal(cols('subjects').has('icon_key'), true)
    assert.equal(cols('subjects').has('sort_key'), true)
    assert.equal(cols('subjects').has('color'), false)
    assert.equal(cols('knowledge_blocks').has('color_override'), true)
    assert.equal(cols('knowledge_blocks').has('summary'), false)
    assert.equal(cols('tasks').has('scheduled_at'), true)
    assert.equal(cols('tasks').has('duration_minutes'), true)
    assert.equal(cols('tasks').has('priority'), false)
    assert.equal(cols('notes').has('content_markdown'), true)
    assert.equal(cols('notes').has('note_kind'), true)
    assert.equal(cols('notes').has('content'), false)
    assert.equal(cols('relations').has('label'), true)
    assert.equal(cols('relations').has('subject_id'), false)

    const indexes = new Set(
      sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((row) => row.name),
    )
    assert.ok(indexes.has('idx_local_mutations_resource_status'))
    assert.ok(indexes.has('idx_relations_endpoints'))

    const syncCols = [...cols('sync_metadata')]
    assert.ok(syncCols.includes('focus_sync_seq'))
    assert.ok(syncCols.includes('review_sync_seq'))
    assert.equal(sqlite.raw.prepare('SELECT count(*) AS count FROM sync_metadata').get().count, 0)
    assert.equal(sqlite.raw.prepare('SELECT count(*) AS count FROM ai_overview_cache').get().count, 0)
    assert.equal(sqlite.raw.prepare('SELECT count(*) AS count FROM local_source_drafts').get().count, 0)
    assert.equal(sqlite.raw.prepare('SELECT count(*) AS count FROM pomodoro_timer_state').get().count, 0)
    const versions = sqlite.raw.prepare('SELECT version FROM local_schema_migrations ORDER BY version').all().map((row) => row.version)
    assert.deepEqual(versions, [14, LOCAL_CORE_SCHEMA_VERSION])
  } finally {
    sqlite.close()
  }
})

test('LocalQueryService classifies 4 mutually exclusive review states with offset dueAt, drift, and cross-subject guard', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'q-user'
    const deviceId = 'q-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite, now: () => '2026-10-08T00:00:00.000Z' })
    const reviewRepo = new ReviewRepository(sqlite)
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-a', { id: 'sub-a', name: 'Math', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-deleted', { id: 'sub-deleted', name: 'Old' }, { version: 1, deletedAt: '2026-10-02T00:00:00.000Z' })

    const makeBlock = async (id, subjectId, content, deletedAt = null) => {
      await repo.upsert(
        'KNOWLEDGE_BLOCK',
        id,
        { id, subjectId, title: id, content, createdAt: '2026-10-08T01:00:00.000Z', updatedAt: '2026-10-08T01:00:00.000Z' },
        { version: 1, deletedAt },
      )
    }

    await makeBlock('kb-unlearned', 'sub-a', 'never studied')
    await makeBlock('kb-drifted', 'sub-a', 'updated content')
    await makeBlock('kb-due-offset', 'sub-a', 'due via offset')
    await makeBlock('kb-due-pending', 'sub-a', 'due via pending selection')
    await makeBlock('kb-scheduled-cross', 'sub-a', 'moved cross-subject')
    await makeBlock('kb-mastered', 'sub-a', 'mastered content')
    await makeBlock('kb-deleted', 'sub-a', 'deleted', '2026-10-08T01:00:00.000Z')
    await makeBlock('kb-orphan', 'sub-deleted', 'under deleted subject')

    const nowMs = Date.parse('2026-10-08T03:00:00.000Z')
    const saveState = async (kbId, recordSubjectId, hash, overrides = {}, effectiveReviews = []) => {
      await reviewRepo.saveReviewRecord(sqlite, userId, deviceId, {
        knowledgeBlockId: kbId,
        subjectId: recordSubjectId,
        localRevision: 1,
        serverKnowledgeBlockVersion: 1,
        contentHash: hash,
        state: {
          knowledgeBlockId: kbId,
          dueAt: '2026-10-08T10:00:00+08:00',
          version: 1,
          knowledgeBlockVersion: 1,
          needsLearning: false,
          mastered: false,
          stableSuccessCount: 1,
          nextReviewStage: 'CROSS_DAY',
          lastPracticeAt: '2026-10-07T00:00:00.000Z',
          lastReviewId: null,
          pendingReviewId: null,
          contentHash: hash,
          ...overrides,
        },
        history: [],
        effectiveReviews,
        historyImported: true,
        canonicalAnchor: null,
        isPresenceMarker: false,
        updatedAt: '2026-10-08T01:00:00.000Z',
      })
    }

    await saveState('kb-drifted', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'stale content' }))
    await saveState('kb-due-offset', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'due via offset' }))
    await saveState(
      'kb-due-pending',
      'sub-a',
      computeKnowledgeBlockContentHashSync({ content: 'due via pending selection' }),
      { dueAt: '2026-12-01T00:00:00.000Z', pendingReviewId: 'rev-1' },
      [{
        reviewId: 'rev-1',
        selectedRating: 'GOOD',
        effectiveRating: null,
        selectedAt: '2026-10-08T02:00:00.000Z',
        resolvedAt: null,
        resolution: null,
        schedulingBaseline: {
          dueAt: '2026-10-08T02:00:00.000Z',
          mastered: false,
          intervalSeconds: 3600,
          nextReviewStage: 'CROSS_DAY',
          stableSuccessCount: 1,
          needsLearning: false,
        },
      }],
    )
    // Stale pending selection from another subject MUST NOT count as due when dueAt is in the future
    await saveState(
      'kb-scheduled-cross',
      'sub-old',
      computeKnowledgeBlockContentHashSync({ content: 'moved cross-subject' }),
      { dueAt: '2026-12-01T00:00:00.000Z', pendingReviewId: 'rev-old' },
      [{
        reviewId: 'rev-old',
        selectedRating: 'GOOD',
        effectiveRating: null,
        selectedAt: '2026-10-08T02:00:00.000Z',
        resolvedAt: null,
        resolution: null,
        schedulingBaseline: {
          dueAt: '2026-10-08T02:00:00.000Z',
          mastered: false,
          intervalSeconds: 3600,
          nextReviewStage: 'CROSS_DAY',
          stableSuccessCount: 1,
          needsLearning: false,
        },
      }],
    )
    await saveState('kb-mastered', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'mastered content' }), {
      mastered: true,
      stableSuccessCount: 3,
      dueAt: '2026-10-01T00:00:00.000Z',
    })

    const summary = await query.getAllSubjectsReviewSummary(userId, deviceId, nowMs)
    assert.deepEqual(summary['sub-a'], {
      dueCount: 2,
      pendingLearningCount: 2,
      reviewingCount: 3,
      masteredCount: 1,
      totalCount: 6,
    })
    assert.equal(summary['sub-deleted'], undefined)

    const dueOnly = await query.getAllSubjectsDueSummary(userId, deviceId, nowMs)
    assert.deepEqual(dueOnly['sub-a'], { dueCount: 2, pendingLearningCount: 2 })
  } finally {
    sqlite.close()
  }
})

test('LocalQueryService.getSubjectStats and LocalSubjectStats.compute agree on sources, tasks, and review stats', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'stats-user'
    const deviceId = 'stats-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const reviewRepo = new ReviewRepository(sqlite)
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: 'Physics' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-local-1', { id: 'src-local-1', subjectId: 'sub-1', type: 'FILE', title: 'Ch1', localSourceId: 'local-1' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-server-alias', { id: 'src-server-alias', subjectId: 'sub-1', type: 'FILE', title: 'Ch1', localSourceId: 'local-1' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-url', { id: 'src-url', subjectId: 'sub-1', type: 'URL', title: 'Docs' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-1', { id: 'kb-1', subjectId: 'sub-1', title: 'Kinematics', content: 'v = dx/dt', createdAt: new Date().toISOString() }, { version: 1 })
    await repo.upsert('TASK', 'task-done', { id: 'task-done', subjectId: 'sub-1', title: 'Solved', status: 'completed', completedAt: new Date().toISOString() }, { version: 1 })
    await repo.upsert('TASK', 'task-todo', { id: 'task-todo', subjectId: 'sub-1', title: 'Pending', status: 'pending' }, { version: 1 })
    await repo.upsert('TASK', 'task-cancelled', { id: 'task-cancelled', subjectId: 'sub-1', title: 'Drop', status: 'CANCELLED' }, { version: 1 })

    const nowIso = new Date().toISOString()
    await reviewRepo.saveReviewRecord(sqlite, userId, deviceId, {
      knowledgeBlockId: 'kb-1',
      subjectId: 'sub-1',
      localRevision: 1,
      serverKnowledgeBlockVersion: 1,
      contentHash: computeKnowledgeBlockContentHashSync({ content: 'v = dx/dt' }),
      state: {
        knowledgeBlockId: 'kb-1',
        dueAt: '2099-01-01T00:00:00.000Z',
        version: 1,
        knowledgeBlockVersion: 1,
        needsLearning: false,
        mastered: false,
        stableSuccessCount: 1,
        nextReviewStage: 'CROSS_DAY',
        lastPracticeAt: nowIso,
        lastReviewId: 'rev-1',
        pendingReviewId: null,
        contentHash: computeKnowledgeBlockContentHashSync({ content: 'v = dx/dt' }),
      },
      history: [{
        commandId: 'cmd-1',
        clientCommandId: 'cc-1',
        action: 'LEARNING_COMPLETED',
        occurredAt: nowIso,
        baseVersion: 0,
        knowledgeBlockVersion: 1,
      }],
      effectiveReviews: [{
        reviewId: 'rev-1',
        selectedRating: 'GOOD',
        effectiveRating: 'EASY',
        selectedAt: nowIso,
        resolvedAt: nowIso,
        resolution: 'USER_CONFIRMED',
      }],
      historyImported: true,
      canonicalAnchor: null,
      isPresenceMarker: false,
      updatedAt: nowIso,
    })

    const fromService = await query.getSubjectStats(userId, deviceId, 'sub-1', 7, 'Asia/Shanghai')
    const fromFacade = await LocalSubjectStats.compute(sqlite, userId, deviceId, 'sub-1', 7, 'Asia/Shanghai', repo)

    assert.equal(fromService.overview.fileSourceCount, 1)
    assert.equal(fromService.overview.urlSourceCount, 1)
    assert.equal(fromService.overview.todoTaskCount, 1)
    assert.equal(fromService.overview.doneTaskCount, 1)
    assert.equal(fromService.overview.cancelledTaskCount, 1)
    assert.equal(fromService.overview.activeTaskCount, 2)
    assert.equal(fromService.overview.reviewingCount, 1)
    assert.equal(fromService.ratingCounts.easyCount, 1)
    assert.equal(fromService.historyCoverage, 'COMPLETE')
    assert.deepEqual(fromFacade.overview, fromService.overview)
    assert.deepEqual(fromFacade.ratingCounts, fromService.ratingCounts)
    assert.equal(fromFacade.daily.length, 7)
  } finally {
    sqlite.close()
  }
})

test('Option A getTodayFocusStats aggregates multi-device sessions in IANA timeZone plus active local timer', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'focus-user'
    const deviceId = 'pc-device'
    const focusRepo = new FocusSessionRepository(userId, deviceId, { sql: sqlite, now: () => '2026-10-08T16:30:00.000Z' })
    const query = new LocalQueryService(sqlite)
    const runtime = {
      phase: 'focus',
      completedInCycle: 0,
      phaseDurationSeconds: 1500,
      elapsedBeforeRunMs: 15_000,
      runStartedAtMs: Date.parse('2026-10-08T17:59:00.000Z'),
      activeSession: { clientSessionId: 'active-1', taskId: null, startedAt: '2026-10-08T17:58:00.000Z' },
      durations: { focusDurationSeconds: 1500, breakDurationSeconds: 300, longBreakDurationSeconds: 900 },
    }

    // 2026-10-08T15:30:00Z = 2026-10-09 00:30:00 in Asia/Tokyo (same Tokyo day)
    await focusRepo.finalize(runtime, {
      clientSessionId: 'local-1',
      taskId: null,
      startedAt: '2026-10-08T15:25:00.000Z',
      endedAt: '2026-10-08T15:30:00.000Z',
      durationSeconds: 120,
      completed: true,
    })
    // Incomplete session still counts completedSeconds, not completedCount
    await focusRepo.finalize(runtime, {
      clientSessionId: 'local-2',
      taskId: null,
      startedAt: '2026-10-08T15:40:00.000Z',
      endedAt: '2026-10-08T15:41:00.000Z',
      durationSeconds: 45,
      completed: false,
    })
    // Previous Tokyo day (2026-10-08T14:59:00Z = 2026-10-08 23:59:00 JST) must be excluded
    await focusRepo.upsertFromServer([
      {
        id: 'srv-yesterday',
        userSeq: 1,
        clientSessionId: 'mobile-old',
        taskId: null,
        startedAt: '2026-10-08T14:50:00.000Z',
        endedAt: '2026-10-08T14:59:00.000Z',
        durationSeconds: 500,
        completed: true,
      },
      {
        id: 'srv-today',
        userSeq: 2,
        clientSessionId: 'mobile-today',
        taskId: null,
        startedAt: '2026-10-08T16:00:00.000Z',
        endedAt: '2026-10-08T16:10:00.000Z',
        durationSeconds: 300,
        completed: true,
      },
    ])
    const otherFocusRepo = new FocusSessionRepository('other-user', 'other-dev', { sql: sqlite })
    await otherFocusRepo.finalize(runtime, {
      clientSessionId: 'other-sess',
      taskId: null,
      startedAt: '2026-10-08T16:00:00.000Z',
      endedAt: '2026-10-08T16:15:00.000Z',
      durationSeconds: 900,
      completed: true,
    })

    // Query at 2026-10-08T18:00:00Z (= 2026-10-09 03:00 JST); running timer elapsed = 15s + 60s = 75s
    const stats = await query.getTodayFocusStats(userId, deviceId, 'Asia/Tokyo', {
      nowMs: Date.parse('2026-10-08T18:00:00.000Z'),
    })
    assert.deepEqual(stats, {
      date: '2026-10-09',
      timeZone: 'Asia/Tokyo',
      completedCount: 2,
      completedSeconds: 465,
      activeRunningSeconds: 75,
      totalSeconds: 540,
    })
  } finally {
    sqlite.close()
  }
})

test('getDashboardSummary, searchLocal, and getSubjectOverviewStaleness work on structured tables', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'dash-user'
    const deviceId = 'dash-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: '100% Algebra', updatedAt: '2026-10-08T01:00:00.000Z' }, { version: 1 })
    await repo.upsert('NOTE', 'note-1', { id: 'note-1', subjectId: 'sub-1', title: 'Matrix_Notes', content: 'eigenvalue', updatedAt: '2026-10-08T02:00:00.000Z' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-1', {
      id: 'src-1',
      subjectId: 'sub-1',
      type: 'FILE',
      title: 'Book.pdf',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-1',
      updatedAt: '2026-10-08T02:00:00.000Z',
    }, { version: 1 })

    const literalSearch = await query.searchLocal(userId, { query: '100%' })
    assert.deepEqual(literalSearch.items.map((item) => item.id), ['sub-1'])

    const underscoreSearch = await query.searchLocal(userId, { query: 'Matrix_Notes', subjectId: 'sub-1' })
    assert.deepEqual(underscoreSearch.items.map((item) => item.id), ['note-1'])

    // 1. Not yet generated
    await sqlite.execute(
      `INSERT INTO ai_overview_cache
        (user_id, device_id, scope_type, scope_id, revision_key, schema_version, title, outline_markdown, summary_markdown, status, updated_at)
       VALUES ($1, $2, 'FILE', 'src-1', 'rev-1', 2, 'Book', '# Outline', 'Summary', 'READY', '2026-10-08T02:00:00.000Z')`,
      [userId, deviceId],
    )
    const beforeSubjectCache = await query.getSubjectOverviewStaleness(userId, deviceId, 'sub-1')
    assert.equal(beforeSubjectCache.isStale, false)
    assert.equal(beforeSubjectCache.reason, 'NOT_GENERATED')

    // 2. Matching fingerprint -> CURRENT
    const expectedFp = computeSubjectInputFingerprintSync([{
      sourceId: 'src-1',
      ingestionRevision: 'rev-1',
      outlineMarkdown: '# Outline',
      summaryMarkdown: 'Summary',
    }])
    await sqlite.execute(
      `INSERT INTO ai_overview_cache
        (user_id, device_id, scope_type, scope_id, revision_key, schema_version, title, outline_markdown, summary_markdown, input_fingerprint, status, updated_at)
       VALUES ($1, $2, 'SUBJECT', 'sub-1', 'subject-v1', 2, '100% Algebra', '# Out', 'Sum', $3, 'READY', '2026-10-08T02:00:00.000Z')`,
      [userId, deviceId, expectedFp],
    )
    const currentStatus = await query.getSubjectOverviewStaleness(userId, deviceId, 'sub-1')
    assert.equal(currentStatus.isStale, false)
    assert.equal(currentStatus.reason, 'CURRENT')

    // 3. File re-ingested to rev-2 without updated subject cache -> MANIFEST_CHANGED
    await repo.upsert('SOURCE', 'src-1', {
      id: 'src-1',
      subjectId: 'sub-1',
      type: 'FILE',
      title: 'Book.pdf',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-2',
    }, { version: 2 })
    const staleStatus = await query.getSubjectOverviewStaleness(userId, deviceId, 'sub-1')
    assert.equal(staleStatus.isStale, true)
    assert.equal(staleStatus.reason, 'MANIFEST_CHANGED')

    // 4. Dashboard summary returns coherent counts including all-time focus and subjectless tasks
    await sqlite.execute(
      `INSERT INTO focus_sessions
        (user_id, client_session_id, origin_device_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status, created_at)
       VALUES
        ($1, 'prev-day-focus', 'remote', NULL, '2026-10-06T10:00:00.000Z', '2026-10-06T10:25:00.000Z', 1500, 1, 'synced', '2026-10-06T10:25:00.000Z'),
        ($1, 'today-focus', $2, NULL, '2026-10-08T09:00:00.000Z', '2026-10-08T09:10:00.000Z', 600, 1, 'pending', '2026-10-08T09:10:00.000Z')`,
      [userId, deviceId],
    )
    await repo.upsert('TASK', 'subjectless-todo', {
      id: 'subjectless-todo',
      subjectId: null,
      title: 'Subjectless Errand',
      status: 'TODO',
    }, { version: 1 })
    await repo.upsert('TASK', 'subjectless-done', {
      id: 'subjectless-done',
      subjectId: null,
      title: 'Finished Errand',
      status: 'DONE',
      completedAt: '2026-10-08T08:00:00.000Z',
    }, { version: 1 })

    const subjectlessSearch = await query.searchLocal(userId, { query: 'Errand' })
    assert.deepEqual(
      subjectlessSearch.items.map((item) => item.id).sort(),
      ['subjectless-done', 'subjectless-todo'],
    )

    const dashboard = await query.getDashboardSummary(userId, deviceId, {
      timeZone: 'UTC',
      nowMs: Date.parse('2026-10-08T12:00:00.000Z'),
    })
    assert.equal(dashboard.overview.activeSources, 1)
    assert.equal(dashboard.overview.activeTasks, 1)
    assert.equal(dashboard.overview.focusSeconds, 2100)
    assert.equal(dashboard.overview.focusCompletedCount, 2)
    assert.equal(dashboard.todayFocus.completedSeconds, 600)
    assert.equal(dashboard.todayFocus.completedCount, 1)
    assert.equal(dashboard.weekly.days.length, 7)
    const oct8 = dashboard.weekly.days.find((day) => day.date === '2026-10-08')
    assert.equal(oct8?.completedTaskCount, 1)
  } finally {
    sqlite.close()
  }
})

test('sqlUnlearnedCondition treats NULL review_states.content_hash as unlearned rather than SQL UNKNOWN', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'null-hash-user'
    const deviceId = 'null-hash-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: 'NullHash' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-1', { id: 'kb-1', subjectId: 'sub-1', title: 'Block', content: 'Body v1' }, { version: 1 })

    // Recreate review_states with nullable content_hash to verify COALESCE handles NULL cleanly.
    sqlite.raw.exec(`
      CREATE TABLE review_states_nullable AS SELECT * FROM review_states WHERE 0;
      DROP TABLE review_states;
      CREATE TABLE review_states (
        user_id TEXT NOT NULL,
        device_id TEXT NOT NULL,
        knowledge_block_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        local_revision INTEGER NOT NULL DEFAULT 0,
        server_knowledge_block_version INTEGER NOT NULL DEFAULT 0,
        content_hash TEXT,
        state_version INTEGER NOT NULL DEFAULT 0,
        knowledge_block_version INTEGER NOT NULL DEFAULT 0,
        last_review_id TEXT,
        pending_review_id TEXT,
        pending_has_valid_selection INTEGER NOT NULL DEFAULT 0,
        due_at TEXT,
        state_due_at TEXT,
        interval_seconds INTEGER NOT NULL DEFAULT 0,
        next_review_stage TEXT,
        stable_success_count INTEGER NOT NULL DEFAULT 0,
        last_practice_at TEXT,
        mastered INTEGER NOT NULL DEFAULT 0,
        needs_learning INTEGER NOT NULL DEFAULT 1,
        state_content_hash TEXT,
        canonical_version INTEGER,
        state_extra_json TEXT,
        history_imported INTEGER NOT NULL DEFAULT 0,
        is_presence_marker INTEGER NOT NULL DEFAULT 0,
        has_state INTEGER NOT NULL DEFAULT 0,
        canonical_anchor_json TEXT,
        state_updated_at TEXT,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, device_id, knowledge_block_id)
      );
    `)
    await sqlite.execute(
      `INSERT INTO review_states (
        user_id, device_id, knowledge_block_id, subject_id, content_hash,
        has_state, needs_learning, mastered, due_at, updated_at
      ) VALUES ($1, $2, 'kb-1', 'sub-1', NULL, 1, 0, 0, '2026-01-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z')`,
      [userId, deviceId],
    )

    const summary = await query.getAllSubjectsReviewSummary(userId, deviceId)
    assert.deepEqual(summary['sub-1'], {
      dueCount: 0,
      pendingLearningCount: 1,
      reviewingCount: 0,
      masteredCount: 0,
      totalCount: 1,
    })
  } finally {
    sqlite.close()
  }
})

test('LocalQueryService includes conflict review intents, preserves deleted historical reviews, tolerates focus clock skew, searches content_markdown & sort_key, checks full overview manifest, and computes subject resource counts', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'reg-user'
    const deviceId = 'reg-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const reviewRepo = new ReviewRepository(sqlite)
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-b', { id: 'sub-b', name: 'Zulu', sortKey: 'b', updatedAt: '2026-10-08T01:00:00.000Z' }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-a', { id: 'sub-a', name: 'Zulu First', sortKey: 'a', updatedAt: '2026-10-08T01:00:00.000Z' }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-del', { id: 'sub-del', name: 'Deleted Subject', sortKey: 'c' }, { version: 1, deletedAt: '2026-10-09T00:00:00.000Z' })

    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-active', { id: 'kb-active', subjectId: 'sub-a', title: 'Active', content: 'body 1', colorOverride: '#123456' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-gone', { id: 'kb-gone', subjectId: 'sub-del', title: 'Gone', content: 'old' }, { version: 1, deletedAt: '2026-10-09T00:00:00.000Z' })

    const activeHash = computeKnowledgeBlockContentHashSync({ content: 'body 1' })
    await reviewRepo.saveIntent(sqlite, userId, deviceId, {
      clientCommandId: 'cmd-conflict-1',
      userId,
      deviceId,
      knowledgeBlockId: 'kb-active',
      action: 'LEARNING_COMPLETED',
      occurredAt: '2026-10-08T05:00:00.000Z',
      status: 'conflict',
      createdAt: '2026-10-08T05:00:00.000Z',
      prepared: false,
      preparation: {
        anchorFingerprint: null,
        anchorSubjectId: null,
        anchorContentHash: null,
        anchorCommandIds: [],
        predecessorClientCommandIds: [],
        knownLocalCreate: false,
        allowContentInvalidation: false,
        sequence: 1,
      },
      payload: {
        clientCommandId: 'cmd-conflict-1',
        knowledgeBlockId: 'kb-active',
        occurredAt: '2026-10-08T05:00:00.000Z',
        baseVersion: 0,
        knowledgeBlockVersion: 1,
        expectedStateAbsent: true,
        contentHash: activeHash,
      },
    })

    // Historical completed review belonging to deleted KB and deleted subject
    await reviewRepo.saveReviewRecord(sqlite, userId, deviceId, {
      knowledgeBlockId: 'kb-gone',
      subjectId: 'sub-del',
      localRevision: 1,
      serverKnowledgeBlockVersion: 1,
      contentHash: computeKnowledgeBlockContentHashSync({ content: 'old' }),
      state: {
        knowledgeBlockId: 'kb-gone',
        dueAt: '2026-10-20T00:00:00.000Z',
        version: 2,
        knowledgeBlockVersion: 1,
        needsLearning: false,
        mastered: false,
        stableSuccessCount: 1,
        nextReviewStage: 'CROSS_DAY',
        lastPracticeAt: '2026-10-08T06:00:00+00:00',
        lastReviewId: 'rev-gone-1',
        pendingReviewId: null,
        contentHash: computeKnowledgeBlockContentHashSync({ content: 'old' }),
      },
      history: [{
        commandId: 'srv-cmd-1',
        clientCommandId: 'cc-gone-1',
        action: 'LEARNING_COMPLETED',
        occurredAt: '2026-10-08T06:00:00+00:00',
        baseVersion: 0,
        knowledgeBlockVersion: 1,
      }],
      effectiveReviews: [{
        reviewId: 'rev-gone-1',
        selectedRating: 'GOOD',
        effectiveRating: 'GOOD',
        selectedAt: '2026-10-08T07:00:00+00:00',
        resolvedAt: '2026-10-08T07:00:05+00:00',
        resolution: 'USER_CONFIRMED',
      }],
      historyImported: true,
      canonicalAnchor: null,
      isPresenceMarker: false,
      updatedAt: '2026-10-08T07:00:05+00:00',
    })

    // Focus session slightly in future (clock skew) still included in all-time dashboard totals
    await sqlite.execute(
      `INSERT INTO focus_sessions
        (user_id, client_session_id, origin_device_id, task_id, started_at, ended_at, duration_seconds, completed, sync_status, created_at)
       VALUES ($1, 'skew-sess', $2, NULL, '2026-10-08T12:04:00.000Z', '2026-10-08T12:05:00.000Z', 600, 1, 'synced', '2026-10-08T12:05:00.000Z')`,
      [userId, deviceId],
    )

    // Note with real DTO field `contentMarkdown`
    await repo.upsert('NOTE', 'note-md', {
      id: 'note-md',
      subjectId: 'sub-a',
      noteKind: 'STANDALONE',
      title: 'Linear Notes',
      contentMarkdown: 'Orthogonal eigenspace decomposition',
      updatedAt: '2026-10-08T03:00:00.000Z',
    }, { version: 1 })

    // Tasks & sources (including cancelled task + duplicate source alias)
    await repo.upsert('TASK', 't-todo', {
      id: 't-todo', subjectId: 'sub-a', title: 'Review eigenvalues', status: 'TODO', scheduledAt: '2026-10-08T09:00:00.000Z', dueAt: '2026-10-09T09:00:00.000Z', durationMinutes: 45, location: 'Lib', sortKey: 't1',
    }, { version: 1 })
    await repo.upsert('TASK', 't-cancel', {
      id: 't-cancel', subjectId: 'sub-a', title: 'Dropped', status: 'CANCELLED',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-1', {
      id: 'src-1', subjectId: 'sub-a', type: 'FILE', title: 'File 1', localSourceId: 'loc-1', ingestionStatus: 'READY', ingestionRevision: 'r1',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-1-dup', {
      id: 'src-1-dup', subjectId: 'sub-a', type: 'FILE', title: 'File 1 Dup', localSourceId: 'loc-1',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-2', {
      id: 'src-2', subjectId: 'sub-a', type: 'FILE', title: 'File 2', ingestionStatus: 'READY', ingestionRevision: 'r1',
    }, { version: 1 })

    const subjectStats = await query.getSubjectStats(userId, deviceId, 'sub-a', 7, 'UTC')
    assert.equal(subjectStats.pendingReviewCommandCount, 1)

    const dashboard = await query.getDashboardSummary(userId, deviceId, {
      timeZone: 'UTC',
      nowMs: Date.parse('2026-10-08T12:00:00.000Z'),
    })
    assert.equal(dashboard.pendingSyncCount, 1)
    assert.equal(dashboard.overview.completedReviewEvents, 1)
    assert.equal(dashboard.overview.focusSeconds, 600)
    assert.equal(dashboard.overview.focusCompletedCount, 1)

    const weekly = await query.getWeeklyStats(userId, deviceId, '2026-10-05', '2026-10-11', 'UTC')
    assert.equal(weekly.days.find((day) => day.date === '2026-10-08')?.reviewedCount, 1)

    const noteSearch = await query.searchLocal(userId, { query: 'eigenspace' })
    assert.deepEqual(noteSearch.items.map((item) => item.id), ['note-md'])
    const subjSearch = await query.searchLocal(userId, { query: 'Zulu', types: ['SUBJECT'] })
    assert.deepEqual(subjSearch.items.map((item) => item.id), ['sub-a', 'sub-b'])

    // Only src-1 has cached file overview; src-2 does not -> must be stale even if subject fingerprint matches [src-1]
    const fp1 = computeSubjectInputFingerprintSync([{ sourceId: 'src-1', ingestionRevision: 'r1', outlineMarkdown: '# A', summaryMarkdown: 'B' }])
    await sqlite.execute(
      `INSERT INTO ai_overview_cache
        (user_id, device_id, scope_type, scope_id, revision_key, schema_version, title, outline_markdown, summary_markdown, input_fingerprint, status, updated_at)
       VALUES
        ($1, $2, 'FILE', 'src-1', 'r1', 2, 'F1', '# A', 'B', NULL, 'READY', '2026-10-08T02:00:00.000Z'),
        ($1, $2, 'SUBJECT', 'sub-a', 'subject-v1', 2, 'Sub A', '# O', 'S', $3, 'READY', '2026-10-08T02:00:00.000Z')`,
      [userId, deviceId, fp1],
    )
    const staleness = await query.getSubjectOverviewStaleness(userId, deviceId, 'sub-a')
    assert.equal(staleness.isStale, true)
    assert.equal(staleness.reason, 'MANIFEST_CHANGED')
    assert.equal(staleness.readyFileCount, 2)

    const counts = await query.getSubjectResourceCounts(userId)
    assert.deepEqual(counts['sub-a'], {
      blockCount: 1,
      fileCount: 2,
      taskCount: 1,
      noteCount: 1,
    })

    // Verify normalized UTC columns & verbatim offset round-trip in ReviewRepository
    const normalizedRow = sqlite.raw.prepare(
      'SELECT selected_at, resolved_at FROM review_lifecycle_reviews WHERE user_id = ? AND device_id = ? AND review_id = ?',
    ).get(userId, deviceId, 'rev-gone-1')
    assert.equal(normalizedRow.selected_at, '2026-10-08T07:00:00.000Z')
    assert.equal(normalizedRow.resolved_at, '2026-10-08T07:00:05.000Z')
    const roundTripped = await reviewRepo.getReviewRecord(userId, deviceId, 'kb-gone')
    assert.equal(roundTripped?.effectiveReviews[0]?.selectedAt, '2026-10-08T07:00:00+00:00')
  } finally {
    sqlite.close()
  }
})
