package com.auralis.app.knowledge;

import io.swagger.v3.oas.annotations.media.Schema;

import java.time.Instant;
import java.util.UUID;

public final class KnowledgeBlockDtos {

    private KnowledgeBlockDtos() {
    }

    @Schema(name = "KnowledgeBlockResponse")
    public record Response(
            UUID id,
            UUID subjectId,
            UUID sourceId,
            String title,
            String content,
            String colorOverride,
            long version,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt) {
        static Response from(KnowledgeBlockView view) {
            return new Response(view.id(), view.subjectId(), view.sourceId(), view.title(), view.content(),
                    view.colorOverride(), view.version(), view.createdAt(), view.updatedAt(), view.deletedAt());
        }
    }
}
