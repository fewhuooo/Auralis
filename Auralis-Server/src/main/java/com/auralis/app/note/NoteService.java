package com.auralis.app.note;

import com.auralis.app.note.internal.persistence.NoteEntity;
import com.auralis.app.note.internal.persistence.NoteRepository;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.domain.ResourceChangeDeferral;
import com.auralis.app.shared.domain.ResourceChangedEvent;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.source.SourceService;
import com.auralis.app.source.SourceSubjectChangedEvent;
import com.auralis.app.subject.SubjectLockCoordinator;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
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
        if (!Objects.equals(entity.getSubjectId(), subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note subject changed while being deleted");
        }
        requireVersion(entity, baseVersion);
        ResourceChangeDeferral.defer(() -> {
            entity.softDelete();
            noteRepository.saveAndFlush(entity);
            publishChange(userId, view(entity), "DELETE");
            eventPublisher.publishEvent(new ResourceDeletedEvent(userId, ResourceType.NOTE, id));
        });
    }

    @EventListener
    @Order(Ordered.LOWEST_PRECEDENCE - 1)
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

    @EventListener
    @Transactional
    public void onSourceSubjectChanged(SourceSubjectChangedEvent event) {
        if (Objects.equals(event.oldSubjectId(), event.newSubjectId())) {
            return;
        }
        noteRepository.findAllForUpdateByUserIdAndSourceIdAndDeletedAtIsNullOrderByIdAsc(
                        event.userId(), event.sourceId())
                .forEach(note -> {
                    if (Objects.equals(note.getSubjectId(), event.newSubjectId())) {
                        return;
                    }
                    note.update(
                            event.newSubjectId(), note.getSourceId(), note.getNoteKind(),
                            note.getTitle(), note.getContentMarkdown(), note.getSourceIngestionRevision());
                    NoteView result = view(noteRepository.saveAndFlush(note));
                    publishChange(event.userId(), result, "UPDATE");
                });
    }

    @Transactional(noRollbackFor = DomainException.class)
    public NoteView restore(UUID userId, UUID id, long baseVersion) {
        var currentLinks = noteRepository.findMutationLinks(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
        List<UUID> ownerSubjectIds = new ArrayList<>();
        ownerSubjectIds.add(currentLinks.getSubjectId());
        if (currentLinks.getSourceId() != null) {
            ownerSubjectIds.add(sourceService.ownerSubjectIdForMutation(userId, currentLinks.getSourceId()));
        }
        subjectLockCoordinator.lockSubjects(userId, ownerSubjectIds);
        NoteEntity entity = noteRepository.findForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Note was not found"));
        if (!entity.getSubjectId().equals(currentLinks.getSubjectId())
                || !Objects.equals(entity.getSourceId(), currentLinks.getSourceId())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Note links changed while being restored");
        }
        if (entity.getDeletedAt() == null) {
            throw new DomainException("MUTATION_REJECTED", "Note is not deleted");
        }
        requireVersion(entity, baseVersion);
        if (entity.getSourceId() != null) {
            sourceService.requireActiveSourceForMutation(userId, entity.getSourceId(), entity.getSubjectId());
        }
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
}
