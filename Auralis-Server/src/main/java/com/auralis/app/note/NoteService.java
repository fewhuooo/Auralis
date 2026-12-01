package com.auralis.app.note;

import com.auralis.app.note.internal.persistence.NoteEntity;
import com.auralis.app.note.internal.persistence.NoteRepository;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.domain.ResourceChangedEvent;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.pagination.CursorCodec;
import com.auralis.app.shared.pagination.CursorPage;
import com.auralis.app.source.SourceService;
import com.auralis.app.subject.SubjectLockCoordinator;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

@Service
public class NoteService {

    private final NoteRepository noteRepository;
    private final CoreResourceInsert resourceInsert;
    private final SubjectLockCoordinator subjectLockCoordinator;
    private final SourceService sourceService;
    private final ApplicationEventPublisher eventPublisher;

    public NoteService(
            NoteRepository noteRepository,
            CoreResourceInsert resourceInsert,
            SubjectLockCoordinator subjectLockCoordinator,
            SourceService sourceService,
            ApplicationEventPublisher eventPublisher) {
        this.noteRepository = noteRepository;
        this.resourceInsert = resourceInsert;
        this.subjectLockCoordinator = subjectLockCoordinator;
        this.sourceService = sourceService;
        this.eventPublisher = eventPublisher;
    }

    @Transactional
    public NoteView create(UUID userId, NoteCommand command) {
        return create(userId, UUID.randomUUID(), command);
    }

    @Transactional(noRollbackFor = DomainException.class)
    public NoteView create(UUID userId, UUID noteId, NoteCommand command) {
        UUID subjectId = requireField(command.subjectId(), "subjectId");
        NoteKind kind = requireField(command.noteKind(), "noteKind");
        String title = requiredTitle(command.title());
        String contentMarkdown = normalizeMarkdown(command.contentMarkdown());
        UUID sourceId = validateKindAndSourceShape(kind, command.sourceId());

        List<UUID> ownerSubjectIds = new ArrayList<>();
        ownerSubjectIds.add(subjectId);
        UUID sourceSubjectId = sourceId == null ? null : sourceService.ownerSubjectIdForMutation(userId, sourceId);
        if (sourceSubjectId != null) {
            ownerSubjectIds.add(sourceSubjectId);
        }
        subjectLockCoordinator.lockSubjects(userId, ownerSubjectIds);
        if (sourceId != null) {
            sourceService.requireActiveSourceForMutation(userId, sourceId, subjectId);
        }

        ensureUniqueKindSlot(userId, subjectId, sourceId, kind, null);

        NoteView result = view(resourceInsert.insert("notes", new NoteEntity(
                noteId, userId, subjectId, sourceId, kind, title, contentMarkdown, command.sourceIngestionRevision())));
        publishChange(userId, result, "CREATE");
        return result;
    }

