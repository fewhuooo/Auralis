package com.auralis.app.knowledge;

import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.domain.ResourceChangeDeferral;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceChangedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.shared.domain.KnowledgeBlockContentChangedEvent;
import com.auralis.app.shared.domain.KnowledgeBlockSubjectChangedEvent;
import com.auralis.app.knowledge.internal.persistence.KnowledgeBlockEntity;
import com.auralis.app.knowledge.internal.persistence.KnowledgeBlockRepository;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.source.SourceService;
import com.auralis.app.shared.pagination.CursorCodec;
import com.auralis.app.shared.pagination.CursorPage;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.ArrayList;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

@Service
public class KnowledgeBlockService {

    private final KnowledgeBlockRepository knowledgeBlockRepository;
    private final CoreResourceInsert resourceInsert;
    private final SubjectLockCoordinator subjectLockCoordinator;
    private final SourceService sourceService;
    private final ApplicationEventPublisher eventPublisher;

    public KnowledgeBlockService(
            KnowledgeBlockRepository knowledgeBlockRepository,
            CoreResourceInsert resourceInsert,
            SubjectLockCoordinator subjectLockCoordinator,
            SourceService sourceService,
            ApplicationEventPublisher eventPublisher) {
        this.knowledgeBlockRepository = knowledgeBlockRepository;
        this.resourceInsert = resourceInsert;
        this.subjectLockCoordinator = subjectLockCoordinator;
        this.sourceService = sourceService;
        this.eventPublisher = eventPublisher;
    }

    @Transactional
    public KnowledgeBlockView create(UUID userId, KnowledgeBlockCommand command) {
        return create(userId, UUID.randomUUID(), command);
    }

    @Transactional(noRollbackFor = DomainException.class)
    public KnowledgeBlockView create(UUID userId, UUID blockId, KnowledgeBlockCommand command) {
        if (command == null || command.subjectId() == null) {
            throw new DomainException("VALIDATION_FAILED", "subjectId is required");
        }
        String title = required(command.title(), "title", 240);
        String content = required(command.content(), "content");
        String colorOverride = normalizedColorOverride(command.colorOverride());
        List<UUID> ownerSubjectIds = new ArrayList<>();
        ownerSubjectIds.add(command.subjectId());
        UUID sourceSubjectId = command.sourceId() == null
                ? null : sourceService.ownerSubjectIdForMutation(userId, command.sourceId());
        if (sourceSubjectId != null) ownerSubjectIds.add(sourceSubjectId);
        subjectLockCoordinator.lockSubjects(userId, ownerSubjectIds);
        validateSource(userId, command.sourceId(), sourceSubjectId);
        KnowledgeBlockView result = view(resourceInsert.insert("knowledge_blocks", new KnowledgeBlockEntity(
                blockId, userId, command.subjectId(), command.sourceId(), title,
                content, colorOverride)));
        publishChange(userId, result, "CREATE");
        return result;
    }

