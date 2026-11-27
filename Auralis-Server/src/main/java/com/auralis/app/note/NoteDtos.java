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

    public record CreateRequest(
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

    public record UpdateRequest(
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

    public record VersionRequest(@NotNull Long baseVersion) {
    }

    public record ListResponse(List<Response> items, String nextCursor, boolean hasMore) {
        public ListResponse {
            items = List.copyOf(items);
        }
    }

    public record Response(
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
        static Response from(NoteView view) {
            return new Response(
                    view.id(), view.subjectId(), view.sourceId(), view.noteKind(),
                    view.title(), view.contentMarkdown(), view.sourceIngestionRevision(),
                    view.version(), view.createdAt(), view.updatedAt(), view.deletedAt());
        }
    }
}
