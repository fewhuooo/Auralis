package com.auralis.app.note;

import java.util.UUID;

public record NoteCommand(
        UUID subjectId,
        UUID sourceId,
        NoteKind noteKind,
        String title,
        String contentMarkdown,
        UUID sourceIngestionRevision) {
}
