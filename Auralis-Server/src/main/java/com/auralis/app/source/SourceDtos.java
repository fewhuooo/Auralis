package com.auralis.app.source;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.NotNull;

import java.time.Instant;
import java.util.UUID;

public final class SourceDtos {

    private SourceDtos() {
    }

    @Schema(name = "SourceVersionRequest")
    public record VersionRequest(@NotNull Long baseVersion) {
    }

    @Schema(name = "SourceResponse")
    public record Response(
            UUID id,
            UUID subjectId,
            SourceType type,
            String title,
            UUID assetId,
            String originUrl,
            String rawText,
            String outline,
            SourceIngestionStatus ingestionStatus,
            @Schema(nullable = true, accessMode = Schema.AccessMode.READ_ONLY) UUID ingestionRevision,
            String safeErrorCode,
            String safeErrorDetail,
            Long assetSizeBytes,
            long version,
            Instant createdAt,
            Instant updatedAt,
            Instant deletedAt) {
        static Response from(SourceView view) {
            return new Response(view.id(), view.subjectId(), view.type(), view.title(), view.assetId(),
                    view.originUrl(), view.rawText(), view.outline(), view.ingestionStatus(), view.ingestionRevision(), view.safeErrorCode(),
                    view.safeErrorDetail(), view.assetSizeBytes(), view.version(), view.createdAt(),
                    view.updatedAt(), view.deletedAt());
        }
    }
}
