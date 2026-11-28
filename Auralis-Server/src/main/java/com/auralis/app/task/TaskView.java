package com.auralis.app.task;

import java.time.Instant;
import java.util.UUID;

public record TaskView(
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
}
