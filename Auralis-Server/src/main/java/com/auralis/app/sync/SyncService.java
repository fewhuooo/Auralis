package com.auralis.app.sync;

import com.auralis.app.identity.IdentityService;
import com.auralis.app.knowledge.KnowledgeBlockService;
import com.auralis.app.knowledge.KnowledgeBlockView;
import com.auralis.app.note.NoteService;
import com.auralis.app.note.NoteView;
import com.auralis.app.relation.RelationService;
import com.auralis.app.relation.RelationView;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.pagination.CursorCodec;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceView;
import com.auralis.app.subject.SubjectService;
import com.auralis.app.subject.SubjectView;
import com.auralis.app.task.TaskService;
import com.auralis.app.task.TaskView;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class SyncService {
    private static final int MAX_SNAPSHOT_PAGE_LIMIT = 500;

    private final IdentityService identityService;
    private final ChangeLogService changeLogService;
    private final SyncMutationProcessor mutationProcessor;
    private final SubjectService subjectService;
    private final SourceService sourceService;
    private final KnowledgeBlockService knowledgeBlockService;
    private final NoteService noteService;
    private final TaskService taskService;
    private final RelationService relationService;

    public SyncService(
            IdentityService identityService,
            ChangeLogService changeLogService,
            SyncMutationProcessor mutationProcessor,
            SubjectService subjectService,
            SourceService sourceService,
            KnowledgeBlockService knowledgeBlockService,
            NoteService noteService,
            TaskService taskService,
            RelationService relationService) {
        this.identityService = identityService;
        this.changeLogService = changeLogService;
        this.mutationProcessor = mutationProcessor;
        this.subjectService = subjectService;
        this.sourceService = sourceService;
        this.knowledgeBlockService = knowledgeBlockService;
        this.noteService = noteService;
        this.taskService = taskService;
        this.relationService = relationService;
    }

    public List<SyncDtos.MutationResponse> push(UUID userId, UUID serverDeviceId, List<SyncMutation> mutations) {
        requireDevice(userId, serverDeviceId);
        return mutations.stream().map(mutation -> process(userId, serverDeviceId, mutation)).toList();
    }

    @Transactional(readOnly = true)
    public ChangeLogPage pull(UUID userId, String encodedCursor, int limit) {
        SyncCursor cursor = encodedCursor == null || encodedCursor.isBlank()
                ? new SyncCursor(0)
                : SyncCursor.decode(encodedCursor);
        return changeLogService.pull(userId, cursor, limit);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SyncDtos.SnapshotResponse snapshot(UUID userId) {
        return new SyncDtos.SnapshotResponse(
                changeLogService.latestCursor(userId).encode(),
                subjectService.listIncludingDeleted(userId),
                sourceService.listIncludingDeleted(userId),
                knowledgeBlockService.listIncludingDeleted(userId),
                taskService.listIncludingDeleted(userId),
                relationService.listIncludingDeleted(userId),
                noteService.listIncludingDeleted(userId));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SyncDtos.SnapshotPageResponse snapshotPage(
            UUID userId, SyncResourceType resourceType, String encodedCursor, int requestedLimit) {
        if (resourceType == null) {
            throw new DomainException("VALIDATION_FAILED", "resourceType is required");
        }
        int limit = Math.max(1, Math.min(requestedLimit, MAX_SNAPSHOT_PAGE_LIMIT));
        // Read latestCursor BEFORE the resource query inside REPEATABLE_READ so subsequent pulls never miss concurrent changes.
        String latestCursor = changeLogService.latestCursor(userId).encode();
        String scope = "snapshot-" + resourceType.name().toLowerCase(Locale.ROOT);
        UUID cursorId = encodedCursor == null || encodedCursor.isBlank()
                ? null
                : CursorCodec.decode(scope, encodedCursor).id();
        return switch (resourceType) {
            case SUBJECT -> pageResponse(latestCursor, resourceType, scope,
                    subjectService.listSnapshotPage(userId, cursorId, limit + 1), limit, SubjectView::id);
            case SOURCE -> pageResponse(latestCursor, resourceType, scope,
                    sourceService.listSnapshotPage(userId, cursorId, limit + 1), limit, SourceView::id);
            case KNOWLEDGE_BLOCK -> pageResponse(latestCursor, resourceType, scope,
                    knowledgeBlockService.listSnapshotPage(userId, cursorId, limit + 1), limit, KnowledgeBlockView::id);
            case TASK -> pageResponse(latestCursor, resourceType, scope,
                    taskService.listSnapshotPage(userId, cursorId, limit + 1), limit, TaskView::id);
            case RELATION -> pageResponse(latestCursor, resourceType, scope,
                    relationService.listSnapshotPage(userId, cursorId, limit + 1), limit, RelationView::id);
            case NOTE -> pageResponse(latestCursor, resourceType, scope,
                    noteService.listSnapshotPage(userId, cursorId, limit + 1), limit, NoteView::id);
        };
    }

    private <T> SyncDtos.SnapshotPageResponse pageResponse(
            String latestCursor,
            SyncResourceType resourceType,
            String scope,
            List<T> rows,
            int limit,
            java.util.function.Function<T, UUID> idExtractor) {
        boolean hasMore = rows.size() > limit;
        List<T> page = hasMore ? rows.subList(0, limit) : rows;
        String nextCursor = hasMore
                ? CursorCodec.encode(scope, "", Instant.EPOCH, idExtractor.apply(page.getLast()))
                : null;
        return new SyncDtos.SnapshotPageResponse(latestCursor, resourceType, page, nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public SyncCursor latestCursor(UUID userId) {
        return changeLogService.latestCursor(userId);
    }

    private SyncDtos.MutationResponse process(UUID userId, UUID serverDeviceId, SyncMutation mutation) {
        try {
            return mutationProcessor.process(userId, serverDeviceId, mutation);
        } catch (CoreResourceInsert.IdCollision exception) {
            // The failed INSERT has already rolled back. The rejection needs a new transaction.
            return mutationProcessor.recordRejection(userId, serverDeviceId, mutation, "MUTATION_REJECTED", null);
        } catch (DomainException exception) {
            return switch (exception.code()) {
                case "VALIDATION_FAILED", "RESOURCE_NOT_FOUND", "RESOURCE_DELETED", "RESOURCE_VERSION_CONFLICT",
                     "MUTATION_REJECTED" -> mutationProcessor.recordRejection(
                        userId, serverDeviceId, mutation, exception.code(), exception.current());
                default -> throw exception;
            };
        }
    }

    private void requireDevice(UUID userId, UUID serverDeviceId) {
        identityService.requireActiveDevice(userId, serverDeviceId);
    }

}
