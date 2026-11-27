package com.auralis.app.task;

import java.time.Instant;
import java.util.UUID;

public record TaskCommand(
        UUID subjectId,
        String title,
        String description,
        TaskStatus status,
        Instant scheduledAt,
        Instant dueAt,
        Integer durationMinutes,
        String location,
        String sortKey) {
    public TaskCommand(
            UUID subjectId,
            String title,
            String description,
            TaskStatus status,
            Instant scheduledAt,
            Instant dueAt,
            Integer durationMinutes,
            String sortKey) {
        this(subjectId, title, description, status, scheduledAt, dueAt, durationMinutes, null, sortKey);
    }
}
