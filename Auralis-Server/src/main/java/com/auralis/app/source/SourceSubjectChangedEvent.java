package com.auralis.app.source;

import java.util.UUID;

public record SourceSubjectChangedEvent(
        UUID userId,
        UUID sourceId,
        UUID oldSubjectId,
        UUID newSubjectId) {
}
