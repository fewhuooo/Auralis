package com.auralis.app.note.internal.persistence;

import com.auralis.app.note.NoteKind;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

import java.time.Instant;
import java.util.UUID;

@Entity
@Table(name = "notes")
public class NoteEntity {

    @Id
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "subject_id", nullable = false)
    private UUID subjectId;

    @Column(name = "source_id")
    private UUID sourceId;

    @Enumerated(EnumType.STRING)
    @Column(name = "note_kind", nullable = false, length = 24)
    private NoteKind noteKind;

    @Column(nullable = false, length = 240)
    private String title;

    @Column(name = "content_markdown", nullable = false, columnDefinition = "TEXT")
    private String contentMarkdown;

    @Column(name = "source_ingestion_revision")
    private UUID sourceIngestionRevision;

    @Version
    @Column(nullable = false)
    private long version;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    @Column(name = "deleted_at")
    private Instant deletedAt;

    protected NoteEntity() {
    }

    public NoteEntity(
            UUID id,
            UUID userId,
            UUID subjectId,
            UUID sourceId,
            NoteKind noteKind,
            String title,
            String contentMarkdown,
            UUID sourceIngestionRevision) {
        this.id = id;
        this.userId = userId;
        this.subjectId = subjectId;
        this.sourceId = sourceId;
        this.noteKind = noteKind;
        this.title = title;
        this.contentMarkdown = contentMarkdown;
        this.sourceIngestionRevision = sourceIngestionRevision;
    }

    @PrePersist
    void onCreate() {
        Instant now = Instant.now();
        if (id == null) {
            id = UUID.randomUUID();
        }
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    void onUpdate() {
        updatedAt = Instant.now();
    }

    public UUID getId() { return id; }
    public UUID getUserId() { return userId; }
    public UUID getSubjectId() { return subjectId; }
    public UUID getSourceId() { return sourceId; }
    public NoteKind getNoteKind() { return noteKind; }
    public String getTitle() { return title; }
    public String getContentMarkdown() { return contentMarkdown; }
    public UUID getSourceIngestionRevision() { return sourceIngestionRevision; }
    public long getVersion() { return version; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
    public Instant getDeletedAt() { return deletedAt; }

    public void update(
            UUID subjectId,
            UUID sourceId,
            NoteKind noteKind,
            String title,
            String contentMarkdown,
            UUID sourceIngestionRevision) {
        this.subjectId = subjectId;
        this.sourceId = sourceId;
        this.noteKind = noteKind;
        this.title = title;
        this.contentMarkdown = contentMarkdown;
        this.sourceIngestionRevision = sourceIngestionRevision;
    }

    public void softDelete() { deletedAt = Instant.now(); }
    public void restore() { deletedAt = null; }
}
