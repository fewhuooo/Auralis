package com.auralis.app.task;

import com.auralis.app.identity.IdentityService;
import com.auralis.app.shared.error.DomainException;
import com.auralis.app.shared.domain.CoreResourceInsert;
import com.auralis.app.shared.domain.ResourceChangeDeferral;
import com.auralis.app.shared.domain.ResourceDeletedEvent;
import com.auralis.app.shared.domain.ResourceChangedEvent;
import com.auralis.app.shared.domain.ResourceType;
import com.auralis.app.subject.SubjectLockCoordinator;
import com.auralis.app.shared.pagination.CursorCodec;
import com.auralis.app.shared.pagination.CursorPage;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.data.domain.PageRequest;
import com.auralis.app.task.internal.persistence.TaskEntity;
import com.auralis.app.task.internal.persistence.TaskRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.Arrays;
import java.util.List;
import java.util.Objects;
import java.util.UUID;

@Service
public class TaskService {

    private static final int MAX_TITLE_LENGTH = 240;
    private static final int MAX_DESCRIPTION_LENGTH = 4000;
    private static final int MAX_LOCATION_LENGTH = 200;
    private static final int MAX_SORT_KEY_LENGTH = 128;

    private final TaskRepository taskRepository;
    private final CoreResourceInsert resourceInsert;
    private final IdentityService identityService;
    private final SubjectLockCoordinator subjectLockCoordinator;
    private final ApplicationEventPublisher eventPublisher;

    public TaskService(
            TaskRepository taskRepository,
            CoreResourceInsert resourceInsert,
            IdentityService identityService,
            SubjectLockCoordinator subjectLockCoordinator,
            ApplicationEventPublisher eventPublisher) {
        this.taskRepository = taskRepository;
        this.resourceInsert = resourceInsert;
        this.identityService = identityService;
        this.subjectLockCoordinator = subjectLockCoordinator;
        this.eventPublisher = eventPublisher;
    }

    @Transactional
    public TaskView create(UUID userId, TaskCommand command) {
        return create(userId, UUID.randomUUID(), command);
    }

    @Transactional(noRollbackFor = DomainException.class)
    public TaskView create(UUID userId, UUID taskId, TaskCommand command) {
        validateTaskCommand(command);
        String title = required(command.title());
        lockOptionalSubjects(userId, command.subjectId());
        TaskEntity entity = new TaskEntity(
                taskId, userId, command.subjectId(), title, command.description(),
                status(command.status()), command.scheduledAt(), command.dueAt(), command.durationMinutes(),
                normalizeLocation(command.location()), defaultSortKey(command.sortKey()));
        TaskView result = view(resourceInsert.insert("tasks", entity));
        publishChange(userId, result, "CREATE");
        return result;
    }

    @Transactional(readOnly = true)
    public CursorPage<TaskView> list(UUID userId, String encodedCursor, int requestedLimit) {
        int limit = pageLimit(requestedLimit);
        CursorCodec.Cursor cursor = encodedCursor == null || encodedCursor.isBlank()
                ? null
                : CursorCodec.decode("tasks", encodedCursor);
        var rows = cursor == null
                ? taskRepository.findAllByUserIdAndDeletedAtIsNullOrderByUpdatedAtDescIdAsc(
                        userId, PageRequest.of(0, limit + 1))
                : taskRepository.findPageAfter(
                        userId, cursor.updatedAt(), cursor.id(), PageRequest.of(0, limit + 1));
        boolean hasMore = rows.size() > limit;
        var page = hasMore ? rows.subList(0, limit) : rows;
        String nextCursor = hasMore
                ? CursorCodec.encode("tasks", "", page.getLast().getUpdatedAt(), page.getLast().getId())
                : null;
        return new CursorPage<>(page.stream().map(this::view).toList(), nextCursor, hasMore);
    }

    @Transactional(readOnly = true)
    public List<TaskView> listSnapshotPage(UUID userId, UUID lastId, int limit) {
        var pageRequest = PageRequest.of(0, Math.max(1, limit));
        var rows = lastId == null
                ? taskRepository.findByUserIdOrderByIdAsc(userId, pageRequest)
                : taskRepository.findByUserIdAndIdGreaterThanOrderByIdAsc(userId, lastId, pageRequest);
        return rows.stream().map(this::view).toList();
    }

    @Transactional(readOnly = true)
    public TaskView get(UUID userId, UUID id) {
        return view(active(userId, id));
    }