    @Transactional(readOnly = true)
    public CursorPage<NoteView> list(UUID userId, UUID subjectId, String encodedCursor, int requestedLimit) {
        int limit = pageLimit(requestedLimit);
        String expectedSortKey = subjectId == null ? "" : subjectId.toString();
        CursorCodec.Cursor cursor = encodedCursor == null || encodedCursor.isBlank()
                ? null
                : CursorCodec.decode("notes", encodedCursor);
        if (cursor != null && !expectedSortKey.equals(cursor.sortKey())) {
            throw new DomainException("VALIDATION_FAILED", "Cursor is invalid");
        }
        var rows = subjectId == null
                ? (cursor == null
                        ? noteRepository.findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
                                userId, PageRequest.of(0, limit + 1))
                        : noteRepository.findPageAfter(
                                userId, cursor.updatedAt(), cursor.id(), PageRequest.of(0, limit + 1)))
                : (cursor == null
                        ? noteRepository.findAllByUserIdAndSubjectIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
                                userId, subjectId, PageRequest.of(0, limit + 1))
                        : noteRepository.findSubjectPageAfter(
                                userId, subjectId, cursor.updatedAt(), cursor.id(), PageRequest.of(0, limit + 1)));
        boolean hasMore = rows.size() > limit;
        var page = hasMore ? rows.subList(0, limit) : rows;
        String nextCursor = hasMore
                ? CursorCodec.encode("notes", expectedSortKey, page.getLast().getUpdatedAt(), page.getLast().getId())
                : null;
        return new CursorPage<>(page.stream().map(this::view).toList(), nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public List<NoteView> listIncludingDeleted(UUID userId) {
        return noteRepository.findAllByUserIdOrderByUpdatedAtDescIdAsc(userId)
                .stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public List<NoteView> listSnapshotPage(UUID userId, UUID lastId, int limit) {
        var pageRequest = PageRequest.of(0, Math.max(1, limit));
        var rows = lastId == null
                ? noteRepository.findByUserIdOrderByIdAsc(userId, pageRequest)
                : noteRepository.findByUserIdAndIdGreaterThanOrderByIdAsc(userId, lastId, pageRequest);
        return rows.stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public NoteView get(UUID userId, UUID id) {
        return view(active(userId, id));
    }

    @Transactional(noRollbackFor = DomainException.class)
    public NoteView update(UUID userId, UUID id, long baseVersion, NoteCommand command) {
        UUID nextSubjectId = requireField(command.subjectId(), "subjectId");
        NoteKind nextKind = requireField(command.noteKind(), "noteKind");
        String title = requiredTitle(command.title());
        String contentMarkdown = normalizeMarkdown(command.contentMarkdown());
        UUID nextSourceId = validateKindAndSourceShape(nextKind, command.sourceId());

        var currentLinks = noteRepository.findMutationLinks(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
        UUID currentSubjectId = currentLinks.getSubjectId();
        boolean retainingSource = currentSubjectId.equals(nextSubjectId)
                && Objects.equals(currentLinks.getSourceId(), nextSourceId);

        List<UUID> ownerSubjectIds = new ArrayList<>();
        ownerSubjectIds.add(currentSubjectId);
        ownerSubjectIds.add(nextSubjectId);
        UUID sourceSubjectId = nextSourceId == null
                ? null : sourceService.ownerSubjectIdForMutation(userId, nextSourceId);
        if (sourceSubjectId != null && !retainingSource) {
            ownerSubjectIds.add(sourceSubjectId);
        }
        subjectLockCoordinator.lockSubjects(userId, ownerSubjectIds);

        NoteEntity entity = activeForUpdate(userId, id);
        if (!entity.getSubjectId().equals(currentSubjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note subject changed while being updated");
        }
        requireVersion(entity, baseVersion);
        if (retainingSource && !Objects.equals(entity.getSourceId(), nextSourceId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note source changed while being updated",
                    view(entity));
        }
        if (!retainingSource && nextSourceId != null) {
            sourceService.requireActiveSourceForMutation(userId, nextSourceId, nextSubjectId);
        }

        ensureUniqueKindSlot(userId, nextSubjectId, nextSourceId, nextKind, entity.getId());

        entity.update(nextSubjectId, nextSourceId, nextKind, title, contentMarkdown, command.sourceIngestionRevision());
        NoteView result = view(noteRepository.saveAndFlush(entity));
        publishChange(userId, result, "UPDATE");
        return result;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public void delete(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        NoteEntity entity = activeForUpdate(userId, id);
        requireVersion(entity, baseVersion);
        entity.softDelete();
        noteRepository.saveAndFlush(entity);
        publishChange(userId, view(entity), "DELETE");
        eventPublisher.publishEvent(new ResourceDeletedEvent(userId, ResourceType.NOTE, id));
    }

    @EventListener
    @Transactional
    public void onSubjectDeleted(ResourceDeletedEvent event) {
        if (event.resourceType() != ResourceType.SUBJECT) {
            return;
        }
        noteRepository.findAllForUpdateByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(
                        event.userId(), event.resourceId())
                .forEach(note -> {
                    note.softDelete();
                    NoteView result = view(noteRepository.saveAndFlush(note));
                    publishChange(event.userId(), result, "DELETE");
                    eventPublisher.publishEvent(new ResourceDeletedEvent(
                            event.userId(), ResourceType.NOTE, note.getId()));
                });
    }

    @Transactional(noRollbackFor = DomainException.class)
    public NoteView restore(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        NoteEntity entity = noteRepository.findForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
        if (!entity.getSubjectId().equals(subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note subject changed while being restored");
        }
        if (entity.getDeletedAt() == null) {
            throw new DomainException("MUTATION_REJECTED", "Note is not deleted");
        }
        requireVersion(entity, baseVersion);
        ensureUniqueKindSlot(userId, entity.getSubjectId(), entity.getSourceId(), entity.getNoteKind(), entity.getId());
        entity.restore();
        NoteView result = view(noteRepository.saveAndFlush(entity));
        publishChange(userId, result, "RESTORE");
        return result;
    }

    private UUID ownerSubjectIdForMutation(UUID userId, UUID id) {
        return noteRepository.findSubjectIdByIdAndUserId(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
    }

    private NoteEntity active(UUID userId, UUID id) {
        return noteRepository.findByIdAndUserIdAndDeletedAtIsNull(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
    }

    private NoteEntity activeForUpdate(UUID userId, UUID id) {
        return noteRepository.findActiveForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
    }

    private void requireVersion(NoteEntity entity, long baseVersion) {
        if (entity.getVersion() != baseVersion) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note version does not match", view(entity));
        }
    }

    private UUID validateKindAndSourceShape(NoteKind kind, UUID sourceId) {
        if (kind == NoteKind.FILE_AI && sourceId == null) {
            throw new DomainException("VALIDATION_FAILED", "sourceId is required for FILE_AI notes");
        }
        if (kind == NoteKind.SUBJECT_AI && sourceId != null) {
            throw new DomainException("VALIDATION_FAILED", "sourceId must be omitted for SUBJECT_AI notes");
        }
        return sourceId;
    }

    private void ensureUniqueKindSlot(
            UUID userId, UUID subjectId, UUID sourceId, NoteKind kind, UUID selfId) {
        if (kind == NoteKind.FILE_AI) {
            noteRepository.findFirstByUserIdAndSourceIdAndNoteKindAndDeletedAtIsNull(
                            userId, sourceId, NoteKind.FILE_AI)
                    .filter(existing -> !Objects.equals(existing.getId(), selfId))
                    .ifPresent(existing -> {
                        throw new DomainException("MUTATION_REJECTED",
                                "An active AI initial note already exists for this source", view(existing));
                    });
        } else if (kind == NoteKind.SUBJECT_AI) {
            noteRepository.findFirstByUserIdAndSubjectIdAndNoteKindAndDeletedAtIsNull(
                            userId, subjectId, NoteKind.SUBJECT_AI)
                    .filter(existing -> !Objects.equals(existing.getId(), selfId))
                    .ifPresent(existing -> {
                        throw new DomainException("MUTATION_REJECTED",
                                "An active AI summary note already exists for this subject", view(existing));
                    });
        }
    }

    private <T> T requireField(T value, String field) {
        if (value == null) {
            throw new DomainException("VALIDATION_FAILED", field + " is required");
        }
        return value;
    }

    private String requiredTitle(String value) {
        if (value == null || value.isBlank()) {
            throw new DomainException("VALIDATION_FAILED", "title is required");
        }
        String trimmed = value.trim();
        if (trimmed.length() > 240) {
            throw new DomainException("VALIDATION_FAILED", "title must not exceed 240 characters");
        }
        return trimmed;
    }

    private String normalizeMarkdown(String value) {
        return value == null ? "" : value;
    }

    private NoteView view(NoteEntity entity) {
        return new NoteView(
                entity.getId(), entity.getSubjectId(), entity.getSourceId(), entity.getNoteKind(),
                entity.getTitle(), entity.getContentMarkdown(), entity.getSourceIngestionRevision(),
                entity.getVersion(), entity.getCreatedAt(), entity.getUpdatedAt(), entity.getDeletedAt());
    }

    private void publishChange(UUID userId, NoteView view, String mutationType) {
        eventPublisher.publishEvent(new ResourceChangedEvent(
                userId, ResourceType.NOTE, view.id(), mutationType, view.version(), view.deletedAt(), view));
    }

    private int pageLimit(int requestedLimit) {
        if (requestedLimit < 1 || requestedLimit > 200) {
            throw new DomainException("VALIDATION_FAILED", "limit must be between 1 and 200");
        }
        return requestedLimit;
    }
}
