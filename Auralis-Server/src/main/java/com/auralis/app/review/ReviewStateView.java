package com.auralis.app.review;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.UUID;

public record ReviewStateView(
        UUID id,
        UUID userId,
        UUID knowledgeBlockId,
        long knowledgeBlockVersion,
        ReviewCardState state,
        double difficulty,
        double stability,
        @Schema(nullable = true, types = {"string", "null"}) Instant dueAt,
        @Schema(nullable = true, types = {"string", "null"}) Instant lastReviewedAt,
        int reps,
        int lapses,
        @Schema(nullable = true, types = {"string", "null"}) UUID lastEventId,
        String contentHash,
        long syncSeq,
        long version,
        Instant createdAt,
        Instant updatedAt) {
}