    @Transactional(noRollbackFor = DomainException.class)
    public TaskView requireActiveTaskForMutation(UUID userId, UUID id) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        lockOptionalSubjects(userId, subjectId);
        return requireActiveTaskForMutation(userId, id, subjectId);
    }

    /** Revalidates a Task after the caller has acquired any owner Subject locks. */
    public TaskView requireActiveTaskForMutation(UUID userId, UUID id, UUID expectedSubjectId) {
        TaskEntity task = activeForUpdate(userId, id);
        if (!Objects.equals(expectedSubjectId, task.getSubjectId())) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Task subject changed while being validated");
        }
        return view(task);
    }

    @Transactional(readOnly = true, noRollbackFor = DomainException.class)
    public UUID ownerSubjectIdForMutation(UUID userId, UUID id) {
        return taskRepository.findOwnerSubjectSnapshot(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Task was not found"))
                .getSubjectId();
    }

    @Transactional(readOnly = true)
    public boolean isOwnedTask(UUID userId, UUID id) {
        return taskRepository.existsByIdAndUserId(id, userId);
    }

    @Transactional(noRollbackFor = DomainException.class)
    public TaskView update(UUID userId, UUID id, long baseVersion, TaskCommand command) {
        validateTaskCommand(command);
        String title = required(command.title());
        UUID currentSubjectId = ownerSubjectIdForMutation(userId, id);
        lockOptionalSubjects(userId, currentSubjectId, command.subjectId());
        TaskEntity entity = activeForUpdate(userId, id);
        if (!Objects.equals(entity.getSubjectId(), currentSubjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Task subject changed while being updated");
        }
        requireVersion(entity, baseVersion);
        entity.update(command.subjectId(), title, command.description(), status(command.status()),
                command.scheduledAt(), command.dueAt(), command.durationMinutes(),
                normalizeLocation(command.location()), defaultSortKey(command.sortKey()));
        TaskView result = view(taskRepository.saveAndFlush(entity));
        publishChange(userId, result, "UPDATE");
        return result;
    }

    @Transactional(noRollbackFor = DomainException.class)
    public void delete(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        lockOptionalSubjects(userId, subjectId);
        TaskEntity entity = activeForUpdate(userId, id);
        if (!Objects.equals(entity.getSubjectId(), subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Task subject changed while being deleted");
        }
        requireVersion(entity, baseVersion);
        ResourceChangeDeferral.defer(() -> {
            entity.softDelete();
            taskRepository.saveAndFlush(entity);
            publishChange(userId, view(entity), "DELETE");
            eventPublisher.publishEvent(new ResourceDeletedEvent(userId, ResourceType.TASK, id));
        });
    }

    @EventListener
    @Order(Ordered.LOWEST_PRECEDENCE - 1)
    @Transactional
    public void onSubjectDeleted(ResourceDeletedEvent event) {
        if (event.resourceType() != ResourceType.SUBJECT) {
            return;
        }
        taskRepository.findAllForUpdateByUserIdAndSubjectIdAndDeletedAtIsNullOrderByIdAsc(
                        event.userId(), event.resourceId())
                .forEach(task -> {
                    task.softDelete();
                    TaskView result = view(taskRepository.saveAndFlush(task));
                    publishChange(event.userId(), result, "DELETE");
                    eventPublisher.publishEvent(new ResourceDeletedEvent(
                            event.userId(), ResourceType.TASK, task.getId()));
                });
    }

    @Transactional(noRollbackFor = DomainException.class)
    public TaskView restore(UUID userId, UUID id, long baseVersion) {
        UUID subjectId = ownerSubjectIdForMutation(userId, id);
        lockOptionalSubjects(userId, subjectId);
        TaskEntity entity = taskRepository.findForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Task was not found"));
        if (!Objects.equals(entity.getSubjectId(), subjectId)) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Task subject changed while being restored");
        }
        if (entity.getDeletedAt() == null) {
            throw new DomainException("MUTATION_REJECTED", "Task is not deleted");
        }
        requireVersion(entity, baseVersion);
        entity.restore();
        TaskView result = view(taskRepository.saveAndFlush(entity));
        publishChange(userId, result, "RESTORE");
        return result;
    }

    private void lockOptionalSubjects(UUID userId, UUID... subjectIds) {
        if (Arrays.stream(subjectIds).anyMatch(Objects::isNull)) {
            identityService.lockUserForScheduling(userId);
        }
        List<UUID> nonNullIds = Arrays.stream(subjectIds)
                .filter(Objects::nonNull)
                .toList();
        if (!nonNullIds.isEmpty()) {
            subjectLockCoordinator.lockSubjects(userId, nonNullIds);
        }
    }

    private TaskEntity active(UUID userId, UUID id) {
        return taskRepository.findByIdAndUserIdAndDeletedAtIsNull(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Task was not found"));
    }

    private TaskEntity activeForUpdate(UUID userId, UUID id) {
        return taskRepository.findActiveForUpdate(id, userId)
                .orElseThrow(() -> new DomainException("RESOURCE_NOT_FOUND", "Task was not found"));
    }

    private void requireVersion(TaskEntity entity, long baseVersion) {
        if (entity.getVersion() != baseVersion) {
            throw new DomainException("RESOURCE_VERSION_CONFLICT", "Task version does not match", view(entity));
        }
    }

    private String required(String title) {
        if (title == null || title.isBlank()) {
            throw new DomainException("VALIDATION_FAILED", "title is required");
        }
        String trimmed = title.trim();
        if (trimmed.isEmpty()) {
            throw new DomainException("VALIDATION_FAILED", "title is required");
        }
        return trimmed;
    }

    private String normalizeLocation(String location) {
        if (location == null || location.isBlank()) {
            return null;
        }
        String trimmed = location.trim();
        return trimmed.isEmpty() ? null : trimmed;
    }

    private TaskStatus status(TaskStatus status) {
        return status == null ? TaskStatus.TODO : status;
    }

    private String defaultSortKey(String sortKey) {
        return sortKey == null ? "" : sortKey;
    }

    private void validateTaskCommand(TaskCommand command) {
        if (command == null) {
            throw new DomainException("VALIDATION_FAILED", "Task command is required");
        }
        if (command.title() != null) {
            rejectNulCharacter(command.title(), "title");
            if (command.title().trim().length() > MAX_TITLE_LENGTH) {
                throw new DomainException("VALIDATION_FAILED", "title must be at most 240 characters");
            }
        }
        if (command.description() != null) {
            rejectNulCharacter(command.description(), "description");
            if (command.description().length() > MAX_DESCRIPTION_LENGTH) {
                throw new DomainException("VALIDATION_FAILED", "description must be at most 4000 characters");
            }
        }
        if (command.durationMinutes() != null && command.durationMinutes() < 0) {
            throw new DomainException("VALIDATION_FAILED", "durationMinutes cannot be negative");
        }
        if (command.location() != null) {
            rejectNulCharacter(command.location(), "location");
            if (command.location().trim().length() > MAX_LOCATION_LENGTH) {
                throw new DomainException("VALIDATION_FAILED", "location must be at most 200 characters");
            }
        }
        if (command.sortKey() != null) {
            rejectNulCharacter(command.sortKey(), "sortKey");
            if (command.sortKey().length() > MAX_SORT_KEY_LENGTH) {
                throw new DomainException("VALIDATION_FAILED", "sortKey must be at most 128 characters");
            }
        }
    }

    private void rejectNulCharacter(String value, String fieldName) {
        if (value.indexOf('\0') >= 0) {
            throw new DomainException("VALIDATION_FAILED", fieldName + " contains an invalid NUL character");
        }
    }

    private TaskView view(TaskEntity entity) {
        return new TaskView(
                entity.getId(), entity.getSubjectId(), entity.getTitle(), entity.getDescription(), entity.getStatus(),
                entity.getScheduledAt(), entity.getDueAt(), entity.getDurationMinutes(), entity.getLocation(),
                entity.getSortKey(), entity.getVersion(), entity.getCreatedAt(),
                entity.getUpdatedAt(), entity.getCompletedAt(), entity.getDeletedAt());
    }

    private void publishChange(UUID userId, TaskView view, String mutationType) {
        eventPublisher.publishEvent(new ResourceChangedEvent(
                userId, ResourceType.TASK, view.id(), mutationType, view.version(), view.deletedAt(), view));
    }

    private int pageLimit(int requestedLimit) {
        if (requestedLimit < 1 || requestedLimit > 200) {
            throw new DomainException("VALIDATION_FAILED", "limit must be between 1 and 200");
        }
        return requestedLimit;
    }
}
