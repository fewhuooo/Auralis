package com.auralis.app.review;

import io.swagger.v3.oas.annotations.media.Schema;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

public final class ReviewDtos {

    private ReviewDtos() {
    }

    public record RecordRequest(
            @NotNull UUID clientEventId,
            @NotNull UUID knowledgeBlockId,
            @NotNull ReviewAction action,
            @Schema(nullable = true) ReviewRating rating,
            @Schema(nullable = true, types = {"string", "null"}) Instant reviewedAt,
            @Schema(nullable = true, types = {"string", "null"}) LocalDate clientLocalDate,
            @Min(0) @Max(86400) @Schema(nullable = true, types = {"integer", "null"}) Integer durationSeconds,
            @NotBlank @Pattern(regexp = "^[0-9a-f]{64}$") String contentHash) {
    }

    public record EventView(
            UUID id,
            UUID knowledgeBlockId,
            UUID clientEventId,
            ReviewAction action,
            @Schema(nullable = true) ReviewRating rating,
            Instant reviewedAt,
            double elapsedDays,
            int scheduledDays,
            int durationSeconds,
            String contentHash,
            @Schema(nullable = true, types = {"string", "null"}) Instant undoneAt,
            long syncSeq) {
    }

    public record RecordResponse(
            EventView event,
            ReviewStateView state) {
    }

    public record UndoRequest(
            @NotNull UUID clientUndoId,
            @NotNull UUID knowledgeBlockId,
            @NotNull UUID targetClientEventId) {
    }

    public record UndoResponse(
            EventView event,
            ReviewStateView state) {
    }

    public record SubjectSettingRequest(
            @Schema(nullable = true, types = {"string", "null"}) LocalDate courseEndDate,
            @NotNull Boolean concluded) {
    }

    public record SubjectSettingView(
            UUID subjectId,
            @Schema(nullable = true, types = {"string", "null"}) LocalDate courseEndDate,
            boolean concluded,
            @Schema(nullable = true, types = {"string", "null"}) Instant concludedAt,
            long syncSeq,
            long version,
            Instant updatedAt) {
    }

    public record ChangesResponse(
            List<ReviewStateView> states,
            List<SubjectSettingView> subjectSettings,
            List<EventView> events,
            long nextSeq,
            boolean hasMore) {
    }
}