    @Transactional(readOnly = true)
    public CursorPage<KnowledgeBlockView> list(UUID userId, String encodedCursor, int requestedLimit) {
        int limit = pageLimit(requestedLimit);
        CursorCodec.Cursor cursor = encodedCursor == null || encodedCursor.isBlank()
                ? null
                : CursorCodec.decode("knowledge-blocks", encodedCursor);
        var rows = cursor == null
                ? knowledgeBlockRepository.findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
                        userId, PageRequest.of(0, limit + 1))
                : knowledgeBlockRepository.findPageAfter(
                        userId, cursor.updatedAt(), cursor.id(), PageRequest.of(0, limit + 1));
        boolean hasMore = rows.size() > limit;
        var page = hasMore ? rows.subList(0, limit) : rows;
        String nextCursor = hasMore
                ? CursorCodec.encode("knowledge-blocks", "", page.getLast().getUpdatedAt(), page.getLast().getId())
                : null;
        return new CursorPage<>(page.stream().map(this::view).toList(), nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public List<KnowledgeBlockView> listSnapshotPage(UUID userId, UUID lastId, int limit) {
        var pageRequest = PageRequest.of(0, Math.max(1, limit));
        var rows = lastId == null
                ? knowledgeBlockRepository.findByUserIdOrderByIdAsc(userId, pageRequest)
                : knowledgeBlockRepository.findByUserIdAndIdGreaterThanOrderByIdAsc(userId, lastId, pageRequest);
        return rows.stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public KnowledgeBlockView get(UUID userId, UUID id) {
        return view(active(userId, id));
    }

    /** Returns persisted versions (including soft-deleted blocks) within the caller's transaction snapshot. */
    @Transactional(readOnly = true)
    public Map<UUID, Long> findVersionsByIds(UUID userId, Collection<UUID> ids) {
        if (ids == null || ids.isEmpty()) {
            return Map.of();
        }
        Map<UUID, Long> versions = new HashMap<>();
        for (KnowledgeBlockRepository.BlockVersion row :
                knowledgeBlockRepository.findVersionsByUserIdAndIdIn(userId, ids)) {
            versions.put(row.getId(), row.getVersion());
        }
        return versions;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public KnowledgeBlockView requireActiveKnowledgeBlockForMutation(UUID userId, UUID id) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        return requireActiveKnowledgeBlockForMutation(userId, id, subjectId);
    }

    /** Revalidates a KnowledgeBlock after all owner Subject locks are held. */
    public KnowledgeBlockView requireActiveKnowledgeBlockForMutation(
            UUID userId, UUID id, UUID expectedSubjectId) {
        KnowledgeBlockEntity block = activeForUpdate(userId, id);
        if (!expectedSubjectId.equals(block.getSubjectId())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block subject changed while being validated");
        }
        return view(block);
    }

    @Transactional(readOnly = true, noRollbackFor = DomainException.class)
    public UUID ownerSubjectIdForMutation(UUID userId, UUID id) {
        return knowledgeBlockRepository.findSubjectIdByIdAndUserId(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Knowledge block was not found"));
    }

    @Transactional(noRollbackFor = DomainException.class)
    public KnowledgeBlockView update(UUID userId, UUID id, long baseVersion, KnowledgeBlockCommand command) {
        if (command == null || command.subjectId() == null) {
            throw new DomainException("VALIDATION_FAILED", "subjectId is required");
        }
        String title = required(command.title(), "title", 240);
        String content = required(command.content(), "content");
        String colorOverride = normalizedColorOverride(command.colorOverride());
        var currentLinks = knowledgeBlockRepository.findMutationLinks(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Knowledge block was not found"));
        UUID currentSubjectId = currentLinks.getSubjectId();
        boolean retainingSource = currentSubjectId.equals(command.subjectId())
                && Objects.equals(currentLinks.getSourceId(), command.sourceId());
        List<UUID> ownerSubjectIds = new ArrayList<>();
        ownerSubjectIds.add(currentSubjectId);
        ownerSubjectIds.add(command.subjectId());
        UUID sourceSubjectId = command.sourceId() == null
                ? null : sourceService.ownerSubjectIdForMutation(userId, command.sourceId());
        if (sourceSubjectId != null && !retainingSource) ownerSubjectIds.add(sourceSubjectId);
        subjectLockCoordinator.lockSubjects(userId, ownerSubjectIds);
        KnowledgeBlockEntity entity = activeForUpdate(userId, id);
        if (!entity.getSubjectId().equals(currentSubjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block subject changed while being updated");
        }
        requireVersion(entity, baseVersion);
        if (retainingSource && !Objects.equals(entity.getSourceId(), command.sourceId())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block source changed while being updated",
                    view(entity));
        }
        if (!retainingSource) {
            validateSource(userId, command.sourceId(), sourceSubjectId);
        }
        boolean contentChanged = !entity.getContent().equals(content);
        entity.update(command.subjectId(), command.sourceId(), title,
                content, colorOverride);
        KnowledgeBlockView result = view(knowledgeBlockRepository.saveAndFlush(entity));
        if (contentChanged) {
            eventPublisher.publishEvent(new KnowledgeBlockContentChangedEvent(
                    userId, result.id(), KnowledgeBlockContentHash.sha256(content)));
        }
        if (!contentChanged && !currentSubjectId.equals(result.subjectId())) {
            eventPublisher.publishEvent(new KnowledgeBlockSubjectChangedEvent(userId, result.id()));
        }
        publishChange(userId, result, "UPDATE");
        return result;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public void delete(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        KnowledgeBlockEntity entity = activeForUpdate(userId, id);
        if (!Objects.equals(entity.getSubjectId(), subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block subject changed while being deleted");
        }
        requireVersion(entity, baseVersion);
        ResourceChangeDeferral.defer(() -> {
            entity.softDelete();
            knowledgeBlockRepository.saveAndFlush(entity);
            publishChange(userId, view(entity), "DELETE");
            eventPublisher.publishEvent(new ResourceDeletedEvent(userId, ResourceType.KNOWLEDGE_BLOCK, id));
        });
    }

    @EventListener
    @Order(Ordered.LOWEST_PRECEDENCE - 1)
    @Transactional
    public void onSubjectDeleted(ResourceDeletedEvent event) {
        if (event.resourceType() != ResourceType.SUBJECT) {
            return;
        }
        knowledgeBlockRepository.findAllForUpdateByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(
                        event.userId(), event.resourceId())
                .forEach(block -> {
                    block.softDelete();
                    KnowledgeBlockView result = view(knowledgeBlockRepository.saveAndFlush(block));
                    publishChange(event.userId(), result, "DELETE");
                    eventPublisher.publishEvent(new ResourceDeletedEvent(
                            event.userId(), ResourceType.KNOWLEDGE_BLOCK, block.getId()));
                });
    }

    @Transactional(noRollbackFor = DomainException.class)
    public KnowledgeBlockView restore(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        subjectLockCoordinator.lockSubjects(userId, List.of(subjectId));
        KnowledgeBlockEntity entity = knowledgeBlockRepository.findForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Knowledge block was not found"));
        if (!entity.getSubjectId().equals(subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block subject changed while being restored");
        }
        if (entity.getDeletedAt() == null) {
            throw new DomainException("MUTATION_REJECTED", "Knowledge block is not deleted");
        }
        requireVersion(entity, baseVersion);
        entity.restore();
        KnowledgeBlockView result = view(knowledgeBlockRepository.saveAndFlush(entity));
        publishChange(userId, result, "RESTORE");
        return result;
    }

    private KnowledgeBlockEntity active(UUID userId, UUID id) {
        return knowledgeBlockRepository.findByIdAndUserIdAndDeletedAtIsNull(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Knowledge block was not found"));
    }

    private KnowledgeBlockEntity activeForUpdate(UUID userId, UUID id) {
        return knowledgeBlockRepository.findActiveForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Knowledge block was not found"));
    }

    private void requireActive(KnowledgeBlockEntity entity) {
        if (entity.getDeletedAt() != null) {
            throw new DomainException("RESOURCE_DELETED", "Knowledge block has been deleted");
        }
    }

    private void requireVersion(KnowledgeBlockEntity entity, long baseVersion) {
        if (entity.getVersion() != baseVersion) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Knowledge block version does not match", view(entity));
        }
    }

    private String required(String value, String field) {
        if (value == null || value.isBlank()) {
            throw new DomainException("VALIDATION_FAILED", field + " is required");
        }
        return value.trim();
    }

    private String required(String value, String field, int maxLength) {
        String trimmed = required(value, field);
        if (trimmed.length() > maxLength) {
            throw new DomainException("VALIDATION_FAILED", field + " must be at most " + maxLength + " characters");
        }
        return trimmed;
    }

    private String normalizedColorOverride(String value) {
        if (value == null) {
            return null;
        }
        String trimmed = value.trim();
        if (trimmed.length() > 32) {
            throw new DomainException("VALIDATION_FAILED", "colorOverride must be at most 32 characters");
        }
        return trimmed;
    }

    private void validateSource(UUID userId, UUID sourceId, UUID expectedSubjectId) {
        if (sourceId != null) {
            sourceService.requireActiveSourceForMutation(userId, sourceId, expectedSubjectId);
        }
    }

    private KnowledgeBlockView view(KnowledgeBlockEntity entity) {
        return new KnowledgeBlockView(
                entity.getId(), entity.getSubjectId(), entity.getSourceId(), entity.getTitle(),
                entity.getContent(), entity.getColorOverride(), entity.getVersion(),
                entity.getCreatedAt(), entity.getUpdatedAt(), entity.getDeletedAt());
    }

    private void publishChange(UUID userId, KnowledgeBlockView view, String mutationType) {
        eventPublisher.publishEvent(new ResourceChangedEvent(
                userId, ResourceType.KNOWLEDGE_BLOCK, view.id(), mutationType, view.version(), view.deletedAt(), view));
    }

    private int pageLimit(int requestedLimit) {
        if (requestedLimit < 1 || requestedLimit > 200) {
            throw new DomainException("VALIDATION_FAILED", "limit must be between 1 and 200");
        }
        return requestedLimit;
    }
}
