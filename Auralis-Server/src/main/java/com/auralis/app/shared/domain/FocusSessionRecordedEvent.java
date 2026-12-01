package com.auralis.app.shared.domain;

import java.time.Instant;
import java.util.UUID;

public record FocusSessionRecordedEvent(
        UUID userId,
        UUID sessionId,
        long userSeq,
        Instant occurredAt) {
}
