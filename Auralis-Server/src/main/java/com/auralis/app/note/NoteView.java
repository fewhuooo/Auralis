package com.auralis.app.note;

import java.time.Instant;
import java.util.UUID;

public record NoteView(
        UUID id,
        UUID subjectId,
        UUID sourceId,
        NoteKind noteKind,
        String title,
        String contentMarkdown,
        UUID sourceIngestionRevision,
        long version,
        Instant createdAt,
        Instant updatedAt,
        Instant deletedAt) {
}
