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
} = await import('@auralis/local-core')
const { createVersionedLocalSchema } = await import('../src/services/localSchema.ts')
const { LocalRepository } = await import('../src/services/localRepository.ts')
const { ReviewRepository } = await import('../src/services/reviewRepository.ts')
const { FocusSessionRepository } = await import('../src/services/focusSessionRepository.ts')
const { LocalSubjectStats } = await import('../src/services/localSubjectStats.ts')

test('createStructuredLocalSchema initializes v18 core tables without PC-only extension tables, and createVersionedLocalSchema adds PC tables', async () => {
  const sqlite = createRawTestSqlite()
  try {
    await createStructuredLocalSchema(sqlite)

    const coreTables = new Set(
      sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
    )
    assert.equal(coreTables.has('local_resource_records'), false)
    assert.equal(coreTables.has('local_review_records'), false)
    assert.equal(coreTables.has('pomodoro_focus_sessions'), false)
    for (const expectedTable of [
      'local_schema_migrations',
      'sync_metadata',
      'subjects',
      'sources',
      'knowledge_blocks',
      'tasks',
      'notes',
      'assets',
      'local_mutations',
      'ai_overview_cache',
      'pomodoro_timer_state',
      'focus_sessions',
      'overview_sync_states',
      'overview_sync_outbox',
      'review_subject_settings',
      'review_states',
      'review_events',
      'local_review_intents',
    ]) {
      assert.ok(coreTables.has(expectedTable), `Expected v18 core table ${expectedTable}`)
    }
    const pcOnlyTables = [
      'document_processing_jobs',
      'local_asset_files',
      'local_asset_sync_jobs',
      'local_source_drafts',
      'local_parsed_documents',
    ]
    for (const pcTable of pcOnlyTables) {
      assert.equal(coreTables.has(pcTable), false, `Core schema must NOT create PC-only table ${pcTable}`)
    }

    await createVersionedLocalSchema(sqlite)
    const fullTables = new Set(
      sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name),
    )
    for (const pcTable of pcOnlyTables) {
      assert.ok(fullTables.has(pcTable), `PC versioned schema must create PC-only table ${pcTable}`)
    }
    const tables = fullTables
    assert.equal(tables.has('relations'), false)
    const cols = (table) => new Set(sqlite.raw.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name))
    assert.equal(cols('subjects').has('icon_key'), true)
    assert.equal(cols('subjects').has('sort_key'), true)
    assert.equal(cols('subjects').has('color'), false)
    assert.equal(cols('knowledge_blocks').has('color_override'), false)
    assert.equal(cols('knowledge_blocks').has('summary'), false)
    assert.equal(cols('tasks').has('description'), true)
    assert.equal(cols('tasks').has('scheduled_at'), true)
    assert.equal(cols('tasks').has('due_at'), true)
    assert.equal(cols('tasks').has('duration_minutes'), true)
    assert.equal(cols('tasks').has('location'), true)
    assert.equal(cols('tasks').has('sort_key'), true)
    assert.equal(cols('tasks').has('priority'), false)
    assert.equal(cols('notes').has('content_markdown'), true)
    assert.equal(cols('notes').has('note_kind'), true)
    assert.equal(cols('notes').has('content'), false)

    const indexes = new Set(
      sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((row) => row.name),
    )
    assert.ok(indexes.has('idx_local_mutations_resource_status'))
    assert.equal(indexes.has('idx_relations_endpoints'), false)
    assert.ok(indexes.has('idx_overview_sync_outbox_scope'))

    const syncCols = [...cols('sync_metadata')]
    assert.ok(syncCols.includes('focus_sync_seq'))
    assert.ok(syncCols.includes('review_sync_seq'))

    await sqlite.execute(
      `INSERT INTO sync_metadata (user_id, device_id, cursor, focus_sync_seq, review_sync_seq, reset_required, schema_version)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      ['user-1', 'dev-1', 'cur-1', 3, 5, 0, LOCAL_CORE_SCHEMA_VERSION],
    )
    await createStructuredLocalSchema(sqlite)

    assert.equal(sqlite.raw.prepare('SELECT count(*) AS count FROM sync_metadata').get().count, 1)
    const versions = sqlite.raw.prepare('SELECT version FROM local_schema_migrations ORDER BY version').all().map((row) => row.version)
    assert.deepEqual(versions, [LOCAL_CORE_SCHEMA_VERSION])
  } finally {
    sqlite.close()
  }
})

test('LocalQueryService classifies FSRS-6 review buckets with offset dueAt, drift, and course concluded muting', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'q-user'
    const deviceId = 'q-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite, now: () => '2026-10-08T00:00:00.000Z' })
    const reviewRepo = new ReviewRepository(sqlite)
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-a', { id: 'sub-a', name: 'Math', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-concluded', { id: 'sub-concluded', name: 'Done Course', createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-01T00:00:00.000Z' }, { version: 1 })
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
    await makeBlock('kb-due-future', 'sub-a', 'scheduled reviewing')
    await makeBlock('kb-mastered', 'sub-a', 'mastered content')
    await makeBlock('kb-archived', 'sub-a', 'archived content')
    await makeBlock('kb-deleted', 'sub-a', 'deleted', '2026-10-08T01:00:00.000Z')
    await makeBlock('kb-orphan', 'sub-deleted', 'under deleted subject')
    await makeBlock('kb-concluded-due', 'sub-concluded', 'concluded due')

    const nowMs = Date.parse('2026-10-08T03:00:00.000Z')
    const saveState = async (kbId, subjectId, hash, overrides = {}) => {
      await reviewRepo.upsertState({
        userId,
        deviceId,
        knowledgeBlockId: kbId,
        subjectId,
        knowledgeBlockVersion: 1,
        state: 'REVIEW',
        difficulty: 5.0,
        stability: 5.0,
        dueAt: '2026-10-08T10:00:00+08:00',
        lastReviewedAt: '2026-10-07T00:00:00.000Z',
        reps: 2,
        lapses: 0,
        lastEventId: null,
        contentHash: hash,
        syncSeq: 1,
        version: 1,
        updatedAt: '2026-10-08T01:00:00.000Z',
        ...overrides,
      })
    }

    await saveState('kb-drifted', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'stale content' }))
    await saveState('kb-due-offset', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'due via offset' }))
    await saveState('kb-due-future', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'scheduled reviewing' }), {
      dueAt: '2026-12-01T00:00:00.000Z',
    })
    await saveState('kb-mastered', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'mastered content' }), {
      stability: 20.0,
      dueAt: '2026-12-20T00:00:00.000Z',
    })
    await saveState('kb-archived', 'sub-a', computeKnowledgeBlockContentHashSync({ content: 'archived content' }), {
      state: 'ARCHIVED',
      stability: 1.0,
      dueAt: null,
    })
    await saveState('kb-concluded-due', 'sub-concluded', computeKnowledgeBlockContentHashSync({ content: 'concluded due' }))
    await reviewRepo.upsertSubjectSetting({
      userId,
      deviceId,
      subjectId: 'sub-concluded',
      courseEndDate: null,
      concluded: true,
      concludedAt: '2026-10-08T01:00:00.000Z',
      syncSeq: 1,
      version: 1,
      updatedAt: '2026-10-08T01:00:00.000Z',
    })

    const summary = await query.getAllSubjectsReviewSummary(userId, deviceId, nowMs)
    assert.deepEqual(summary['sub-a'], {
      dueCount: 1,
      pendingLearningCount: 2,
      reviewingCount: 2,
      masteredCount: 2,
      totalCount: 6,
      concluded: false,
      courseEndDate: null,
    })
    assert.equal(summary['sub-concluded'].concluded, true)
    assert.equal(summary['sub-concluded'].dueCount, 0)
    assert.equal(summary['sub-deleted'], undefined)

    const dueOnly = await query.getAllSubjectsDueSummary(userId, deviceId, nowMs)
    assert.deepEqual(dueOnly['sub-a'], { dueCount: 1, pendingLearningCount: 2 })
    assert.equal(dueOnly['sub-concluded'], undefined)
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
    await repo.upsert('TASK', 'task-done', { id: 'task-done', subjectId: 'sub-1', title: 'Solved', status: 'DONE', completedAt: new Date().toISOString() }, { version: 1 })
    await repo.upsert('TASK', 'task-todo', { id: 'task-todo', subjectId: 'sub-1', title: 'Pending', status: 'TODO' }, { version: 1 })
    await repo.upsert('TASK', 'task-cancelled', { id: 'task-cancelled', subjectId: 'sub-1', title: 'Drop', status: 'CANCELLED' }, { version: 1 })

    const nowIso = new Date().toISOString()
    const hash = computeKnowledgeBlockContentHashSync({ content: 'v = dx/dt' })
    await reviewRepo.upsertState({
      userId,
      deviceId,
      knowledgeBlockId: 'kb-1',
      subjectId: 'sub-1',
      knowledgeBlockVersion: 1,
      state: 'REVIEW',
      difficulty: 4.5,
      stability: 6.0,
      dueAt: '2099-01-01T00:00:00.000Z',
      lastReviewedAt: nowIso,
      reps: 1,
      lapses: 0,
      lastEventId: 'evt-1',
      contentHash: hash,
      syncSeq: 1,
      version: 1,
      updatedAt: nowIso,
    })
    await reviewRepo.insertEvent({
      userId,
      deviceId,
      eventId: 'evt-1',
      clientEventId: 'cevt-1',
      knowledgeBlockId: 'kb-1',
      action: 'REVIEW',
      rating: 'EASY',
      reviewedAt: nowIso,
      clientLocalDate: null,
      elapsedDays: 0,
      scheduledDays: 6,
      durationSeconds: 12,
      contentHash: hash,
      undoneAt: null,
      undoClientEventId: null,
      beforeStateJson: null,
      syncSeq: 1,
    })

    const fromService = await query.getSubjectStats(userId, deviceId, 'sub-1', 7, 'Asia/Shanghai')
    const fromFacade = await LocalSubjectStats.compute(sqlite, userId, deviceId, 'sub-1', 7, 'Asia/Shanghai')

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
      description: 'Submit lab safety receipt to department',
      status: 'DONE',
      completedAt: '2026-10-08T08:00:00.000Z',
    }, { version: 1 })

    const subjectlessSearch = await query.searchLocal(userId, { query: 'Errand' })
    assert.deepEqual(
      subjectlessSearch.items.map((item) => item.id).sort(),
      ['subjectless-done', 'subjectless-todo'],
    )

    const taskDescriptionSearch = await query.searchLocal(userId, { query: 'safety receipt', types: ['TASK'] })
    assert.deepEqual(taskDescriptionSearch.items.map((item) => item.id), ['subjectless-done'])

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

test('LocalQueryService.searchLocal deduplicates alias sources, excludes unsupported types, and normalizes source snippets', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'search-source-user'
    const deviceId = 'search-source-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: 'Physics' }, { version: 1 })
    await repo.upsert('SOURCE', 'src-local-1', {
      id: 'src-local-1',
      subjectId: 'sub-1',
      type: 'FILE',
      title: 'Canonical Paper.pdf',
      localSourceId: 'alias-paper',
      createdAt: '2026-10-08T01:00:00.000Z',
      updatedAt: '2026-10-08T02:00:00.000Z',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-server-alias', {
      id: 'src-server-alias',
      subjectId: 'sub-1',
      type: 'file',
      title: 'Canonical Paper.pdf',
      localSourceId: 'alias-paper',
      createdAt: '2026-10-08T01:00:00.000Z',
      updatedAt: '2026-10-08T02:00:00.000Z',
    }, { version: 2 })
    await repo.upsert('SOURCE', 'src-url-1', {
      id: 'src-url-1',
      subjectId: 'sub-1',
      type: 'URL',
      title: 'Canonical Reference Link',
      createdAt: '2026-10-08T01:10:00.000Z',
      updatedAt: '2026-10-08T03:00:00.000Z',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-text-1', {
      id: 'src-text-1',
      subjectId: 'sub-1',
      type: 'TEXT',
      title: 'Canonical Text Extract',
      createdAt: '2026-10-08T01:05:00.000Z',
      updatedAt: '2026-10-08T02:30:00.000Z',
    }, { version: 1 })
    await sqlite.execute(
      `INSERT INTO sources
        (user_id, source_id, subject_id, type, title, version, sync_status, deleted_at, created_at, updated_at, payload)
       VALUES
        ($1, 'src-invalid-1', 'sub-1', 'UNSUPPORTED', 'Canonical Unsupported', 1, 'synced', NULL, '2026-10-08T01:20:00.000Z', '2026-10-08T04:00:00.000Z', '{"id":"src-invalid-1","subjectId":"sub-1","type":"UNSUPPORTED","title":"Canonical Unsupported"}')`,
      [userId],
    )

    const result = await query.searchLocal(userId, { query: 'Canonical', types: ['SOURCE'], limit: 5 })
    assert.deepEqual(
      result.items.map((item) => ({ id: item.id, snippet: item.snippet })),
      [
        { id: 'src-url-1', snippet: 'URL' },
        { id: 'src-text-1', snippet: 'TEXT' },
        { id: 'src-server-alias', snippet: 'FILE' },
      ],
    )
  } finally {
    sqlite.close()
  }
})

test('classifyReviewCard treats empty or mismatched content_hash as learning rather than due', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'null-hash-user'
    const deviceId = 'null-hash-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-1', { id: 'sub-1', name: 'NullHash' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-1', { id: 'kb-1', subjectId: 'sub-1', title: 'Block', content: 'Body v1' }, { version: 1 })

    await sqlite.execute(
      `INSERT INTO review_states (
        user_id, device_id, knowledge_block_id, subject_id, state, difficulty, stability,
        due_at, content_hash, updated_at
      ) VALUES ($1, $2, 'kb-1', 'sub-1', 'REVIEW', 5.0, 4.0, '2026-01-01T00:00:00.000Z', '', '2026-10-01T00:00:00.000Z')`,
      [userId, deviceId],
    )

    const summary = await query.getAllSubjectsReviewSummary(userId, deviceId)
    assert.deepEqual(summary['sub-1'], {
      dueCount: 0,
      pendingLearningCount: 1,
      reviewingCount: 0,
      masteredCount: 0,
      totalCount: 1,
      concluded: false,
      courseEndDate: null,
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

    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-active', { id: 'kb-active', subjectId: 'sub-a', title: 'Active', content: 'body 1' }, { version: 1 })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-gone', { id: 'kb-gone', subjectId: 'sub-del', title: 'Gone', content: 'old' }, { version: 1, deletedAt: '2026-10-09T00:00:00.000Z' })

    const activeHash = computeKnowledgeBlockContentHashSync({ content: 'body 1' })
    await reviewRepo.enqueueIntent({
      intentId: 'intent-conflict-1',
      userId,
      deviceId,
      kind: 'RECORD',
      targetId: 'kb-active',
      payload: {
        clientEventId: 'evt-conflict-1',
        knowledgeBlockId: 'kb-active',
        action: 'REVIEW',
        rating: 'GOOD',
        reviewedAt: '2026-10-08T05:00:00.000Z',
        contentHash: activeHash,
      },
      status: 'conflict',
      errorCode: 'CONFLICT',
      createdAt: '2026-10-08T05:00:00.000Z',
    })

    // Historical completed review belonging to deleted KB and deleted subject
    const goneHash = computeKnowledgeBlockContentHashSync({ content: 'old' })
    await reviewRepo.upsertState({
      userId,
      deviceId,
      knowledgeBlockId: 'kb-gone',
      subjectId: 'sub-del',
      knowledgeBlockVersion: 1,
      state: 'REVIEW',
      difficulty: 5.0,
      stability: 5.0,
      dueAt: '2026-10-20T00:00:00.000Z',
      lastReviewedAt: '2026-10-08T06:00:00+00:00',
      reps: 1,
      lapses: 0,
      lastEventId: 'rev-gone-1',
      contentHash: goneHash,
      syncSeq: 1,
      version: 2,
      updatedAt: '2026-10-08T07:00:05+00:00',
    })
    await reviewRepo.insertEvent({
      userId,
      deviceId,
      eventId: 'rev-gone-1',
      clientEventId: 'cevt-gone-1',
      knowledgeBlockId: 'kb-gone',
      action: 'REVIEW',
      rating: 'GOOD',
      reviewedAt: '2026-10-08T07:00:00+00:00',
      clientLocalDate: null,
      elapsedDays: 1,
      scheduledDays: 4,
      durationSeconds: 5,
      contentHash: goneHash,
      undoneAt: null,
      undoClientEventId: null,
      beforeStateJson: null,
      syncSeq: 2,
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

    // Verify persisted event round-trip in ReviewRepository
    const normalizedRow = sqlite.raw.prepare(
      'SELECT reviewed_at FROM review_events WHERE user_id = ? AND device_id = ? AND event_id = ?',
    ).get(userId, deviceId, 'rev-gone-1')
    assert.equal(normalizedRow.reviewed_at, '2026-10-08T07:00:00+00:00')
    const event = await reviewRepo.getEventByClientId(userId, deviceId, 'cevt-gone-1')
    assert.equal(event?.reviewedAt, '2026-10-08T07:00:00+00:00')
  } finally {
    sqlite.close()
  }
})

test('createStructuredLocalSchema rejects incompatible pre-v18 databases with LOCAL_SCHEMA_REBUILD_REQUIRED', async () => {
  const sqlite = createRawTestSqlite()
  try {
    await sqlite.execute('CREATE TABLE local_schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
    await sqlite.execute("INSERT INTO local_schema_migrations (version, applied_at) VALUES (17, '2026-12-01T00:00:00.000Z')")

    await assert.rejects(
      () => createStructuredLocalSchema(sqlite),
      /LOCAL_SCHEMA_REBUILD_REQUIRED/,
    )
    const tables = sqlite.raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name)
    assert.deepEqual(tables, ['local_schema_migrations'])
  } finally {
    sqlite.close()
  }
})

test('searchLocal preserves sort_key order for SUBJECT-only search and getSubjectOverviewStaleness accepts FAILED-retry or partial usable file overviews', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'order-user'
    const deviceId = 'order-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-early', {
      id: 'sub-early',
      name: 'Algorithms Early',
      sortKey: 'a',
      updatedAt: '2026-10-08T01:00:00.000Z',
    }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-late', {
      id: 'sub-late',
      name: 'Algorithms Late',
      sortKey: 'b',
      updatedAt: '2026-10-09T12:00:00.000Z',
    }, { version: 1 })

    const subjectOnly = await query.searchLocal(userId, { query: 'Algorithms', types: ['SUBJECT'] })
    assert.deepEqual(subjectOnly.items.map((item) => item.id), ['sub-early', 'sub-late'])

    await repo.upsert('SOURCE', 'src-failed-retry', {
      id: 'src-failed-retry',
      subjectId: 'sub-early',
      type: 'FILE',
      title: 'Notes.pdf',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-1',
    }, { version: 1 })
    await repo.upsert('SOURCE', 'src-outline-only', {
      id: 'src-outline-only',
      subjectId: 'sub-early',
      type: 'FILE',
      title: 'Slides.pdf',
      ingestionStatus: 'READY',
      ingestionRevision: 'rev-1',
    }, { version: 1 })

    await sqlite.execute(
      `INSERT INTO ai_overview_cache
        (user_id, device_id, scope_type, scope_id, revision_key, schema_version, title, outline_markdown, summary_markdown, status, error_code, updated_at)
       VALUES
        ($1, $2, 'FILE', 'src-failed-retry', 'rev-1', 2, 'Notes', '# Retry kept outline', 'Retry kept summary', 'FAILED', 'MODEL_TIMEOUT', '2026-10-08T02:00:00.000Z'),
        ($1, $2, 'FILE', 'src-outline-only', 'rev-1', 2, 'Slides', '# Outline only', NULL, 'READY', NULL, '2026-10-08T02:00:00.000Z')`,
      [userId, deviceId],
    )

    const expectedFp = computeSubjectInputFingerprintSync([
      {
        sourceId: 'src-failed-retry',
        ingestionRevision: 'rev-1',
        outlineMarkdown: '# Retry kept outline',
        summaryMarkdown: 'Retry kept summary',
      },
      {
        sourceId: 'src-outline-only',
        ingestionRevision: 'rev-1',
        outlineMarkdown: '# Outline only',
        summaryMarkdown: null,
      },
    ])
    await sqlite.execute(
      `INSERT INTO ai_overview_cache
        (user_id, device_id, scope_type, scope_id, revision_key, schema_version, title, outline_markdown, summary_markdown, input_fingerprint, status, updated_at)
       VALUES ($1, $2, 'SUBJECT', 'sub-early', 'subject-v1', 2, 'Algorithms Early', '# Out', 'Sum', $3, 'READY', '2026-10-08T03:00:00.000Z')`,
      [userId, deviceId, expectedFp],
    )

    const staleness = await query.getSubjectOverviewStaleness(userId, deviceId, 'sub-early')
    assert.equal(staleness.isStale, false)
    assert.equal(staleness.reason, 'CURRENT')
    assert.equal(staleness.currentFingerprint, expectedFp)
  } finally {
    sqlite.close()
  }
})

test('getSubjectStates follows moved KB subject and deleting old subject preserves moved review state', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'move-kb-user'
    const deviceId = 'move-kb-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const reviewRepo = new ReviewRepository(sqlite)

    await repo.upsert('SUBJECT', 'sub-old', { id: 'sub-old', name: 'Old' }, { version: 1 })
    await repo.upsert('SUBJECT', 'sub-new', { id: 'sub-new', name: 'New' }, { version: 1 })
    const hash = computeKnowledgeBlockContentHashSync({ content: 'moved content' })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-moved', {
      id: 'kb-moved',
      subjectId: 'sub-old',
      title: 'Moved Card',
      content: 'moved content',
    }, { version: 1 })
    await reviewRepo.upsertState({
      userId,
      deviceId,
      knowledgeBlockId: 'kb-moved',
      subjectId: 'sub-old',
      state: 'REVIEW',
      difficulty: 4.5,
      stability: 12.0,
      dueAt: '2026-10-20T00:00:00.000Z',
      lastReviewedAt: '2026-10-08T00:00:00.000Z',
      reps: 2,
      lapses: 0,
      lastEventId: 'evt-moved',
      lastClientEventId: null,
      contentHash: hash,
      knowledgeBlockVersion: 1,
      syncSeq: 1,
      version: 1,
      updatedAt: '2026-10-08T00:00:00.000Z',
    })

    // Move KB from sub-old to sub-new without updating denormalized review_states.subject_id
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-moved', {
      id: 'kb-moved',
      subjectId: 'sub-new',
      title: 'Moved Card',
      content: 'moved content',
    }, { version: 2 })

    assert.equal((await reviewRepo.getSubjectStates(userId, deviceId, 'sub-old')).length, 0)
    const newStates = await reviewRepo.getSubjectStates(userId, deviceId, 'sub-new')
    assert.equal(newStates.length, 1)
    assert.equal(newStates[0].subjectId, 'sub-new')
    assert.equal(newStates[0].stability, 12.0)

    // Deleting sub-old must NOT wipe the moved block's review state
    await repo.tombstoneSubjectChildren('sub-old')
    const preserved = await reviewRepo.getState(userId, deviceId, 'kb-moved')
    assert.equal(preserved?.stability, 12.0)
  } finally {
    sqlite.close()
  }
})

test('getDashboardSummary passes resolved timeZone into subject review summary for courseEndDate expiration', async () => {
  const sqlite = await createTestSqlDatabase()
  try {
    const userId = 'tz-dash-user'
    const deviceId = 'tz-dash-dev'
    const repo = new LocalRepository(userId, deviceId, { sql: sqlite })
    const reviewRepo = new ReviewRepository(sqlite)
    const query = new LocalQueryService(sqlite)

    await repo.upsert('SUBJECT', 'sub-tz', { id: 'sub-tz', name: 'TZ Subject' }, { version: 1 })
    const hash = computeKnowledgeBlockContentHashSync({ content: 'tz card' })
    await repo.upsert('KNOWLEDGE_BLOCK', 'kb-tz', {
      id: 'kb-tz',
      subjectId: 'sub-tz',
      title: 'TZ Card',
      content: 'tz card',
    }, { version: 1 })
    await reviewRepo.upsertState({
      userId,
      deviceId,
      knowledgeBlockId: 'kb-tz',
      subjectId: 'sub-tz',
      state: 'REVIEW',
      difficulty: 4.5,
      stability: 3.0,
      dueAt: '2026-10-10T00:00:00.000Z',
      lastReviewedAt: '2026-10-07T00:00:00.000Z',
      reps: 1,
      lapses: 0,
      lastEventId: null,
      lastClientEventId: null,
      contentHash: hash,
      knowledgeBlockVersion: 1,
      syncSeq: 1,
      version: 1,
      updatedAt: '2026-10-07T00:00:00.000Z',
    })
    await reviewRepo.upsertSubjectSetting({
      userId,
      deviceId,
      subjectId: 'sub-tz',
      courseEndDate: '2026-10-10',
      concluded: false,
      concludedAt: null,
      syncSeq: 2,
      version: 1,
      updatedAt: '2026-10-07T00:00:00.000Z',
    })

    // 2026-10-10T20:00:00Z is 2026-10-10 in UTC (not expired -> due) and 2026-10-11 in Asia/Shanghai (expired -> concluded)
    const nowMs = Date.parse('2026-10-10T20:00:00.000Z')
    const utcSummary = await query.getDashboardSummary(userId, deviceId, { nowMs, timeZone: 'UTC' })
    const shanghaiSummary = await query.getDashboardSummary(userId, deviceId, { nowMs, timeZone: 'Asia/Shanghai' })
    assert.equal(utcSummary.overview.dueReviews, 1)
    assert.equal(shanghaiSummary.overview.dueReviews, 0)
  } finally {
    sqlite.close()
  }
})
