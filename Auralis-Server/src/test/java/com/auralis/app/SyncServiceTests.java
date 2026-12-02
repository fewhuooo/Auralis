package com.auralis.app;

import com.auralis.app.support.AuthTestAccounts;
import com.auralis.app.sync.ChangeLogPage;
import com.auralis.app.sync.ChangeLogService;
import com.auralis.app.sync.MutationDecision;
import com.auralis.app.sync.SyncRetentionService;
import com.auralis.app.sync.SyncCursor;
import com.auralis.app.sync.SyncMutation;
import com.auralis.app.sync.SyncMutationType;
import com.auralis.app.sync.SyncResourceType;
import com.auralis.app.sync.SyncService;
import com.auralis.app.identity.AuthResult;
import com.auralis.app.identity.DeviceCommand;
import com.auralis.app.identity.DevicePlatform;
import com.auralis.app.identity.IdentityService;
import com.auralis.app.knowledge.KnowledgeBlockCommand;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.source.SourceCommand;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceType;
import com.auralis.app.subject.SubjectCommand;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.task.TaskCommand;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskStatus;
import com.auralis.app.task.TaskView;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import io.micrometer.core.instrument.MeterRegistry;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;
import java.util.List;
import java.time.Instant;
import java.util.concurrent.Executors;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(classes = AuralisApplication.class)
@ActiveProfiles("test")
class SyncServiceTests {

    @Autowired
    private ChangeLogService changeLogService;

    @Autowired
    private SyncRetentionService syncRetentionService;

    @Autowired
    private MeterRegistry meterRegistry;

    @Autowired
    private SyncService syncService;

    @Autowired
    private IdentityService identityService;

    @Autowired
    private SubjectService subjectService;

    @Autowired
    private KnowledgeBlockService knowledgeBlockService;

    @Autowired
    private SourceService sourceService;

    @Autowired
    private TaskService taskService;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private JdbcTemplate jdbcTemplate;

    @Test
    @Transactional
    void allocatesMonotonicOwnerScopedCursorsAndPaginates() {
        UUID firstUser = insertUser("sync-first-" + UUID.randomUUID());
        UUID secondUser = insertUser("sync-second-" + UUID.randomUUID());

        changeLogService.record(firstUser, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("first"));
        changeLogService.record(firstUser, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.UPDATE, 1, null, new Payload("second"));
        changeLogService.record(secondUser, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("other"));

        ChangeLogPage page = changeLogService.pull(firstUser, new SyncCursor(0), 1);

        assertThat(page.changes()).hasSize(1);
        assertThat(page.changes().getFirst().cursor()).isEqualTo(1);
        assertThat(page.hasMore()).isTrue();
        assertThat(page.resetRequired()).isFalse();
        assertThat(changeLogService.latestCursor(firstUser).value()).isEqualTo(2);
        assertThat(changeLogService.latestCursor(secondUser).value()).isEqualTo(1);
    }

    @Test
    void allocatesUniqueCursorsForConcurrentOwnerChanges() throws Exception {
        UUID userId = insertUser("sync-concurrent-" + UUID.randomUUID());

        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> changeLogService.record(
                    userId, SyncResourceType.TASK, UUID.randomUUID(), SyncMutationType.CREATE,
                    0, null, new Payload("first")).cursor());
            var second = executor.submit(() -> changeLogService.record(
                    userId, SyncResourceType.TASK, UUID.randomUUID(), SyncMutationType.CREATE,
                    0, null, new Payload("second")).cursor());

