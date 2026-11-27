package com.auralis.app.note;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

public final class NoteDtos {

    private NoteDtos() {
    }

    public record NoteCreateRequest(
            @NotNull Long baseVersion,
            @NotNull UUID subjectId,
            UUID sourceId,
            @NotNull NoteKind noteKind,
            @NotBlank @Size(max = 240) String title,
            @NotNull String contentMarkdown,
            UUID sourceIngestionRevision) {
        NoteCommand command() {
            return new NoteCommand(subjectId, sourceId, noteKind, title, contentMarkdown, sourceIngestionRevision);
        }
    }

    public record NoteUpdateRequest(
            @NotNull Long baseVersion,
            @NotNull UUID subjectId,
            UUID sourceId,
            @NotNull NoteKind noteKind,
            @NotBlank @Size(max = 240) String title,
            @NotNull String contentMarkdown,
            UUID sourceIngestionRevision) {
        NoteCommand command() {
            return new NoteCommand(subjectId, sourceId, noteKind, title, contentMarkdown, sourceIngestionRevision);
        }
    }

    public record NoteVersionRequest(@NotNull Long baseVersion) {
    }

    public record NoteListResponse(List<NoteResponse> items, String nextCursor, boolean hasMore) {
        public NoteListResponse {
            items = List.copyOf(items);
        }
    }

    public record NoteResponse(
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
        static NoteResponse from(NoteView view) {
            return new NoteResponse(
                    view.id(), view.subjectId(), view.sourceId(), view.noteKind(),
                    view.title(), view.contentMarkdown(), view.sourceIngestionRevision(),
                    view.version(), view.createdAt(), view.updatedAt(), view.deletedAt());
        }
    }
}
