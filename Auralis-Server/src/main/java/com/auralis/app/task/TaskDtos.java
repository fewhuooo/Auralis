package com.auralis.app.task;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.PositiveOrZero;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class TaskDtos {

    private TaskDtos() {
    }

    public record CreateRequest(
            @NotNull Long baseVersion,
            UUID subjectId,
            @NotBlank @Size(max = 240) String title,
            @Size(max = 4000) String description,
            TaskStatus status,
            Instant scheduledAt,
            Instant dueAt,
            @PositiveOrZero Integer durationMinutes,
            @Size(max = 200) String location,
            @Size(max = 128) String sortKey) {
        TaskCommand command() {
            return new TaskCommand(subjectId, title, description, status, scheduledAt, dueAt, durationMinutes,
                    location, sortKey);
        }
    }

    public record UpdateRequest(
            @NotNull Long baseVersion,
            UUID subjectId,
            @NotBlank @Size(max = 240) String title,
            @Size(max = 4000) String description,
            TaskStatus status,
            Instant scheduledAt,
            Instant dueAt,
            @PositiveOrZero Integer durationMinutes,
            @Size(max = 200) String location,
            @Size(max = 128) String sortKey) {
        TaskCommand command() {
            return new TaskCommand(subjectId, title, description, status, scheduledAt, dueAt, durationMinutes,
                    location, sortKey);
        }
    }

    public record VersionRequest(@NotNull Long baseVersion) {
    }

    public record ListResponse(List<Response> items, String nextCursor, boolean hasMore) {
        public ListResponse {
            items = List.copyOf(items);
        }
    }

    public record Response(
            UUID id,
            UUID subjectId,
            String title,
            String description,
            TaskStatus status,
            Instant scheduledAt,
            Instant dueAt,
            Integer durationMinutes,
            String location,
            String sortKey,
            long version,
            Instant createdAt,
            Instant updatedAt,
            Instant completedAt,
            Instant deletedAt) {
        static Response from(TaskView view) {
            return new Response(view.id(), view.subjectId(), view.title(), view.description(), view.status(),
                    view.scheduledAt(), view.dueAt(), view.durationMinutes(), view.location(), view.sortKey(),
                    view.version(), view.createdAt(), view.updatedAt(), view.completedAt(), view.deletedAt());
        }
    }
}