            assertThat(java.util.stream.Stream.of(first.get(), second.get()).sorted().toList())
                    .containsExactly(1L, 2L);
        }
    }

    @Test
    @Transactional
    void recordsDeletedPayloadAndMutationType() {
        UUID userId = insertUser("sync-delete-" + UUID.randomUUID());
        UUID resourceId = UUID.randomUUID();

        var entry = changeLogService.record(userId, SyncResourceType.KNOWLEDGE_BLOCK, resourceId,
                SyncMutationType.DELETE, 4, java.time.Instant.parse("2026-08-13T00:00:00Z"),
                new Payload("deleted"));

        assertThat(entry.mutationType()).isEqualTo(SyncMutationType.DELETE);
        assertThat(entry.deletedAt()).isNotNull();
        assertThat(entry.payload()).contains("deleted");
    }

    @Test
    void directWriteAndSyncPushShareChangeLogAndReplayIdempotency() {
        AuthResult auth = register("sync-shared");
        UUID resourceId = UUID.randomUUID();
        var payload = objectMapper.createObjectNode()
                .put("name", "Physics")
                .putNull("description")
                .putNull("iconKey")
                .put("sortKey", "001");
        SyncMutation mutation = new SyncMutation("client-1", SyncResourceType.SUBJECT, resourceId,
                SyncMutationType.CREATE, 0, payload);

        var first = syncService.push(auth.user().id(), auth.serverDeviceId(), java.util.List.of(mutation)).getFirst();
        var replay = syncService.push(auth.user().id(), auth.serverDeviceId(), java.util.List.of(mutation)).getFirst();
        subjectService.update(auth.user().id(), resourceId, 0,
                new SubjectCommand("Physics Updated", null, null, "001"));
        var conflict = syncService.push(auth.user().id(), auth.serverDeviceId(), java.util.List.of(
                new SyncMutation("client-2", SyncResourceType.SUBJECT, resourceId,
                        SyncMutationType.UPDATE, 0, payload))).getFirst();

        assertThat(first.decision()).isEqualTo(com.auralis.app.sync.MutationDecision.APPLIED);
        assertThat(replay.decision()).isEqualTo(first.decision());
        assertThat(replay.recordedAt()).isEqualTo(first.recordedAt());
        assertThat(conflict.decision()).isEqualTo(com.auralis.app.sync.MutationDecision.CONFLICT);
        assertThat(changeLogService.latestCursor(auth.user().id()).value()).isEqualTo(2);
    }

    @Test
    void editsKnowledgeBlockWithDeletedSourceWhileRejectingInvalidNewLinks() {
        AuthResult auth = register("sync-knowledge");
        UUID userId = auth.user().id();
        UUID subjectId = subjectService.create(userId, new SubjectCommand("Notes", null, null, "001")).id();
        UUID sourceSubjectId = subjectService.create(userId, new SubjectCommand("Sources", null, null, "002")).id();
        var source = sourceService.create(userId, new SourceCommand(
                sourceSubjectId, SourceType.TEXT, "Source", null, null, "Original text", null));
        var linkedBlock = knowledgeBlockService.create(userId, new KnowledgeBlockCommand(
                subjectId, source.id(), "Original", "Original text", null));
        var unlinkedBlock = knowledgeBlockService.create(userId, new KnowledgeBlockCommand(
                subjectId, null, "Unlinked", "Standalone text", null));
        UUID otherUserId = register("sync-knowledge-other").user().id();
        UUID otherSubjectId = subjectService.create(otherUserId,
                new SubjectCommand("Private notes", null, null, "001")).id();
        var otherSource = sourceService.create(otherUserId, new SourceCommand(
                otherSubjectId, SourceType.TEXT, "Private source", null, null, "Private text", null));

        sourceService.delete(userId, source.id(), source.version());
        String beforeEditCursor = syncService.latestCursor(userId).encode();
        var editedPayload = objectMapper.createObjectNode()
                .put("subjectId", subjectId.toString())
                .put("sourceId", source.id().toString())
                .put("title", "Edited")
                .put("content", "Edited text")
                .put("colorOverride", "#112233");
        var applied = syncService.push(userId, auth.serverDeviceId(), List.of(
                new SyncMutation("edit", SyncResourceType.KNOWLEDGE_BLOCK, linkedBlock.id(),
                        SyncMutationType.UPDATE, linkedBlock.version(), editedPayload))).getFirst();

        assertThat(applied.decision()).isEqualTo(MutationDecision.APPLIED);
        var updated = knowledgeBlockService.get(userId, linkedBlock.id());
        assertThat(updated.sourceId()).isEqualTo(source.id());
        assertThat(updated.title()).isEqualTo("Edited");
        assertThat(updated.content()).isEqualTo("Edited text");
        assertThat(updated.colorOverride()).isEqualTo("#112233");
        assertThat(syncService.pull(userId, beforeEditCursor, 10).changes()).singleElement().satisfies(change -> {
            assertThat(change.resourceId()).isEqualTo(linkedBlock.id());
            assertThat(change.mutationType()).isEqualTo(SyncMutationType.UPDATE);
            assertThat(objectMapper.readTree(change.payload()).path("content").asText()).isEqualTo("Edited text");
        });

        var foreignPayload = editedPayload.deepCopy().put("sourceId", otherSource.id().toString());
        var movePayload = editedPayload.deepCopy().put("subjectId", sourceSubjectId.toString());
        var rejections = syncService.push(userId, auth.serverDeviceId(), List.of(
                new SyncMutation("create-deleted-source", SyncResourceType.KNOWLEDGE_BLOCK, UUID.randomUUID(),
                        SyncMutationType.CREATE, 0, editedPayload),
                new SyncMutation("create-foreign-source", SyncResourceType.KNOWLEDGE_BLOCK, UUID.randomUUID(),
                        SyncMutationType.CREATE, 0, foreignPayload),
                new SyncMutation("link-deleted-source", SyncResourceType.KNOWLEDGE_BLOCK, unlinkedBlock.id(),
                        SyncMutationType.UPDATE, unlinkedBlock.version(), editedPayload),
                new SyncMutation("link-foreign-source", SyncResourceType.KNOWLEDGE_BLOCK, unlinkedBlock.id(),
                        SyncMutationType.UPDATE, unlinkedBlock.version(), foreignPayload),
                new SyncMutation("move-with-deleted-source", SyncResourceType.KNOWLEDGE_BLOCK, linkedBlock.id(),
                        SyncMutationType.UPDATE, updated.version(), movePayload)));

        assertThat(rejections).allSatisfy(result -> {
            assertThat(result.decision()).isEqualTo(MutationDecision.REJECTED);
            assertThat(result.code()).isEqualTo("RESOURCE_NOT_FOUND");
        });
    }

    @Test
    void hashMismatchDoesNotAbortTheRemainingPushBatch() {
        AuthResult auth = register("sync-batch");
        UUID firstId = UUID.randomUUID();
        UUID secondId = UUID.randomUUID();
        var firstPayload = objectMapper.createObjectNode()
                .put("name", "First")
                .put("sortKey", "001");
        var secondPayload = objectMapper.createObjectNode()
                .put("name", "Second")
                .put("sortKey", "002");

        SyncMutation original = new SyncMutation("same-id", SyncResourceType.SUBJECT, firstId,
                SyncMutationType.CREATE, 0, firstPayload);
        syncService.push(auth.user().id(), auth.serverDeviceId(), java.util.List.of(original));

        var results = syncService.push(auth.user().id(), auth.serverDeviceId(), java.util.List.of(
                new SyncMutation("same-id", SyncResourceType.SUBJECT, firstId,
                        SyncMutationType.CREATE, 0, secondPayload),
                new SyncMutation("second-id", SyncResourceType.SUBJECT, secondId,
                        SyncMutationType.CREATE, 0, secondPayload)));

        assertThat(results).hasSize(2);
        assertThat(results.getFirst().decision()).isEqualTo(com.auralis.app.sync.MutationDecision.REJECTED);
        assertThat(results.getFirst().code()).isEqualTo("MUTATION_REJECTED");
        assertThat(results.get(1).decision()).isEqualTo(com.auralis.app.sync.MutationDecision.APPLIED);
    }

    @Test
    void syncTaskCreateAndUpdateAllowOverlapsOptionalSubjectAndLocation() {
        AuthResult auth = register("sync-task-flex");
        UUID subjectId = subjectService.create(auth.user().id(), new SubjectCommand(
                "Schedule", null, null, "001")).id();
        Instant start = Instant.parse("2026-09-25T08:00:00Z");
        taskService.create(auth.user().id(), new TaskCommand(
                subjectId, "First", null, TaskStatus.TODO, start, null, 60, "001"));
        UUID overlapTaskId = UUID.randomUUID();
        var createPayload = objectMapper.createObjectNode()
                .putNull("subjectId")
                .put("title", "Overlap standalone")
                .put("status", "TODO")
                .put("scheduledAt", "2026-09-25T08:15:00Z")
                .put("dueAt", "2026-09-25T08:20:00Z")
                .put("durationMinutes", 45)
                .put("location", "Lab 204");
        SyncMutation createMutation = new SyncMutation("sync-task-flex-create", SyncResourceType.TASK,
                overlapTaskId, SyncMutationType.CREATE, 0, createPayload);

        var createdResult = syncService.push(auth.user().id(), auth.serverDeviceId(), List.of(createMutation)).getFirst();

        assertThat(createdResult.decision()).isEqualTo(MutationDecision.APPLIED);
        var createdTask = taskService.get(auth.user().id(), overlapTaskId);
        assertThat(createdTask.subjectId()).isNull();
        assertThat(createdTask.location()).isEqualTo("Lab 204");

        var updatePayload = objectMapper.createObjectNode()
                .put("subjectId", subjectId.toString())
                .put("title", "Moved standalone")
                .put("status", "TODO")
                .put("scheduledAt", "2026-09-25T23:45:00Z")
                .put("durationMinutes", 30)
                .putNull("location");
        SyncMutation updateMutation = new SyncMutation("sync-task-flex-update", SyncResourceType.TASK,
                overlapTaskId, SyncMutationType.UPDATE, createdTask.version(), updatePayload);

        var updatedResult = syncService.push(auth.user().id(), auth.serverDeviceId(), List.of(updateMutation)).getFirst();

        assertThat(updatedResult.decision()).isEqualTo(MutationDecision.APPLIED);
        var updatedTask = taskService.get(auth.user().id(), overlapTaskId);
        assertThat(updatedTask.subjectId()).isEqualTo(subjectId);
        assertThat(updatedTask.location()).isNull();
        assertThat(updatedTask.scheduledAt()).isEqualTo(Instant.parse("2026-09-25T23:45:00Z"));
        assertThat(taskService.list(auth.user().id(), null, 200).items()).hasSize(2);
    }

    @Test
    void syncTaskPushRejectsOversizedTextFieldsWithValidationFailedWithoutAbortingBatch() {
        AuthResult auth = register("sync-task-size");
        UUID oversizedTitleId = UUID.randomUUID();
        UUID oversizedDescId = UUID.randomUUID();
        UUID oversizedSortKeyId = UUID.randomUUID();
        UUID oversizedLocationId = UUID.randomUUID();
        UUID validTaskId = UUID.randomUUID();

        var oversizedTitlePayload = objectMapper.createObjectNode()
                .put("title", "t".repeat(241))
                .put("status", "TODO")
                .put("durationMinutes", 30);
        var oversizedDescPayload = objectMapper.createObjectNode()
                .put("title", "Valid title for desc check")
                .put("description", "d".repeat(4001))
                .put("status", "TODO")
                .put("durationMinutes", 30);
        var oversizedSortKeyPayload = objectMapper.createObjectNode()
                .put("title", "Valid title for sortKey check")
                .put("sortKey", "k".repeat(129))
                .put("status", "TODO")
                .put("durationMinutes", 30);
        var oversizedLocationPayload = objectMapper.createObjectNode()
                .put("title", "Valid title for location check")
                .put("location", "l".repeat(201))
                .put("status", "TODO")
                .put("durationMinutes", 30);
        var validPayload = objectMapper.createObjectNode()
                .put("title", "Valid task")
                .put("status", "TODO")
                .put("durationMinutes", 30);

        var results = syncService.push(auth.user().id(), auth.serverDeviceId(), List.of(
                new SyncMutation("task-size-title", SyncResourceType.TASK, oversizedTitleId,
                        SyncMutationType.CREATE, 0, oversizedTitlePayload),
                new SyncMutation("task-size-desc", SyncResourceType.TASK, oversizedDescId,
                        SyncMutationType.CREATE, 0, oversizedDescPayload),
                new SyncMutation("task-size-sort", SyncResourceType.TASK, oversizedSortKeyId,
                        SyncMutationType.CREATE, 0, oversizedSortKeyPayload),
                new SyncMutation("task-size-loc", SyncResourceType.TASK, oversizedLocationId,
                        SyncMutationType.CREATE, 0, oversizedLocationPayload),
                new SyncMutation("task-size-valid", SyncResourceType.TASK, validTaskId,
                        SyncMutationType.CREATE, 0, validPayload)));

        assertThat(results).hasSize(5);
        assertThat(results.subList(0, 4)).allSatisfy(result -> {
            assertThat(result.decision()).isEqualTo(MutationDecision.REJECTED);
            assertThat(result.code()).isEqualTo("VALIDATION_FAILED");
        });
        assertThat(results.get(4).decision()).isEqualTo(MutationDecision.APPLIED);

        TaskView validTask = taskService.get(auth.user().id(), validTaskId);
        assertThat(validTask.title()).isEqualTo("Valid task");

        var oversizedUpdatePayload = objectMapper.createObjectNode()
                .put("title", "u".repeat(241))
                .put("status", "TODO")
                .put("durationMinutes", 30);
        var updateResult = syncService.push(auth.user().id(), auth.serverDeviceId(), List.of(
                new SyncMutation("task-size-update", SyncResourceType.TASK, validTaskId,
                        SyncMutationType.UPDATE, validTask.version(), oversizedUpdatePayload))).getFirst();

        assertThat(updateResult.decision()).isEqualTo(MutationDecision.REJECTED);
        assertThat(updateResult.code()).isEqualTo("VALIDATION_FAILED");
        TaskView unchanged = taskService.get(auth.user().id(), validTaskId);
        assertThat(unchanged.title()).isEqualTo("Valid task");
        assertThat(unchanged.version()).isEqualTo(validTask.version());
    }

    @Test
    void concurrentReplayOfOneMutationAppliesTheDomainWriteOnce() throws Exception {
        AuthResult auth = register("sync-concurrent-push");
        UUID resourceId = UUID.randomUUID();
        var payload = objectMapper.createObjectNode()
                .put("name", "Concurrent subject")
                .put("sortKey", "001");
        SyncMutation mutation = new SyncMutation("concurrent-id", SyncResourceType.SUBJECT, resourceId,
                SyncMutationType.CREATE, 0, payload);

        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> syncService.push(
                    auth.user().id(), auth.serverDeviceId(), java.util.List.of(mutation)).getFirst());
            var second = executor.submit(() -> syncService.push(
                    auth.user().id(), auth.serverDeviceId(), java.util.List.of(mutation)).getFirst());

            var firstResult = first.get();
            var secondResult = second.get();
            assertThat(firstResult.decision()).isEqualTo(com.auralis.app.sync.MutationDecision.APPLIED);
            assertThat(secondResult.decision()).isEqualTo(firstResult.decision());
            assertThat(secondResult.changeCursor()).isEqualTo(firstResult.changeCursor());
            assertThat(changeLogService.latestCursor(auth.user().id()).value()).isEqualTo(1L);
            assertThat(subjectService.get(auth.user().id(), resourceId).name()).isEqualTo("Concurrent subject");
        }
    }

    @Test
    void cursorHighWaterMarkSurvivesRetentionCleanup() {
        UUID userId = insertUser("sync-retention-" + UUID.randomUUID());
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("before"));
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ?",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);

        syncRetentionService.purgeExpired();
        var afterCleanup = changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("after"));

        assertThat(afterCleanup.cursor()).isEqualTo(2L);
    }

    @Test
    void pullWithoutCursorDoesNotResetForEmptyOwnerOrCompleteOwnerHistory() {
        UUID otherUserId = insertUser("sync-initial-cursor-other-" + UUID.randomUUID());
        changeLogService.record(otherUserId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("other-owner-first"));
        UUID userId = insertUser("sync-initial-cursor-owner-" + UUID.randomUUID());
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("owner-first"));

        ChangeLogPage page = syncService.pull(userId, null, 10);
        UUID emptyUserId = insertUser("sync-initial-cursor-empty-" + UUID.randomUUID());
        ChangeLogPage emptyPage = syncService.pull(emptyUserId, null, 10);

        assertThat(changeLogService.latestCursor(userId).value()).isEqualTo(1L);
        assertThat(page.resetRequired()).isFalse();
        assertThat(page.changes()).hasSize(1);
        assertThat(page.changes().getFirst().cursor()).isEqualTo(1L);
        assertThat(emptyPage.resetRequired()).isFalse();
        assertThat(emptyPage.changes()).isEmpty();
    }

    @Test
    void pullWithoutCursorRequiresSnapshotWhenRetentionRemovedPartOfOwnerHistory() {
        AuthResult auth = register("sync-reset-initial-cursor");
        UUID subjectId = subjectService.create(auth.user().id(), new SubjectCommand(
                "Expired subject", null, null, "001")).id();
        subjectService.delete(auth.user().id(), subjectId, 0);
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ? and cursor = 1",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), auth.user().id());
        syncRetentionService.purgeExpired();

        ChangeLogPage page = syncService.pull(auth.user().id(), null, 10);
        var snapshotPage = syncService.snapshotPage(auth.user().id(), SyncResourceType.SUBJECT, null, 100);

        assertThat(page.resetRequired()).isTrue();
        assertThat(page.changes()).isEmpty();
        assertThat(snapshotPage.latestCursor()).isEqualTo(changeLogService.latestCursor(auth.user().id()).encode());
        assertThat(snapshotPage.items()).anySatisfy(subject -> {
            var view = (com.auralis.app.subject.SubjectView) subject;
            assertThat(view.id()).isEqualTo(subjectId);
            assertThat(view.deletedAt()).isNotNull();
        });
    }

    @Test
    void pullWithoutCursorRequiresSnapshotWhenAllOwnerHistoryWasPurged() {
        UUID userId = insertUser("sync-purged-" + UUID.randomUUID());
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("expired"));
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ?",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);
        syncRetentionService.purgeExpired();

        ChangeLogPage page = syncService.pull(userId, null, 10);

        assertThat(changeLogService.latestCursor(userId).value()).isEqualTo(1L);
        assertThat(page.resetRequired()).isTrue();
        assertThat(page.changes()).isEmpty();
    }

    @Test
    void expiredCursorRequiresResetAfterRetentionGap() {
        UUID userId = insertUser("sync-reset-" + UUID.randomUUID());
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("old-1"));
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("old-2"));
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("retained"));
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ? and cursor < 3",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);

        syncRetentionService.purgeExpired();

        ChangeLogPage page = changeLogService.pull(userId, new SyncCursor(1), 10);
        assertThat(page.resetRequired()).isTrue();
        assertThat(page.changes()).isEmpty();
    }

    @Test
    void retentionCleanupPublishesPurgedRowsMetric() {
        UUID userId = insertUser("sync-metric-" + UUID.randomUUID());
        changeLogService.record(userId, SyncResourceType.TASK, UUID.randomUUID(),
                SyncMutationType.CREATE, 0, null, new Payload("old"));
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ?",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);

        double before = meterRegistry.get("auralis.sync.retention.purged").counter().count();
        syncRetentionService.purgeExpired();

        assertThat(meterRegistry.get("auralis.sync.retention.purged").counter().count())
                .isGreaterThan(before);
    }

    @Test
    void scheduledRetentionCleanupRunsDeleteQueriesInsideTransaction() {
        AuthResult auth = register("sync-scheduled-retention");
        UUID userId = auth.user().id();
        UUID resourceId = UUID.randomUUID();
        var payload = objectMapper.createObjectNode()
                .put("name", "Expired sync subject")
                .put("sortKey", "001");
        syncService.push(userId, auth.serverDeviceId(), java.util.List.of(
                new SyncMutation("expired-mutation", SyncResourceType.SUBJECT, resourceId,
                        SyncMutationType.CREATE, 0, payload)));
        jdbcTemplate.update("update change_log set created_at = ? where user_id = ?",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);
        jdbcTemplate.update("update inbound_mutations set created_at = ? where user_id = ?",
                java.time.Instant.parse("2020-01-01T00:00:00Z"), userId);

        syncRetentionService.scheduledPurgeExpired();

        assertThat(jdbcTemplate.queryForObject(
                "select count(*) from change_log where user_id = ?", Long.class, userId))
                .isZero();
        assertThat(jdbcTemplate.queryForObject(
                "select count(*) from inbound_mutations where user_id = ?", Long.class, userId))
                .isZero();
    }

    @Test
    void pushValidatesSubjectFieldLengthsWithoutBreakingBatch() {
        AuthResult auth = register("sync-subject-validation");
        UUID userId = auth.user().id();
        UUID validId = UUID.randomUUID();

        var oversizedName = objectMapper.createObjectNode().put("name", "n".repeat(121));
        var oversizedDesc = objectMapper.createObjectNode().put("name", "Valid").put("description", "d".repeat(2001));
        var oversizedIcon = objectMapper.createObjectNode().put("name", "Valid").put("iconKey", "i".repeat(65));
        var oversizedSort = objectMapper.createObjectNode().put("name", "Valid").put("sortKey", "s".repeat(129));
        var validCreate = objectMapper.createObjectNode().put("name", "Algebra").put("sortKey", "001");

        var pushResults = syncService.push(userId, auth.serverDeviceId(), List.of(
                new SyncMutation("sub-over-name", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, oversizedName),
                new SyncMutation("sub-over-desc", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, oversizedDesc),
                new SyncMutation("sub-over-icon", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, oversizedIcon),
                new SyncMutation("sub-over-sort", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, oversizedSort),
                new SyncMutation("sub-valid-create", SyncResourceType.SUBJECT, validId, SyncMutationType.CREATE, 0, validCreate)));

        assertThat(pushResults).hasSize(5);
        assertThat(pushResults.subList(0, 4)).allSatisfy(item -> {
            assertThat(item.decision()).isEqualTo(MutationDecision.REJECTED);
            assertThat(item.code()).isEqualTo("VALIDATION_FAILED");
        });
        assertThat(pushResults.get(4).decision()).isEqualTo(MutationDecision.APPLIED);

        var oversizedUpdate = objectMapper.createObjectNode().put("name", "u".repeat(121));
        var updateResult = syncService.push(userId, auth.serverDeviceId(), List.of(
                new SyncMutation("sub-over-update", SyncResourceType.SUBJECT, validId, SyncMutationType.UPDATE, 0, oversizedUpdate))).getFirst();
        assertThat(updateResult.decision()).isEqualTo(MutationDecision.REJECTED);
        assertThat(updateResult.code()).isEqualTo("VALIDATION_FAILED");
        assertThat(subjectService.get(userId, validId).name()).isEqualTo("Algebra");
    }

    @Test
    void snapshotPageContainsDeletedResourceTombstones() {
        AuthResult auth = register("sync-snapshot");
        UUID subjectId = subjectService.create(auth.user().id(), new SubjectCommand(
                "To delete", null, null, "001")).id();
        subjectService.delete(auth.user().id(), subjectId, 0);

        var snapshotPage = syncService.snapshotPage(auth.user().id(), SyncResourceType.SUBJECT, null, 100);

        assertThat(snapshotPage.items()).anySatisfy(subject -> {
            var view = (com.auralis.app.subject.SubjectView) subject;
            assertThat(view.id()).isEqualTo(subjectId);
            assertThat(view.deletedAt()).isNotNull();
        });
    }

    @Test
    void pushRejectsSubjectNulCharacterWithoutAbortingBatch() {
        AuthResult auth = register("sync-subject-nul");
        UUID userId = auth.user().id();
        UUID validId = UUID.randomUUID();
        var badName = objectMapper.createObjectNode().put("name", "Invalid\0Name");
        var badDesc = objectMapper.createObjectNode().put("name", "Valid").put("description", "bad\0desc");
        var validCreate = objectMapper.createObjectNode().put("name", "Geometry").put("sortKey", "001");

        var results = syncService.push(userId, auth.serverDeviceId(), List.of(
                new SyncMutation("sub-nul-name", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, badName),
                new SyncMutation("sub-nul-desc", SyncResourceType.SUBJECT, UUID.randomUUID(), SyncMutationType.CREATE, 0, badDesc),
                new SyncMutation("sub-nul-valid", SyncResourceType.SUBJECT, validId, SyncMutationType.CREATE, 0, validCreate)));

        assertThat(results).hasSize(3);
        assertThat(results.subList(0, 2)).allSatisfy(item -> {
            assertThat(item.decision()).isEqualTo(MutationDecision.REJECTED);
            assertThat(item.code()).isEqualTo("VALIDATION_FAILED");
        });
        assertThat(results.get(2).decision()).isEqualTo(MutationDecision.APPLIED);
        assertThat(subjectService.get(userId, validId).name()).isEqualTo("Geometry");
    }

    private AuthResult register(String prefix) {
        return AuthTestAccounts.register(identityService, prefix + "-" + UUID.randomUUID(), "phase-three-password",
                new DeviceCommand("device-" + UUID.randomUUID(), "Test Device", DevicePlatform.WEB));
    }

    private UUID insertUser(String username) {
        UUID id = UUID.randomUUID();
        jdbcTemplate.update(
                "insert into users(id, username, normalized_username, password_hash, status) "
                        + "values (?, ?, ?, ?, 'ACTIVE')",
                id, username, username, "{noop}phase-three-test");
        return id;
    }

    private record Payload(String value) {
    }
}
